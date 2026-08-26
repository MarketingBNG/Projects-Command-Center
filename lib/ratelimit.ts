// Per-caller rate limiting for the mutating routes.
//
// WHY, GIVEN THAT EVERY CALLER IS ON THE ROSTER. Nothing here limited request rate. The
// most consequential path was already gated — ?sweep=1 is partner/controller-or-keyed,
// which closed the board-wide denial of service a signed-in member could otherwise cause
// by looping it — but every other authenticated write was unbounded. Any roster member
// could hammer /api/integrity/reason (a Postgres write plus an audit append per call);
// any manager could loop /api/priority-order against a 4,000-key Redis document.
//
// The blast radius is small and the honest severity is low: the roster IS the attacker
// population, and everything is audited. This is defence in depth, and mostly an ACCIDENT
// GUARD — a runaway useEffect or a mis-written retry loop in a future change would
// otherwise find nothing standing in its way, and the first symptom would be a Zoho or
// Neon bill rather than an error.
//
// A FIXED WINDOW, not a sliding one or a token bucket. Upstash INCR plus a first-write
// EXPIRE is two round trips and needs no Lua, no sorted sets and no new dependency. The
// worst case of a fixed window is 2x the limit across a boundary, which is irrelevant at
// these thresholds — the point is to stop a loop, not to shape traffic precisely.
//
// FAILS OPEN, always. A limiter that refuses real work when Redis is unreachable has
// turned a cache outage into an outage, which is the same trade lib/prisma.ts and
// lib/redis.ts already refuse to make everywhere else in this codebase. An unconfigured
// store means no limiting, and that is stated rather than silent.

import { NextResponse } from 'next/server';
import { redis } from './redis.ts';

export interface Budget {
  /** Requests permitted per window. */
  limit: number;
  /** Window length in seconds. */
  windowSec: number;
}

/**
 * The budgets, named by what they protect rather than by route, so the number can be
 * read against the cost of the thing it guards.
 *
 * These are deliberately generous — roughly 10-30x what the UI can produce by hand. A
 * limit a real user can reach is a bug report, and the job here is to stop a loop.
 */
export const BUDGETS = {
  /** A Zoho write through the proxy. Bulk reschedule is sequential and can legitimately
   *  run twenty-plus writes in a burst, so this has to clear that comfortably. */
  zohoWrite:      { limit: 120, windowSec: 60 },
  /** Postgres write + audit append. The UI files one at a time from a dialog. */
  integrityReason:{ limit: 30,  windowSec: 60 },
  /** Drag-reorder pushes. lib/priority-client.ts already coalesces these client-side. */
  priorityOrder:  { limit: 60,  windowSec: 60 },
  /** Queue append. MAX_OPEN_PER_REQUESTER (25) is the real cap; this stops the loop. */
  taskRequest:    { limit: 30,  windowSec: 60 },
  /** Timer start/stop and the day close-out. */
  timesheet:      { limit: 60,  windowSec: 60 },
  /** Outbound Cliq message. The one path that leaves the building, so the tightest. */
  notify:         { limit: 20,  windowSec: 60 },
  /** Leave list rewrite — partner/controller only, and rewrites the whole document. */
  leave:          { limit: 20,  windowSec: 60 },
} as const satisfies Record<string, Budget>;

export type BudgetName = keyof typeof BUDGETS;

/**
 * Consume one unit of `name`'s budget for `who`. Null when the caller may proceed,
 * otherwise the 429 to return.
 *
 * `who` should be the session email — the identity the audit log uses — so the budget
 * follows the person rather than an IP that a phone on mobile data changes every few
 * minutes. Every caller of this reaches it AFTER the session gate, so an email always
 * exists; the fallback exists so a mistake in call order cannot crash the route.
 */
export async function rateLimit(name: BudgetName, who: string): Promise<NextResponse | null> {
  const kv = redis();
  if (!kv) return null;   // no store — see the fail-open note in the header

  const { limit, windowSec } = BUDGETS[name];
  // The window is stamped into the key, so expiry is a fallback rather than the mechanism
  // — a key that somehow loses its TTL still rolls over on the next window instead of
  // locking the caller out permanently.
  const window = Math.floor(Date.now() / 1000 / windowSec);
  const key = `rl:${name}:${who}:${window}`;

  let count: number;
  try {
    count = await kv.incr(key);
    // Only the first write in a window needs the TTL. Re-setting it on every request
    // would extend the window forward and turn a fixed window into a rolling lockout.
    if (count === 1) await kv.expire(key, windowSec + 1);
  } catch {
    return null;          // fail open
  }

  if (count <= limit) return null;

  // Retry-After is the only honest answer to "when may I try again", and the same field
  // the Zoho proxy already passes through on a throttle — so a client that handles one
  // handles both.
  const resetIn = (window + 1) * windowSec - Math.floor(Date.now() / 1000);
  const retryAfter = Math.max(1, resetIn);
  console.log(`[RateLimit] ${name} EXCEEDED by ${who} (${count}/${limit})`);
  return NextResponse.json({
    error: 'RATE_LIMITED',
    message: `Too many requests. Try again in ${retryAfter} second${retryAfter === 1 ? '' : 's'}.`,
    retryAfter,
  }, {
    status: 429,
    headers: {
      'Retry-After': String(retryAfter),
      'Cache-Control': 'no-store',
    },
  });
}
