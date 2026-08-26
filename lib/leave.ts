// The approved-leave list. Storage moved from Redis to Prisma Postgres in v28.
//
// Why it moved: it is user-entered, it exists nowhere else, and it was held with no
// TTL in a store that is permitted to evict. The failure mode was therefore not a cold
// cache but a silently emptied leave list — and an empty leave list makes the no-log
// alert name someone who was on approved leave, which is the one failure that feature
// must never make.
//
// Redis is still written as a MIRROR and still read as a fallback, so the cutover
// needed no migration window and a database outage degrades to the last known list
// rather than to "nobody is on leave".
//
// Lives in lib/ rather than beside the route so the editor and the timelog sweep share
// one reader and can never disagree about who is excused.

import { kvGet, kvPut } from './redis.ts';
import { prisma } from './prisma.ts';

export interface LeaveRow { email: string; from: string; to: string; reason: string }

/**
 * Database first (source of truth), Redis mirror only when the database is absent or
 * erroring. It does NOT fall through on an empty result — an empty leave list is a
 * legitimate answer, and treating it as a miss would resurrect deleted rows from the
 * mirror forever.
 */
export async function readLeave(): Promise<LeaveRow[]> {
  const db = prisma();
  if (db) {
    try {
      const rows = await db.leaveEntry.findMany({ orderBy: [{ fromDay: 'asc' }, { email: 'asc' }] });
      return rows.map((r) => ({ email: r.email, from: r.fromDay, to: r.toDay, reason: r.reason }));
    } catch (e) {
      console.error('[Leave] DB read failed, falling back to the Redis mirror:', (e as Error).message);
    }
  }
  try {
    const raw = JSON.parse((await kvGet('timelogs:leave')) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

/**
 * Replace the whole list. The editor submits every row, so this is a replace and not a
 * merge, and the delete plus the insert are ONE edit — the list must never be observable
 * as empty in between, because an empty leave list is exactly what makes the no-log
 * alert accuse someone who was off.
 *
 * IT IS NOT A $transaction, AND MUST NOT BECOME ONE AGAIN. It was, and the transaction
 * was the bug: the runtime adapter for a plain `postgres://` URL is PrismaNeonHttp,
 * whose startTransaction() rejects unconditionally with "Transactions are not supported
 * in HTTP mode". So the try below caught on EVERY call, writeLeave returned false
 * before it reached the Redis mirror, and the leave editor answered 503 every single
 * time — the list could not be saved at all, in either store. lib/prisma.ts had already
 * written down the constraint ("it cannot do transactions — fine today, since nothing
 * here opens one"); this file then opened one. The failure was total and it was silent
 * to everyone except the one partner pressing Save.
 *
 * INSERT FIRST, DELETE THE OLD ROWS SECOND. That ordering is what replaces the
 * transaction's guarantee with the half of it that actually matters here. The window
 * between the two statements holds old ∪ new — a SUPERSET, never the empty set. A
 * superset over-exempts, briefly, and says so by returning false; an empty list names
 * people who were on leave. Given the choice of which way to fail, this feature has
 * exactly one answer.
 *
 * Old rows are targeted BY ID, captured before the insert, so a concurrent editor's rows
 * are never deleted by this call's cleanup.
 *
 * @returns false when the database rejected the write. The caller MUST surface that:
 *   a person just pressed Save on a list they can see, and telling them it worked when
 *   it did not is how the list silently drifts out of date.
 */
export async function writeLeave(rows: LeaveRow[]): Promise<boolean> {
  const db = prisma();
  if (db) {
    try {
      const existing = await db.leaveEntry.findMany({ select: { id: true } });
      if (rows.length) {
        // ONE create PER ROW, not createMany.
        //
        // createMany compiles to an interactive transaction on this adapter, and the adapter
        // rejects every one — so this whole function was failing on its first statement and
        // the leave editor could not save anything at all. Verified against the live database
        // on 26 Aug 2026: `leaveEntry.createMany` -> "Transactions are not supported in HTTP
        // mode", `leaveEntry.create` -> fine. Exactly the failure lib/prisma.ts warns about,
        // in the exact function its note names.
        //
        // The list is a handful of rows, so a round trip each is cheap. They are awaited in
        // sequence rather than in parallel because the delete below must not begin until every
        // insert has landed.
        for (const L of rows) {
          await db.leaveEntry.create({
            data: { email: L.email, fromDay: L.from, toDay: L.to, reason: L.reason },
          });
        }
      }
      const staleIds = existing.map((r) => r.id);
      if (staleIds.length) {
        await db.leaveEntry.deleteMany({ where: { id: { in: staleIds } } });
      }
    } catch (e) {
      // Reported, not swallowed. Whichever statement failed, the stored list is either
      // unchanged or a superset — both are safe to read, and neither is what the person
      // asked for, so they are told to try again rather than shown a success.
      console.error('[Leave] DB write FAILED:', (e as Error).message);
      return false;
    }
  } else {
    console.warn('[Leave] no DATABASE_URL — writing to the Redis mirror only.');
  }

  // Keep the fallback current. Not the source of truth any more, but readLeave serves
  // it whenever the database is unreachable, so a stale mirror is a wrong answer.
  await kvPut('timelogs:leave', JSON.stringify(rows));
  return true;
}
