// The day: what was tracked, and what is planned. Port of /api/day
// (public/_worker.js:1148-1188, v29.0 + v29.1).
//
//   GET  ?date=YYYY-MM-DD → the caller's OWN blocks for that IST day, the total, and
//                           whatever plan exists for it
//   POST { date, outcomes[], planDate, plan[] } → the close-out: mark today's work
//                           done/carry/blocked, and estimate tomorrow's
//
// Days are IST days (see istDayRange). A UTC boundary would file the last two and a half
// hours of every afternoon under tomorrow, which is the sort of error nobody notices
// until a month of timesheets is off by one.
//
// Self-scoped: `email` is taken from the session and appended to every query, so a client
// that posts another person's task id writes nothing. Owning an id is not authority.

import { NextRequest, NextResponse } from 'next/server';
import { applyDayClose, istDayRange, type TimerDb } from '@/lib/timer';
import { rateLimit } from '@/lib/ratelimit';
import { notEligible, timesheetCaller } from '@/lib/timesheet-caller';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };
const badDate = () => NextResponse.json(
  { error: 'BAD_DATE', message: 'Expected YYYY-MM-DD.' }, { status: 400, headers: noStore },
);

export async function GET(request: NextRequest) {
  const { caller, error } = await timesheetCaller();
  if (error) return error;

  const date = (new URL(request.url).searchParams.get('date') || '').slice(0, 10);
  const range = istDayRange(date);
  if (!range) return badDate();

  try {
    const blocks = await caller.db.timeBlock.findMany({
      where: {
        email: caller.email,
        startMs: { gte: BigInt(range.startMs), lt: BigInt(range.endMs) },
      },
      orderBy: { startMs: 'asc' },
    });
    const plan = await caller.db.dayPlan.findMany({
      where: { email: caller.email, day: date },
    });

    // Summed server-side so every reader agrees. A running block has no minutes yet and
    // contributes 0 — the banner shows its elapsed time live, and adding a half-finished
    // block into a day total is how the same day reads differently on two screens.
    const loggedMinutes = blocks.reduce((s, b) => s + (b.minutes || 0), 0);

    return NextResponse.json({
      ok: true, date, loggedMinutes, plan,
      blocks: blocks.map((b) => ({
        ...b,
        startMs: Number(b.startMs),
        endMs: b.endMs == null ? null : Number(b.endMs),
      })),
    }, { headers: noStore });
  } catch (e) {
    console.error('[Day]', (e as Error).message);
    return NextResponse.json({ ok: false, error: 'DAY_FAILED' }, { status: 500, headers: noStore });
  }
}

export async function POST(request: NextRequest) {
  const { caller, error } = await timesheetCaller();
  if (error) return error;

  // The same wall as the timer, for the same reason: an account that cannot log time
  // should not be accumulating a plan or outcomes either.
  const gate = notEligible(caller);
  if (gate) return gate;

  const limited = await rateLimit('timesheet', caller.email);
  if (limited) return limited;

  let body: Record<string, unknown> = {};
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'BAD_JSON' }, { status: 400 }); }

  const outcomes = Array.isArray(body.outcomes) ? body.outcomes as Record<string, unknown>[] : [];
  const plan = Array.isArray(body.plan) ? body.plan as Record<string, unknown>[] : [];

  // Each half is validated only if it is actually being used. A close-out that only
  // plans tomorrow must not be rejected for omitting today's date.
  const range = outcomes.length ? istDayRange(String(body.date || '').slice(0, 10)) : null;
  if (outcomes.length && !range) return badDate();

  const planDate = String(body.planDate || '').slice(0, 10);
  if (plan.length && !istDayRange(planDate)) return badDate();

  try {
    const res = await applyDayClose(caller.db as unknown as TimerDb, caller.email, {
      range, outcomes, planDate: plan.length ? planDate : null, plan,
    });
    return NextResponse.json({ ...res }, { headers: noStore });
  } catch (e) {
    console.error('[Day]', (e as Error).message);
    return NextResponse.json({ ok: false, error: 'DAY_FAILED' }, { status: 500, headers: noStore });
  }
}
