// Write audit log. Ported from public/_worker.js:806-860.
//
// Why it exists: a destructive write path (reassign) was live in production and the
// question "did it actually fire?" could not be answered from this system. It took
// forensics against Zoho to get a probable answer. For a dashboard that mutates
// client engagement records, that is the wrong place to be.
//
// v27.25 settled the tension the original comment left open — it claimed both that an
// audit failure must never block a write AND that a silent write must never happen,
// which cannot both hold: if the append failed, the result was exactly the silent
// unlogged write the log exists to prevent. The resolution, kept here: the write
// STILL proceeds, but the append is AWAITED so its outcome is known, and a failure is
// counted and surfaced — as an X-Audit-Failed response header and as `unloggedWrites`
// in /api/audit. Silence is the one thing an audit path cannot do.
//
// v28 moved the store to Prisma Postgres. The Redis version kept one JSON array per
// day and rewrote the whole thing on every append, which had two defects that no
// amount of care at the call site could fix: two concurrent writes read the same array
// and one overwrote the other's entry, and the array was capped at 2000 to stay under
// the value-size limit, so a busy day silently discarded its OLDEST events. A row per
// event ends both. Redis remains as a FALLBACK sink only — see below.

import { kvGet, kvPut, redis } from './redis.ts';
import { AUDIT_TTL } from './cache.ts';
import { prisma } from './prisma.ts';

export interface AuditEntry {
  ts: string;
  actor: string;
  method: string;
  path: string;
  /** Field NAMES only. The values can carry client task content, and an audit log
   *  must not become a second copy of the data it is protecting. */
  fields: string;
  ip: string;
}

export function sanitiseIP(raw: string | null): string {
  // Strip any characters unsafe for a key; cap at 64 chars.
  return (raw || 'unknown').replace(/[^a-zA-Z0-9.:_-]/g, '_').slice(0, 64);
}

/** Appended to when the database is unreachable. Read back and merged by /api/audit,
 *  so a database outage costs completeness of the ORDERING, never an event. */
const fallbackKey = (day: string) => `audit:${day}`;

/** @returns true when the append succeeded; false means the write went UNLOGGED. */
export async function appendAudit(entry: AuditEntry): Promise<boolean> {
  const day = entry.ts.slice(0, 10);

  const db = prisma();
  if (db) {
    try {
      await db.auditEvent.create({
        data: {
          ts: new Date(entry.ts),
          actor: entry.actor,
          method: entry.method,
          path: entry.path,
          fields: entry.fields,
          ip: entry.ip,
        },
      });
      console.log(`[Audit] ${entry.actor} ${entry.method} ${entry.path} fields=${entry.fields}`);
      return true;
    } catch (e) {
      console.error('[Audit] DB append failed, trying the Redis fallback:', (e as Error).message);
    }
  }

  // Fallback sink. Deliberately kept rather than deleted with the migration: the whole
  // point of this file is that a write must never go unrecorded, and "the database was
  // briefly unreachable" is not a good enough reason to lose the record of a reassign.
  // It carries the old array's flaws — the lost-update race and the 2000 cap — which is
  // acceptable for an outage path and unacceptable as a primary, hence the ordering.
  try {
    const key = fallbackKey(day);
    const prev = await kvGet(key);
    const list: AuditEntry[] = prev ? JSON.parse(prev) : [];
    list.push(entry);
    if (list.length > 2000) list.splice(0, list.length - 2000);
    const ok = await kvPut(key, JSON.stringify(list), AUDIT_TTL);
    if (!ok) throw new Error('store rejected the write');
    console.log(`[Audit·fallback] ${entry.actor} ${entry.method} ${entry.path} fields=${entry.fields}`);
    return true;
  } catch (e) {
    console.error('[Audit] APPEND FAILED — write proceeded UNLOGGED:', (e as Error).message);
    // Best effort: a bare counter is far more likely to succeed than the append.
    try { await redis()?.incr(`audit_failures:${day}`); } catch { /* nothing left to try */ }
    return false;
  }
}

/**
 * Delete events past the 90-day retention.
 *
 * Postgres has no TTL, so the expiry that AUDIT_TTL used to give us for free is now an
 * explicit job. Called from /api/audit on read — there is no scheduler in this app (see
 * .env.example), and the log is read by a partner often enough that piggybacking is
 * more reliable here than a cron nobody owns. Failure is logged and ignored: over-
 * retention is a housekeeping problem, while a failed read is a visible one.
 */
export async function pruneAudit(): Promise<void> {
  const db = prisma();
  if (!db) return;
  try {
    const cutoff = new Date(Date.now() - AUDIT_TTL * 1000);
    const { count } = await db.auditEvent.deleteMany({ where: { ts: { lt: cutoff } } });
    if (count) console.log(`[Audit] pruned ${count} events older than ${cutoff.toISOString().slice(0, 10)}`);
  } catch (e) {
    console.error('[Audit] prune failed (non-fatal):', (e as Error).message);
  }
}
