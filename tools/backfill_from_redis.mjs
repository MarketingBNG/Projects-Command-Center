// One-time backfill: copy what is already in Redis into Prisma Postgres.
//
// Run ONCE, after `npm run db:deploy`, with both UPSTASH_* and DATABASE_URL set:
//   node --env-file=.env.local tools/backfill_from_redis.mjs
//
// The app does not need this to work — the leave list falls back to the Redis mirror
// and the audit reader merges both stores — so this is about getting the existing
// history INTO the durable store rather than leaving it to expire out of a cache.
//
// Idempotent by construction: leave is a full replace (the same shape the editor
// writes), and audit events are matched on the full tuple before insert, so running it
// twice does not duplicate anything.

import { PrismaClient } from '../lib/generated/prisma/client.js';
import { Redis } from '@upstash/redis';

const url = process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.UPSTASH_REDIS_REST_TOKEN;
const dbUrl = process.env.DATABASE_URL;

if (!url || !token) { console.error('UPSTASH_REDIS_REST_URL / _TOKEN must be set.'); process.exit(1); }
if (!dbUrl) { console.error('DATABASE_URL must be set.'); process.exit(1); }

const kv = new Redis({ url, token });
const db = new PrismaClient({ accelerateUrl: dbUrl });

const asString = (v) => (v === null || v === undefined ? null : (typeof v === 'string' ? v : JSON.stringify(v)));

// ── Leave list ───────────────────────────────────────────────────────────────
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

let leave = [];
try { leave = JSON.parse(asString(await kv.get('timelogs:leave')) || '[]'); } catch { leave = []; }

// Re-validate rather than trust. These rows predate the database and may have been
// hand-edited; a malformed date that reaches the sweep could exempt the wrong person.
const clean = [];
for (const L of Array.isArray(leave) ? leave : []) {
  const email = String(L?.email || '').trim().toLowerCase();
  const from = String(L?.from || '').trim();
  const to = String(L?.to || '').trim();
  if (!EMAIL.test(email) || !ISO_DAY.test(from) || !ISO_DAY.test(to) || to < from) {
    console.warn('  skipped malformed leave row:', JSON.stringify(L));
    continue;
  }
  clean.push({ email, fromDay: from, toDay: to, reason: String(L?.reason || '').trim().slice(0, 120) });
}

if (clean.length) {
  // Insert first, then delete what was there before, BY ID. Not a $transaction: the
  // runtime adapter for a postgres:// URL is PrismaNeonHttp, and its startTransaction()
  // rejects every call ("Transactions are not supported in HTTP mode"), so the
  // transactional form threw before writing a single row. Same ordering and the same
  // reasoning as writeLeave() in lib/leave.ts — the intermediate state is a superset,
  // never the empty list.
  const existing = await db.leaveEntry.findMany({ select: { id: true } });
  await db.leaveEntry.createMany({ data: clean });
  const staleIds = existing.map((r) => r.id);
  if (staleIds.length) await db.leaveEntry.deleteMany({ where: { id: { in: staleIds } } });
}
console.log(`Leave:  ${clean.length} rows written.`);

// ── Audit log ────────────────────────────────────────────────────────────────
// 90 days back, matching the retention the old AUDIT_TTL enforced.
let inserted = 0, skipped = 0;
for (let i = 0; i < 90; i++) {
  const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
  const raw = asString(await kv.get(`audit:${d}`));
  if (!raw) continue;

  let list;
  try { list = JSON.parse(raw); } catch { console.warn(`  audit:${d} is corrupt, skipped`); continue; }
  if (!Array.isArray(list)) continue;

  for (const e of list) {
    const ts = new Date(String(e?.ts || ''));
    if (Number.isNaN(ts.getTime())) { skipped++; continue; }
    const where = {
      ts,
      actor: String(e.actor || ''),
      method: String(e.method || '').slice(0, 10),
      path: String(e.path || ''),
      fields: String(e.fields || ''),
    };
    const exists = await db.auditEvent.findFirst({ where });
    if (exists) { skipped++; continue; }
    await db.auditEvent.create({ data: { ...where, ip: String(e.ip || 'unknown').slice(0, 64) } });
    inserted++;
  }
}
console.log(`Audit:  ${inserted} events inserted, ${skipped} already present or unparseable.`);

// The Redis copies are left in place ON PURPOSE. They are still the outage fallback
// for both paths, and deleting them would remove the safety net on the same day the
// new store goes live — the worst possible moment to have only one copy.
console.log('\nDone. The Redis copies were left in place as the outage fallback.');
await db.$disconnect();
