// The timesheet timer and the day close-out. Port of the v29.0/v29.1 D1 code
// (public/_worker.js:380-492, applyTimerAction / applyDayClose / cappedBlockMinutes /
// istDayRange).
//
// Phase 2 of the write-back app: the firm keeps its OWN record of time here. Nothing is
// pushed to Zoho — that is Phase 3 — so this store can be wrong without corrupting the
// system of record, which is the whole reason it is being built in this order.
//
// The rules that matter, and why each one exists:
//
//   ONE running timer per person, enforced by the database and not by this file. Two
//   taps on Start race: both read "nothing running", both insert, and the person now has
//   two timers and a day that adds up to more hours than they worked. TimeBlock.openFor
//   is a unique column holding the email while a block runs, so the loser of that race
//   gets a constraint violation instead of a second timer.
//
//   A twelve-hour cap on any single block. A timer left running overnight would
//   otherwise record a phantom block of days, and this store is meant to become billing
//   input: an obviously-wrong 38-hour entry is not a rounding error, it is an invoice.
//
//   Days are IST days. "What did I do today" must not depend on the server's offset, and
//   a UTC day boundary would put the last two hours of everyone's afternoon in tomorrow.
//
// The pure functions here are unit-tested in tools/test_timer.mjs against a mock client,
// which is why the write paths take a Prisma-shaped client rather than importing one.

/** 12h. Kills a forgotten overnight timer without capping anybody's real day. */
export const MAX_BLOCK_MIN = 720;

/** Their own estimate for one planned task cannot exceed a day. */
export const MAX_PLAN_MINUTES = 1440;

/** The only outcomes the close-out accepts. Anything else is ignored, not stored. */
export const OUTCOMES = new Set(['done', 'carry', 'blocked']);

/**
 * Whole minutes between two epoch-ms stamps: floored at 0, capped at `maxMin`.
 *
 * Floored rather than allowed negative because a clock that went backwards must not
 * subtract from someone's day, and capped because of the overnight case above.
 */
export function cappedBlockMinutes(
  startMs: number | bigint,
  endMs: number | bigint,
  maxMin: number = MAX_BLOCK_MIN,
): number {
  const raw = Math.floor((Number(endMs) - Number(startMs)) / 60000);
  if (!Number.isFinite(raw) || raw < 0) return 0;
  return Math.min(raw, maxMin);
}

export interface DayRange { startMs: number; endMs: number }

/**
 * The [start, end) epoch bounds of a YYYY-MM-DD **in IST**. null if malformed.
 *
 * The offset is hard-coded rather than taken from the runtime: this is a single-country
 * firm, and reading the server's zone here is how a Vercel region change would silently
 * move everybody's day boundary.
 */
export function istDayRange(dateStr: unknown): DayRange | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) return null;
  const start = Date.parse(`${dateStr}T00:00:00+05:30`);
  if (!Number.isFinite(start)) return null;
  return { startMs: start, endMs: start + 86400000 };
}

// ── The write paths ───────────────────────────────────────────────────────────
//
// These take the client as an argument (`db`) instead of importing lib/prisma, so the
// tests can drive them with a mock and assert the ORDER of operations — closing before
// inserting is not a detail, it is the single-timer rule.

/** The subset of the Prisma client these functions use. Keeps the mock honest. */
export interface TimerDb {
  timeBlock: {
    findFirst(args: unknown): Promise<TimeBlockRow | null>;
    findMany(args: unknown): Promise<TimeBlockRow[]>;
    create(args: unknown): Promise<TimeBlockRow>;
    update(args: unknown): Promise<unknown>;
  };
  /** Tagged-template raw. The only way to do a set UPDATE without a transaction here. */
  $executeRaw(strings: TemplateStringsArray, ...values: unknown[]): Promise<number>;
  dayPlan: {
    findMany(args: unknown): Promise<DayPlanRow[]>;
    upsert(args: unknown): Promise<unknown>;
  };
}

export interface TimeBlockRow {
  id: string;
  email: string;
  taskId: string | null;
  taskName: string | null;
  projectId: string | null;
  account: string | null;
  startMs: bigint | number;
  endMs: bigint | number | null;
  minutes: number | null;
  outcome: string | null;
}

export interface DayPlanRow {
  email: string; day: string; taskId: string;
  taskName: string | null; etMinutes: number; overrideReason: string;
}

export interface TimerMeta {
  taskId: string; taskName: string; projectId: string; account: string;
}

export interface TimerActionResult {
  running: TimeBlockRow | null;
  stopped?: { id: string } | null;
  /** True when a concurrent Start won and this call returned that block instead. */
  raced?: boolean;
}

/** A unique-constraint violation, and nothing else. */
function isUniqueViolation(e: unknown): boolean {
  const code = (e as { code?: string })?.code;
  if (code === 'P2002') return true;
  return /unique|constraint/i.test(String((e as Error)?.message || ''));
}

/** The caller's currently-running block, if any. */
export function findRunning(db: TimerDb, email: string): Promise<TimeBlockRow | null> {
  return db.timeBlock.findFirst({
    where: { email, endMs: null },
    orderBy: { startMs: 'desc' },
  });
}

/**
 * Start or stop the caller's timer.
 *
 * Both actions close whatever is currently running first — Start is deliberately a
 * switch, not a second timer, because "I moved on to something else" is the common case
 * and making people stop before they start is how blocks get lost.
 */
export async function applyTimerAction(
  db: TimerDb,
  email: string,
  action: 'start' | 'stop',
  meta: TimerMeta,
  now: number,
): Promise<TimerActionResult> {
  const cur = await findRunning(db, email);

  /**
   * Close a running block.
   *
   * Writes the CAPPED end, not `now`. If the cap bit, the stored end and the stored
   * minutes have to agree — otherwise a later reader recomputing one from the other gets
   * a different answer than the one that was on the person's screen, and the same block
   * is worth two different invoices.
   *
   * Setting openFor to NULL is what releases the one-open-block slot for the insert.
   */
  const close = (tx: TimerDb, row: TimeBlockRow) => {
    const mins = cappedBlockMinutes(row.startMs, now);
    return tx.timeBlock.update({
      where: { id: row.id },
      data: {
        endMs: BigInt(Number(row.startMs) + mins * 60000),
        minutes: mins,
        openFor: null,
      },
    });
  };

  if (action === 'stop') {
    if (cur) await close(db, cur);
    return { stopped: cur ? { id: cur.id } : null, running: null };
  }

  // START — close, then insert. NOT a transaction: the Neon HTTP adapter rejects every
  // $transaction unconditionally (see lib/prisma.ts, and the grep in tools/test_server.mjs
  // that fails the build for opening one). So the statements are ordered such that every
  // intermediate state is safe to read, which is the house pattern here.
  //
  // WHY THE ORDER IS SAFE. Closing first releases the unique open slot; the insert then
  // claims it. Between those two statements the person briefly has no running timer, and
  // that state is honest rather than lossy — the closed block keeps its minutes, so no
  // recorded time is at risk, only the fact that a clock is ticking.
  //
  // A unique violation on the insert is therefore not "my own old block is in the way" —
  // that one has just released the slot. It can only mean a CONCURRENT request claimed
  // the slot in the gap, which means a timer is running again by the time we look. So the
  // repair is simply to report the block that won: a double-tap ends with one running
  // timer, which is what the person asked for either way.
  try {
    if (cur) await close(db, cur);
    const running = await db.timeBlock.create({
      data: {
        email,
        taskId: meta.taskId, taskName: meta.taskName,
        projectId: meta.projectId, account: meta.account,
        startMs: BigInt(now),
        source: 'timer',
        openFor: email,
      },
    });
    return { running };
  } catch (e) {
    // ONLY the one-open-block violation means "someone else won the race". Any other
    // failure is a real one and must surface — masking a dead database as a successful
    // start is how a day of time goes missing without anybody being told.
    if (!isUniqueViolation(e)) throw e;
    return { running: await findRunning(db, email), raced: true };
  }
}

export interface DayCloseOpts {
  /** IST bounds of the day whose outcomes are being set. null = don't touch outcomes. */
  range: DayRange | null;
  outcomes?: { taskId?: unknown; outcome?: unknown }[];
  /** YYYY-MM-DD being planned. null = don't touch the plan. */
  planDate: string | null;
  plan?: { taskId?: unknown; taskName?: unknown; etMinutes?: unknown; reason?: unknown }[];
}

/**
 * The close-out write: today's outcomes, tomorrow's estimates.
 *
 * Every statement is scoped to `email` AND to the day's range, so a client that posts
 * somebody else's task id changes nothing — the id alone is not authority to write.
 * Unknown outcomes and blank ids are skipped rather than rejected: one malformed row in
 * a batch of twenty must not throw away the other nineteen.
 */
export async function applyDayClose(
  db: TimerDb,
  email: string,
  opts: DayCloseOpts,
): Promise<{ ok: true; wrote: number }> {
  const ops: Promise<unknown>[] = [];

  if (opts.range && Array.isArray(opts.outcomes)) {
    for (const o of opts.outcomes.slice(0, 200)) {
      const taskId = String(o.taskId || '').slice(0, 40);
      const outcome = String(o.outcome || '').toLowerCase();
      if (!taskId || !OUTCOMES.has(outcome)) continue;
      // Raw, because updateMany compiles to a transaction on this adapter and the adapter
      // rejects every one (see lib/prisma.ts). This is a set update — all of one person's
      // blocks on one task, that day — so there is no unique key to address it by.
      //
      // The scoping is unchanged and still the point: email AND task AND the day's bounds, so
      // a client that posts somebody else's task id writes nothing.
      ops.push(db.$executeRaw`
        UPDATE time_block SET outcome = ${outcome}
         WHERE email = ${email} AND "taskId" = ${taskId}
           AND "startMs" >= ${BigInt(opts.range.startMs)} AND "startMs" < ${BigInt(opts.range.endMs)}`);
    }
  }

  if (opts.planDate && Array.isArray(opts.plan)) {
    for (const p of opts.plan.slice(0, 200)) {
      const taskId = String(p.taskId || '').slice(0, 40);
      if (!taskId) continue;
      const et = Math.max(0, Math.min(MAX_PLAN_MINUTES, parseInt(String(p.etMinutes), 10) || 0));
      const row = {
        taskName: String(p.taskName || '').slice(0, 300),
        etMinutes: et,
        overrideReason: String(p.reason || '').slice(0, 300),
      };
      ops.push(db.dayPlan.upsert({
        where: { email_day_taskId: { email, day: opts.planDate, taskId } },
        create: { email, day: opts.planDate, taskId, ...row },
        update: row,
      }));
    }
  }

  // Promise.all, not a transaction: every statement here is independent and idempotent
  // (a scoped UPDATE and a keyed upsert), so a partial failure leaves a partly-closed day
  // that re-closing fixes, and nothing that needs unwinding.
  if (ops.length) await Promise.all(ops);
  return { ok: true, wrote: ops.length };
}

/** Minutes → "2h 15m" / "45m". For the banner and the close-out totals. */
export function fmtMinutes(min: number): string {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  return h ? `${h}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m}m`;
}
