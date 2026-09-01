// THE TRIGGER, AS ONE FAST CALL. Built for cron-job.org; usable by any scheduler.
//
// WHY THIS EXISTS AND /api/roster-tasks?sweep=1 IS NOT ENOUGH.
//
// The sweep endpoint does a chunk of work before it answers — CHUNK_BUDGET_MS is 32s
// and the Redis writes and the chain pause sit on top, so a trigger call takes ~45s to
// return. That is fine for a GitHub runner with curl --max-time 120. It is not fine for
// an external cron service: cron-job.org allows a request timeout of at most 30s, so
// every single execution would be recorded as a timeout. The sweep would still run —
// the server does not care that the client hung up, and continueSweep has already
// dispatched the next hop by then — but the trigger would look permanently broken, and
// a monitor that is always red is a monitor nobody reads. The whole reason to move the
// trigger off GitHub's scheduler is that GitHub was silently not delivering it; trading
// that for a scheduler that always claims failure would be no trade at all.
//
// So this answers in well under a second and does the ~45s call afterwards, in after().
//
// WHY IT AWAITS THE SWEEP CALL IT DISPATCHES. The one thing that must not happen is
// this invocation being frozen while the sweep request is still in flight and not yet
// accepted on the other side — see the long note on HOP_RECEIPT_MS in
// app/api/roster-tasks/route.ts, where exactly that dropped four or five hops in a row
// and left the board stale with nothing in the logs. Awaiting the full response is the
// blunt version of that file's receipt mechanism and the budget is there for it: the
// response to the scheduler went out at ~0s, so after() has nearly the whole 60s to
// spend, and the call it is waiting on takes ~45.
//
// It deliberately does NOT drive the sweep to completion. One call is all a trigger
// owes: the route continues itself from there (continueSweep), and the case where that
// chain dies is what .github/workflows/warm-index.yml's recovery drive is for. A
// scheduler that tried to loop here would be reinventing the runner, on a platform with
// a 60s ceiling.

import { after, NextResponse, type NextRequest } from 'next/server';
import { isKeyedCaller } from '@/lib/http';

/** The awaited sweep call needs ~45s of it. Same ceiling as the sweep route. */
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  // The same Bearer CRON_SECRET gate the sweep itself uses, and the only one: there is
  // no session path here. A signed-in browser that needs a sweep already starts one
  // through lib/sweep.ts, and this endpoint exists for the callers who have no session
  // at all. isKeyedCaller compares in constant time and refuses outright when
  // CRON_SECRET is unset, so a deployment missing the secret cannot be triggered by
  // anyone rather than by everyone.
  if (!isKeyedCaller(request)) {
    return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  }

  const secret = (process.env.CRON_SECRET || '').trim();
  const target = new URL('/api/roster-tasks?sweep=1', request.url).toString();

  after(async () => {
    try {
      const r = await fetch(target, {
        headers: { Authorization: `Bearer ${secret}` },
        cache: 'no-store',
      });
      // Logged in the same [RosterSweep] voice the chain uses, so one grep over the
      // Vercel logs reads the trigger and the hops it started as one story.
      const body = await r.json().catch(() => null);
      console.log('[RosterSweep] trigger -> HTTP %d %s', r.status, JSON.stringify({
        ready: body?.ready ?? null,
        chaining: body?.chaining ?? null,
        locked: body?.locked ?? null,
        nextPage: body?.nextPage ?? null,
        snapshotAgeMin: body?.snapshotAgeMin ?? null,
      }));
    } catch (e) {
      // Swallowed on purpose: the response went out long ago and there is nothing left
      // to fail. The line is the point — a trigger that cannot reach its own sweep is
      // invisible otherwise, and the scheduled recovery drive is what fixes it.
      console.log('[RosterSweep] trigger failed: %s', (e as Error).message);
    }
  });

  // 202, not 200: nothing has been swept yet. The scheduler is being told the trigger
  // was accepted, which is the only claim that is true at this instant.
  return NextResponse.json({ ok: true, dispatched: true }, { status: 202 });
}
