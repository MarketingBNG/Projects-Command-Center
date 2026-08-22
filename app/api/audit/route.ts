// Read back the write log. Port of _worker.js:1882-1910.
// Answers "who changed what, and when" without forensics against Zoho.
// ?days=N (default 7). Partner/controller only — a write log names people and must
// not be public.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { pruneAudit, type AuditEntry } from '@/lib/audit';
import { kvGet } from '@/lib/redis';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session?.user?.email) return NextResponse.json({ error: 'SESSION_EXPIRED' }, { status: 401 });
  if (!['partner', 'controller'].includes(session.user.role || '')) {
    return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
  }

  const url = new URL(request.url);
  const days = Math.min(90, Math.max(1, parseInt(url.searchParams.get('days') || '7', 10)));

  // v27.54: ?taskId= narrows the log to one task, for the detail flyout's activity
  // timeline. Sanitised to digits and matched against the PATH rather than passed to any
  // query, so a crafted value can only ever match nothing. The senior gate above is
  // unchanged — this narrows what a partner sees, it does not widen who may look.
  const taskId = (url.searchParams.get('taskId') || '').replace(/[^0-9]/g, '');
  const taskPath = taskId ? new RegExp(`/tasks/${taskId}(/|$)`) : null;

  const since = new Date(Date.now() - (days - 1) * 86400000);
  since.setUTCHours(0, 0, 0, 0);

  const out: AuditEntry[] = [];
  let unloggedWrites = 0;
  let source = 'database';

  const db = prisma();
  if (db) {
    try {
      const rows = await db.auditEvent.findMany({
        where: { ts: { gte: since } },
        orderBy: { ts: 'desc' },
        // Bounded so a busy quarter cannot turn this read into a timeout. It is a
        // wider net than the 500 actually returned below, because the summary counts
        // (byActor, reassignAttempts) are computed over the full set and would
        // otherwise quietly describe only the newest page.
        take: 5000,
      });
      out.push(...rows.map((r) => ({
        ts: r.ts.toISOString(),
        actor: r.actor,
        method: r.method,
        path: r.path,
        fields: r.fields,
        ip: r.ip,
      })));
    } catch (e) {
      console.error('[Audit] DB read failed, serving the Redis fallback only:', (e as Error).message);
      source = 'redis-fallback';
    }
  } else {
    source = 'redis-fallback';
  }

  // Merge in anything the fallback sink caught during a database outage, plus whatever
  // predates the migration. De-duplicated on the full tuple: an entry written to BOTH
  // stores would otherwise be counted twice and read as a duplicate action.
  const seen = new Set(out.map((e) => `${e.ts}|${e.actor}|${e.method}|${e.path}|${e.fields}`));
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    const raw = await kvGet(`audit:${d}`);
    if (raw) {
      try {
        for (const e of JSON.parse(raw) as AuditEntry[]) {
          const k = `${e.ts}|${e.actor}|${e.method}|${e.path}|${e.fields}`;
          if (!seen.has(k)) { seen.add(k); out.push(e); }
        }
      } catch { /* a corrupt day is skipped, not fatal */ }
    }
    if (await kvGet(`audit_failures:${d}`)) unloggedWrites++;
  }

  // Postgres has no TTL, so retention is an explicit job — see lib/audit.ts.
  await pruneAudit();

  out.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));

  if (taskPath) {
    const filtered = out.filter((e) => taskPath.test(String(e.path || '')));
    out.length = 0;
    out.push(...filtered);
  }

  const byActor: Record<string, number> = {};
  for (const e of out) byActor[e.actor] = (byActor[e.actor] || 0) + 1;

  return NextResponse.json({
    days, total: out.length, byActor,
    unloggedWrites,
    // Named so a partner reading a thin log can tell "nothing happened" from "the
    // database was unreachable and this is only what the fallback caught".
    source,
    // Stated in the payload so nobody reads more into `actor` than it can bear.
    // This caveat is now WEAKER than it was: under the shared team password, actor
    // identified an account, not a person. With Google SSO it is a verified identity.
    actorCaveat: 'actor is the Google account that signed in, verified by Google SSO '
      + 'and checked against the roster.',
    // Surfaced explicitly: this is the signature a destructive reassign leaves.
    reassignAttempts: out.filter((e) => String(e.fields).includes('person_responsible')).length,
    entries: out.slice(0, 500),
  }, { headers: { 'Cache-Control': 'no-store' } });
}
