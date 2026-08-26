// The timer. Port of /api/timer (public/_worker.js:1086-1141, v29.0).
//
//   GET  → the caller's running block, if any, plus the server's clock
//   POST → { action: 'start' | 'stop', taskId, taskName, projectId, account }
//
// Self-scoped throughout: there is no parameter for whose timer to touch, because there
// is no case where one person starts another person's clock. The rules (one open block,
// the 12h cap, close-then-insert) live in lib/timer.ts and are unit-tested there.
//
// SERVER-AUTHORITATIVE TIME. Both responses carry `now`, and the client renders elapsed
// as (server now → its own tick) rather than from its own clock. A laptop whose clock is
// eleven minutes fast would otherwise show eleven minutes of work that never happened,
// and this store is meant to become billing input.
//
// No Zoho write. That is Phase 3.

import { NextRequest, NextResponse } from 'next/server';
import { applyTimerAction, findRunning, type TimerDb } from '@/lib/timer';
import { rateLimit } from '@/lib/ratelimit';
import { notEligible, timesheetCaller } from '@/lib/timesheet-caller';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

/** BigInt does not survive JSON.stringify, and epoch ms fit in a Number exactly. */
function wire(b: Record<string, unknown> | null) {
  if (!b) return null;
  return {
    ...b,
    startMs: b.startMs == null ? null : Number(b.startMs),
    endMs: b.endMs == null ? null : Number(b.endMs),
  };
}

export async function GET() {
  const { caller, error } = await timesheetCaller();
  if (error) return error;

  try {
    const running = await findRunning(caller.db as unknown as TimerDb, caller.email);
    return NextResponse.json(
      { ok: true, running: wire(running as unknown as Record<string, unknown>), now: Date.now() },
      { headers: noStore },
    );
  } catch (e) {
    console.error('[Timer]', (e as Error).message);
    return NextResponse.json({ ok: false, error: 'TIMER_FAILED' }, { status: 500, headers: noStore });
  }
}

export async function POST(request: NextRequest) {
  const { caller, error } = await timesheetCaller();
  if (error) return error;

  const limited = await rateLimit('timesheet', caller.email);
  if (limited) return limited;

  let body: Record<string, unknown> = {};
  try { body = await request.json(); } catch { /* an empty body is a bad action, below */ }

  const action = String(body.action || '').toLowerCase();
  if (action !== 'start' && action !== 'stop') {
    return NextResponse.json({ ok: false, error: 'BAD_ACTION' }, { status: 400, headers: noStore });
  }

  // Stopping is always allowed, even for an ineligible account: if a block somehow
  // exists, refusing to close it would leave a timer running forever with no way to end
  // it. Only STARTING is gated.
  if (action === 'start') {
    const gate = notEligible(caller);
    if (gate) return gate;
  }

  const meta = {
    taskId: String(body.taskId || '').slice(0, 40),
    taskName: String(body.taskName || '').slice(0, 300),
    projectId: String(body.projectId || '').slice(0, 40),
    account: String(body.account || '').slice(0, 200),
  };
  if (action === 'start' && !meta.taskId) {
    // Time with no task attached cannot be billed to anything, so it is not worth
    // recording — and a nameless block on the banner is worse than no banner.
    return NextResponse.json({ ok: false, error: 'NO_TASK', message: 'Pick a task to track time against.' },
      { status: 400, headers: noStore });
  }

  try {
    const res = await applyTimerAction(
      caller.db as unknown as TimerDb, caller.email, action, meta, Date.now(),
    );
    return NextResponse.json({
      ok: true,
      running: wire(res.running as unknown as Record<string, unknown>),
      stopped: res.stopped ?? null,
      raced: res.raced ?? false,
      now: Date.now(),
    }, { headers: noStore });
  } catch (e) {
    console.error('[Timer]', (e as Error).message);
    return NextResponse.json(
      { ok: false, error: 'TIMER_FAILED', message: 'Could not save — please try again.' },
      { status: 500, headers: noStore },
    );
  }
}
