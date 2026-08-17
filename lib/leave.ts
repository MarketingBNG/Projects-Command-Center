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
 * merge — and the delete plus the insert are ONE edit, hence the transaction: a crash
 * between them would leave the list empty, which is exactly the state that makes the
 * alert accuse someone who was off.
 *
 * @returns false when the database rejected the write. The caller MUST surface that:
 *   a person just pressed Save on a list they can see, and telling them it worked when
 *   it did not is how the list silently drifts out of date.
 */
export async function writeLeave(rows: LeaveRow[]): Promise<boolean> {
  const db = prisma();
  if (db) {
    try {
      await db.$transaction([
        db.leaveEntry.deleteMany({}),
        db.leaveEntry.createMany({
          data: rows.map((L) => ({ email: L.email, fromDay: L.from, toDay: L.to, reason: L.reason })),
        }),
      ]);
    } catch (e) {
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
