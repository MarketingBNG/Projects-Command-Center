// The integrity engine. Port of public/_worker.js:411-998 (BEGIN/END_INTEGRITY_ENGINE,
// v30, ENGINE_VERSION 2026.08.22.1).
//
// WHAT THIS IS. It compares two snapshots of the same task and says what changed in a way
// that reflects on the record's truthfulness: a due date that moved, a task that went
// quietly overdue, one that was closed with no time against it, one carrying no dates at
// all. Those observations then roll up into a per-person scorecard.
//
// WHAT IT IS NOT. It never writes to Zoho and never invents a number. Every pillar returns
// null when its inputs do not exist, and null is NOT zero — a null must render as "—". A
// scorecard that shows 0% because it had nothing to measure is worse than one that says so,
// because the first is indistinguishable from real failure and destroys trust in week one.
//
// THE ASYMMETRY IS THE DESIGN. Moving a date and saying why costs 1 point; moving it
// silently costs 8; letting a task rot past its due date costs 10. If deferral were punished
// harder than silence, people would stop deferring and start hiding, and management would
// lose the early-warning signal the whole thing exists to produce. Do not "balance" these
// weights without understanding that.
//
// Everything here is pure and unit-tested in tools/test_integrity.mjs. The persistence and
// the HTTP surface live elsewhere precisely so these rules can be tested without a database.

export const ENGINE_VERSION = '2026.08.22.1';

const IST_OFFSET_MIN = 330;

/**
 * Integrity tracking start.
 *
 * A task CREATED on or after this date was watched from birth, so its first due date is a
 * genuine plan-time commitment. An older task's first-observed due date may already have
 * slipped before anyone was looking, so it is labelled `observed_at_golive` and must never
 * be presented as plan-time.
 */
export const INTEGRITY_GO_LIVE = '2026-08-22';

/** A Zoho UTC datetime → an IST calendar date (YYYY-MM-DD). null if unparseable. */
export function toIstDate(isoUtc: string | null | undefined): string | null {
  if (!isoUtc) return null;
  const t = Date.parse(isoUtc);
  if (Number.isNaN(t)) return null;
  return new Date(t + IST_OFFSET_MIN * 60000).toISOString().slice(0, 10);
}

export function daysBetween(aIso: string, bIso: string): number | null {
  const a = Date.parse(aIso), b = Date.parse(bIso);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}

export function round1(n: number): number { return Math.round(n * 10) / 10; }

/** Owners arrive as an array or as the JSON string a database column holds. */
function safeOwners(v: unknown): string[] {
  if (Array.isArray(v)) return v as string[];
  try { const p = JSON.parse(String(v)); return Array.isArray(p) ? p : []; }
  catch { return []; }
}

// ── Snapshot rows ─────────────────────────────────────────────────────────────

/** One task as it was at one moment. The unit the engine diffs. */
export interface SnapshotRow {
  taskId: string;
  taskName: string;
  projectName: string;
  projectIsActive: boolean;
  /** ZPUIDs, or the JSON string of them. */
  ownerZpuids: string | string[];
  ownerEmails: string | string[];
  startDate: string | null;
  endDate: string | null;
  statusIsClosed: boolean;
  statusName: string;
  completedOn: string | null;
  createdTime: string | null;
  zohoLastModified: string | null;
  loggedTotalHhmm: string;
  /** Minutes logged in Zoho, derived from loggedTotalHhmm. Not persisted. */
  zohoLoggedMin?: number | null;
  /** Minutes logged in OUR timer store. `null`/absent = UNKNOWN, and 0 = known-zero. */
  ccLoggedMin?: number | null;
  completionPct: number;
  department: string;
  /** Set by the adapter when it can tell; see deriveActivitySignal. */
  hadActivitySincePrev?: boolean | null;
  baselineEndDate?: string | null;
  baselineSource?: 'plan_time' | 'observed_at_golive' | null;
}

export type EventType =
  | 'date_shift' | 'unscheduled' | 'rework' | 'zero_log_close' | 'silent_overdue'
  | 'retro_log' | 'overrun';

export type Severity = 'info' | 'warn' | 'breach';

export interface IntegrityEvent {
  eventType: EventType;
  taskId: string;
  taskName: string;
  projectName: string;
  zpuid: string | null;
  ownerEmail: string | null;
  oldValue: string | null;
  newValue: string | null;
  magnitude: number | null;
  severity: Severity;
  /** Pre-go-live undated task: surfaced for cleanup, never scored. */
  backlog?: boolean;
  shiftCountForTask?: number;
  /** Set once the person explains it — this is what makes a shift cost 1 instead of 8. */
  reasonGivenAt?: string | null;
  shared?: boolean;
  ownerZpuid?: string;
  openedAt?: string | null;
  resolvedAt?: string | null;
}

function mk(
  eventType: EventType, task: SnapshotRow, zpuid: string | null,
  extra: Partial<IntegrityEvent>,
): IntegrityEvent {
  return {
    eventType,
    taskId: task.taskId,
    taskName: task.taskName,
    projectName: task.projectName,
    zpuid,
    ownerEmail: null,
    oldValue: null,
    newValue: null,
    magnitude: null,
    severity: 'info',
    ...extra,
  };
}

export interface DiffCtx {
  todayIst: string;
  priorShiftCount?: number;
  goLive?: string;
}

/**
 * Diff the previous and current snapshot of ONE task. Empty array = nothing of note.
 */
export function diffTask(
  prev: SnapshotRow | null, curr: SnapshotRow, ctx: DiffCtx,
): IntegrityEvent[] {
  const events: IntegrityEvent[] = [];
  const owners = safeOwners(curr.ownerZpuids);
  const primary = owners[0] ?? null;
  const today = ctx.todayIst;

  // 1. UNSCHEDULED — no dates at all, so the task is invisible on every date view.
  //
  // BACKLOG IS NOT BEHAVIOUR. 91% of this portal's open tasks predate tracking and carry
  // no due date; two people hold about 1,900 each. Charging 4 points per task would floor
  // both of them at 0 on day one for a data-hygiene backlog they did not create this week
  // — a computable number that means nothing, which is exactly what this engine refuses to
  // produce elsewhere. So a task created before go-live is still SURFACED (managers need
  // the cleanup list) but flagged `backlog` and scored at zero. A task created after
  // go-live with no dates is this week's behaviour, and it counts.
  if (!curr.startDate && !curr.endDate && !curr.statusIsClosed) {
    const createdIst = curr.createdTime ? toIstDate(curr.createdTime) : null;
    const backlog = !createdIst || createdIst < (ctx.goLive || INTEGRITY_GO_LIVE);
    events.push(mk('unscheduled', curr, primary, {
      severity: backlog ? 'info' : 'warn',
      backlog,
      newValue: 'no start date, no due date',
    }));
  }

  if (!prev) return events;   // first sight — there is nothing to diff against

  // 2. DATE SHIFT — the due date moved. The headline signal.
  const prevEnd = toIstDate(prev.endDate);
  const currEnd = toIstDate(curr.endDate);
  if (prevEnd && currEnd && prevEnd !== currEnd) {
    const moved = daysBetween(prevEnd, currEnd);
    const shiftCount = (ctx.priorShiftCount ?? 0) + 1;
    events.push(mk('date_shift', curr, primary, {
      oldValue: prevEnd,
      newValue: currEnd,
      magnitude: moved,
      // A push-out is what management cares about. Pulling a date IN is good news.
      severity: (moved ?? 0) > 0 ? (shiftCount >= 3 ? 'breach' : 'warn') : 'info',
      shiftCountForTask: shiftCount,
    }));
  }

  // 3. DATE REMOVED — a task quietly becoming unscheduled. Deliberately a breach:
  // deleting the date is not replanning, it is removing the work from view.
  if (prevEnd && !currEnd && !curr.statusIsClosed) {
    events.push(mk('unscheduled', curr, primary, {
      oldValue: prevEnd,
      newValue: null,
      severity: 'breach',
    }));
  }

  // 4. REWORK — was closed, now open again.
  if (prev.statusIsClosed && !curr.statusIsClosed) {
    events.push(mk('rework', curr, primary, {
      oldValue: prev.statusName,
      newValue: curr.statusName,
      severity: 'warn',
    }));
  }

  // 5. ZERO-LOG CLOSE — marked done with no time recorded anywhere.
  //
  // ccLoggedMin === 0 means KNOWN-zero in our own timer store. null or absent means
  // UNKNOWN (the timer read failed this sweep), and an unknown must NOT become an
  // accusation: a permanent "closed with no time logged" mark against someone who did
  // track their time is the kind of error that ends the whole project's credibility. So
  // an unknown skips the check entirely.
  const newlyClosed = !prev.statusIsClosed && curr.statusIsClosed;
  if (newlyClosed && curr.ccLoggedMin === 0 && (curr.zohoLoggedMin ?? 0) === 0) {
    events.push(mk('zero_log_close', curr, primary, {
      newValue: curr.statusName,
      severity: 'warn',
    }));
  }

  // 6. SILENT OVERDUE — past due, still open, and nobody touched it.
  //
  // CAUTION: Zoho's modified_time does NOT track task activity. A comment or a timelog
  // does not bump it. So the adapter has to supply an explicit hadActivitySincePrev
  // (see deriveActivitySignal), and we honour it whenever it is present. The bare
  // last-modified equality below is a weak fallback only: on its own it fires false
  // breaches at people who were working on the task the whole time.
  if (currEnd && currEnd < today && !curr.statusIsClosed) {
    const untouched = (curr.hadActivitySincePrev === true) ? false
      : (curr.hadActivitySincePrev === false) ? true
        : (prev.zohoLastModified === curr.zohoLastModified);
    const noShift = prevEnd === currEnd;
    if (untouched && noShift) {
      events.push(mk('silent_overdue', curr, primary, {
        oldValue: currEnd,
        magnitude: daysBetween(currEnd, today),
        severity: 'breach',
      }));
    }
  }

  return events;
}

/**
 * Should this task appear on someone's TODAY screen?
 *
 * Auto-derived — the employee never curates a list, because a curated list is a list you
 * can quietly leave things off. An open task NEVER falls off merely because its due date
 * passed: that was the exact defect that made a colleague's completed work look like
 * nothing had been done.
 */
export function isOnTodayBoard(task: SnapshotRow, zpuid: string, todayIst: string): boolean {
  if (!task.projectIsActive) return false;
  if (!safeOwners(task.ownerZpuids).includes(zpuid)) return false;
  if (task.statusIsClosed) {
    return toIstDate(task.completedOn) === todayIst;   // today's wins still show
  }
  const s = toIstDate(task.startDate);
  const e = toIstDate(task.endDate);
  if (!s && !e) return true;                           // unscheduled — always surface
  if (e && e < todayIst) return true;                  // overdue-open — always stays
  if (s && e) return s <= todayIst && todayIst <= e;   // in range
  if (e) return true;                                  // due today or later, no start
  return s! <= todayIst;                               // started, open-ended
}

/** Hours between the end of the work day and when the time was actually entered. */
export function retroHours(workDateIst: string, enteredAtUtc: string): number | null {
  const endOfWorkDay = Date.parse(`${workDateIst}T18:30:00+05:30`);
  const entered = Date.parse(enteredAtUtc);
  if (Number.isNaN(endOfWorkDay) || Number.isNaN(entered)) return null;
  return Math.max(0, (entered - endOfWorkDay) / 3600000);
}
export const RETRO_THRESHOLD_HOURS = 24;

// ── Minutes ───────────────────────────────────────────────────────────────────
// Zoho emits "HH:MM"; everything here works in integer minutes.

/** null on anything that is not exactly HH:MM — fail loud, let the caller decide. */
export function hhmmToMinutes(s: unknown): number | null {
  if (s === null || s === undefined || s === '') return null;
  const m = String(s).match(/^(\d+):([0-5]\d)$/);
  if (!m) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

export function minutesToHhmm(min: number | null | undefined): string | null {
  if (min === null || min === undefined) return null;
  const sign = min < 0 ? '-' : '';
  const a = Math.abs(Math.round(min));
  return `${sign}${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')}`;
}

// ── Standard times ────────────────────────────────────────────────────────────

export interface StandardTimeCard {
  id: string;
  matchPattern: string;
  stMinutes: number;
  department: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
}

/**
 * Resolve the standard time for a task name.
 *
 * Longest matching pattern wins, and a department-specific card beats a firm-wide one —
 * "GST filing" is not the same amount of work in two different teams. Returns null when no
 * card matches, and never guesses a number: efficiency simply stays null.
 */
export function resolveStandardTime(
  taskName: string, department: string | null, cards: StandardTimeCard[], onDate: string,
): { stMinutes: number; cardId: string } | null {
  if (!taskName) return null;
  const name = taskName.toLowerCase();
  const eligible = (cards || []).filter((c) =>
    name.includes(c.matchPattern.toLowerCase())
    && c.effectiveFrom <= onDate
    && (c.effectiveTo === null || c.effectiveTo === undefined || c.effectiveTo > onDate)
    && (c.department === null || c.department === undefined || c.department === department));
  if (eligible.length === 0) return null;
  eligible.sort((a, b) => {
    const deptA = a.department ? 1 : 0, deptB = b.department ? 1 : 0;
    if (deptA !== deptB) return deptB - deptA;
    return b.matchPattern.length - a.matchPattern.length;
  });
  return { stMinutes: eligible[0].stMinutes, cardId: eligible[0].id };
}

// ── The pillars ───────────────────────────────────────────────────────────────
// Each returns null when it is not computable. Null is not zero.

export interface ClosedTask {
  taskId: string;
  taskName: string;
  shared: boolean;
  stMinutes: number | null;
  etMinutes: number | null;
  actualMinutes: number | null;
  completedOn: string | null;
  baselineEndDate: string | null;
  baselineSource: string | null;
}

export function efficiency(closedTasks: ClosedTask[]): number | null {
  const usable = closedTasks.filter((t) => (t.stMinutes ?? 0) > 0 && (t.actualMinutes ?? 0) > 0);
  if (usable.length === 0) return null;
  const st = usable.reduce((s, t) => s + (t.stMinutes || 0), 0);
  const at = usable.reduce((s, t) => s + (t.actualMinutes || 0), 0);
  return round1((st / at) * 100);
}

/**
 * Estimate accuracy — the calibration control that keeps efficiency honest.
 *
 * Efficiency alone is trivially gamed by inflating estimates, so this scores how close the
 * estimate was to reality and padding shows up. Deliberately SYMMETRIC: a large
 * under-estimate is penalised as hard as an equal over-estimate. Floors at 0, so misses
 * beyond 100% are indistinguishable from each other. 100 = perfectly calibrated.
 */
export function estimateAccuracy(closedTasks: ClosedTask[]): number | null {
  const usable = closedTasks.filter((t) => (t.etMinutes ?? 0) > 0 && (t.actualMinutes ?? 0) > 0);
  if (usable.length === 0) return null;
  const scores = usable.map((t) => {
    const err = Math.abs((t.actualMinutes || 0) - (t.etMinutes || 0)) / (t.etMinutes || 1);
    return Math.max(0, 1 - err) * 100;
  });
  return round1(scores.reduce((a, b) => a + b, 0) / scores.length);
}

/**
 * On-time = closed on or before the due date that was set at plan time (the baseline).
 *
 * completedOn is a UTC timestamp and is compared in IST, like everything else here. A
 * 20:00Z close is 01:30 IST the next day, so comparing raw stamps would count a late close
 * as on-time — and a scorecard that errs toward "on-time" is still a lying scorecard.
 */
export function onTimePct(closedTasks: ClosedTask[]): number | null {
  const usable = closedTasks.filter((t) => t.completedOn && t.baselineEndDate);
  if (usable.length === 0) return null;
  const ok = usable.filter((t) => toIstDate(t.completedOn)! <= t.baselineEndDate!.slice(0, 10));
  return round1((ok.length / usable.length) * 100);
}

/** First-pass yield = closed, and stayed closed. */
export function firstPassYield(closedTasks: ClosedTask[], reworkTaskIds: string[]): number | null {
  if (closedTasks.length === 0) return null;
  const set = new Set(reworkTaskIds);
  const clean = closedTasks.filter((t) => !set.has(t.taskId));
  return round1((clean.length / closedTasks.length) * 100);
}

/** Effectiveness = on-time × first-pass yield. Speed without quality scores low. */
export function effectiveness(onTime: number | null, fpy: number | null): number | null {
  if (onTime === null || fpy === null) return null;
  return round1((onTime / 100) * (fpy / 100) * 100);
}

export function timesheetCoverage(
  minutesLogged: number, workingDays: number, dailyCapacityMin: number,
): number | null {
  const capacity = workingDays * dailyCapacityMin;
  if (capacity <= 0) return null;
  return round1(Math.min(100, (minutesLogged / capacity) * 100));
}

export function planAdherence(plannedTaskIds: string[], taskIdsWithTime: string[]): number | null {
  if (plannedTaskIds.length === 0) return null;
  const worked = new Set(taskIdsWithTime);
  const hit = plannedTaskIds.filter((id) => worked.has(id));
  return round1((hit.length / plannedTaskIds.length) * 100);
}

// ── The integrity score ───────────────────────────────────────────────────────

/**
 * Starts at 100 and deducts for behaviour that degrades the truthfulness of the record.
 *
 * See the header: the asymmetry between an explained deferral (1) and a hidden one (8) or a
 * silence (10) is the entire mechanism. It is what makes telling the truth cheaper than
 * concealing, which is the only way this produces an early warning instead of a hiding game.
 */
export const INTEGRITY_WEIGHTS: Record<string, number> = {
  date_shift_with_reason: 1,   // honest replanning — near-free
  date_shift_no_reason: 8,     // moved the goalposts quietly
  date_shift_repeat: 12,       // third or later shift on the same task
  silent_overdue: 10,          // past due, no close, no shift, no comment
  zero_log_close: 6,           // "done" with no time recorded
  retro_log: 3,                // time entered more than 24h late
  unscheduled: 4,              // task carries no dates at all
  overrun_unflagged: 5,        // blew past the estimate without raising it
};

/**
 * No single CATEGORY may dominate the total.
 *
 * Without this, one systemic condition — a pile of undated tasks, a bad week of shifts —
 * drives the score to 0 and the number stops discriminating between people at all: every
 * heavy case reads identically. A capped category still ranks. The cap is PER category, so
 * several different problems do still add up.
 */
export const INTEGRITY_MAX_PENALTY_PER_CATEGORY = 24;

export interface IntegrityScore {
  score: number;
  breakdown: Record<string, number>;
  capped: Record<string, { counted: number; uncapped: number }>;
}

export function integrityScore(events: IntegrityEvent[]): IntegrityScore {
  const breakdown: Record<string, number> = {};
  const byKey: Record<string, number> = {};
  for (const ev of events) {
    const key = integrityKeyFor(ev);
    if (!key) continue;
    breakdown[key] = (breakdown[key] || 0) + 1;
    byKey[key] = (byKey[key] || 0) + (INTEGRITY_WEIGHTS[key] ?? 0);
  }
  let score = 100;
  const capped: IntegrityScore['capped'] = {};
  for (const [key, raw] of Object.entries(byKey)) {
    const applied = Math.min(raw, INTEGRITY_MAX_PENALTY_PER_CATEGORY);
    if (applied < raw) capped[key] = { counted: applied, uncapped: raw };
    score -= applied;
  }
  return { score: Math.max(0, round1(score)), breakdown, capped };
}

/** Which weight an event attracts, or null when it is visible but not scored. */
export function integrityKeyFor(ev: IntegrityEvent): string | null {
  switch (ev.eventType) {
    case 'date_shift':
      if ((ev.shiftCountForTask ?? 0) >= 3) return 'date_shift_repeat';
      return ev.reasonGivenAt ? 'date_shift_with_reason' : 'date_shift_no_reason';
    case 'silent_overdue': return 'silent_overdue';
    case 'zero_log_close': return 'zero_log_close';
    case 'retro_log': return 'retro_log';
    // A pre-go-live undated task is backlog, not concealment: visible, never scored.
    case 'unscheduled': return ev.backlog ? null : 'unscheduled';
    case 'overrun': return ev.reasonGivenAt ? null : 'overrun_unflagged';
    default: return null;
  }
}

export interface ScorecardInput {
  closedTasks?: ClosedTask[];
  reworkTaskIds?: string[];
  integrityEvents?: IntegrityEvent[];
  minutesLogged?: number;
  workingDays?: number;
  dailyCapacityMin?: number;
  plannedTaskIds?: string[];
  taskIdsWithTime?: string[];
}

export interface Scorecard {
  engineVersion: string;
  efficiencyPct: number | null;
  estimateAccuracyPct: number | null;
  onTimePct: number | null;
  firstPassYieldPct: number | null;
  effectivenessPct: number | null;
  timesheetCoveragePct: number | null;
  planAdherencePct: number | null;
  integrityScore: number;
  integrityBreakdown: Record<string, number>;
  integrityCapped: IntegrityScore['capped'];
  tasksClosed: number;
  minutesLogged: number;
}

export function buildScorecard(input: ScorecardInput): Scorecard {
  const {
    closedTasks = [], reworkTaskIds = [], integrityEvents = [],
    minutesLogged = 0, workingDays = 5, dailyCapacityMin = 480,
    plannedTaskIds = [], taskIdsWithTime = [],
  } = input;
  const ot = onTimePct(closedTasks);
  const fpy = firstPassYield(closedTasks, reworkTaskIds);
  const ig = integrityScore(integrityEvents);
  return {
    engineVersion: ENGINE_VERSION,
    efficiencyPct: efficiency(closedTasks),
    estimateAccuracyPct: estimateAccuracy(closedTasks),
    onTimePct: ot,
    firstPassYieldPct: fpy,
    effectivenessPct: effectiveness(ot, fpy),
    timesheetCoveragePct: timesheetCoverage(minutesLogged, workingDays, dailyCapacityMin),
    planAdherencePct: planAdherence(plannedTaskIds, taskIdsWithTime),
    integrityScore: ig.score,
    integrityBreakdown: ig.breakdown,
    integrityCapped: ig.capped,
    tasksClosed: closedTasks.length,
    minutesLogged,
  };
}

// ── Live states (banners and nudges) ──────────────────────────────────────────

export function overrunState(elapsedMin: number, etMin: number | null | undefined) {
  if (!etMin || etMin <= 0) return { level: 'none' as const, pct: null };
  const pct = (elapsedMin / etMin) * 100;
  if (pct >= 150) return { level: 'breach' as const, pct: round1(pct) };
  if (pct >= 100) return { level: 'over' as const, pct: round1(pct) };
  if (pct >= 80) return { level: 'near' as const, pct: round1(pct) };
  return { level: 'ok' as const, pct: round1(pct) };
}

export function capacityState(committedMin: number, capacityMin: number) {
  if (capacityMin <= 0) return { level: 'unknown' as const, pct: null, committedMin, capacityMin };
  const pct = (committedMin / capacityMin) * 100;
  let level: 'ok' | 'over' | 'full' | 'under' = 'ok';
  if (pct > 110) level = 'over';
  else if (pct > 100) level = 'full';
  else if (pct < 60) level = 'under';
  return { level, pct: round1(pct), committedMin, capacityMin };
}

// ── Adapter helpers ───────────────────────────────────────────────────────────

/**
 * Attribution: a co-owned task's event lands on EVERY roster owner, flagged `shared` so a
 * manager can see it was not a solo miss (Akshay's call, 22 Aug 2026).
 *
 * Detection is per-task; attribution is per-owner. One row out per (event, owner).
 */
export function fanOutEventsToOwners(
  events: IntegrityEvent[],
  owners: { z?: string; e?: string; n?: string }[],
): IntegrityEvent[] {
  const list = Array.isArray(owners) ? owners.filter((o) => o && o.z) : [];
  if (!list.length) return [];
  const shared = list.length > 1;
  const rows: IntegrityEvent[] = [];
  for (const ev of events) {
    for (const o of list) {
      rows.push({
        ...ev,
        ownerZpuid: String(o.z),
        ownerEmail: String(o.e || '').toLowerCase(),
        shared,
      });
    }
  }
  return rows;
}

/**
 * Was the task genuinely touched between two snapshots?
 *
 * Zoho's modified_time alone is unreliable (comments and timelogs do not bump it), so this
 * ORs together every change signal the sweep already carries. It is an APPROXIMATION, not a
 * full comment and status-history read, and must be labelled as one — but it is far safer
 * than last-modified equality alone, which fires false silent-overdue breaches.
 *
 * null on first sight, meaning unknown.
 */
export function deriveActivitySignal(
  prev: SnapshotRow | null, curr: SnapshotRow,
): boolean | null {
  if (!prev) return null;
  const chg = (a: unknown, b: unknown) => String(a ?? '') !== String(b ?? '');
  return chg(prev.zohoLastModified, curr.zohoLastModified)
    || chg(prev.loggedTotalHhmm, curr.loggedTotalHhmm)
    || chg(prev.completionPct, curr.completionPct)
    || chg(prev.statusName, curr.statusName);
}

/** The swept record (lib/swept-task.ts) → the snapshot row this engine reads. */
export function snapshotRowFromMapped(m: Record<string, any>): SnapshotRow {
  const owners = Array.isArray(m.owners) ? m.owners : [];
  const loggedHhmm = (m.lh && typeof m.lh === 'object') ? (m.lh.t || '') : (m.lh || '');
  return {
    taskId: String(m.id),
    taskName: m.name || '',
    projectName: m.pname || '',
    projectIsActive: true,
    ownerZpuids: JSON.stringify(owners.map((o: any) => String(o.z)).filter(Boolean)),
    ownerEmails: JSON.stringify(owners.map((o: any) => String(o.e || '').toLowerCase()).filter(Boolean)),
    startDate: m.sd || null,
    endDate: m.due || null,
    statusIsClosed: !!m.closed,
    statusName: m.st || '',
    completedOn: m.co || null,
    createdTime: m.ct || null,
    zohoLastModified: m.lm || null,
    loggedTotalHhmm: loggedHhmm,
    zohoLoggedMin: hhmmToMinutes(loggedHhmm),
    completionPct: m.pc ?? 0,
    department: m.dept || '',
  };
}

/**
 * The baseline due date, frozen the FIRST time a task actually HAS one.
 *
 * Not merely first sight: a task born unscheduled must not freeze a null baseline forever
 * and then be excluded from on-time scoring for the rest of its life. So the caller keeps
 * trying on later sweeps, and {null, null} lets the scorecard tell "no baseline yet" apart
 * from "on-time-eligible".
 *
 * The source is the honesty label. `plan_time` means we watched the task get planned;
 * `observed_at_golive` means its first due date may already have slipped before anyone was
 * looking. NEVER return a source without a baseline — that would claim plan-time knowledge
 * we do not have.
 */
export function freshBaseline(
  curr: SnapshotRow, goLive: string,
): { be: string | null; bs: 'plan_time' | 'observed_at_golive' | null } {
  if (!curr.endDate) return { be: null, bs: null };
  const be = toIstDate(curr.endDate);
  const createdIst = curr.createdTime ? toIstDate(curr.createdTime) : null;
  const bs = (createdIst && createdIst >= goLive) ? 'plan_time' : 'observed_at_golive';
  return { be, bs };
}

/**
 * STATE events describe a condition that is currently true — the task IS silently overdue,
 * IS unscheduled — so there is at most one OPEN episode per (task, owner, type), resolved
 * when it clears. POINT events are instantaneous facts (a shift happened, a rework
 * happened) and many are allowed.
 */
export const STATE_EVENT_TYPES: EventType[] = ['silent_overdue', 'unscheduled'];
export function isStateEvent(type: string): boolean {
  return STATE_EVENT_TYPES.includes(type as EventType);
}

/**
 * Weekdays in [startMs, endMs) — the DENOMINATOR of the published coverage percentage.
 *
 * Weekends only. The portal has no holiday calendar, so a festival week overstates capacity
 * and understates everyone's coverage by however many holidays fall in it. That is reported
 * as `working_days_basis` and never hidden.
 */
export function workingDaysBetween(startMs: number, endMs: number): number {
  let n = 0;
  for (let t = startMs; t < endMs; t += 86400000) {
    const d = new Date(t + IST_OFFSET_MIN * 60000).getUTCDay();   // IST day of week
    if (d !== 0 && d !== 6) n++;
  }
  return n;
}

/**
 * Structured reason codes for explaining a slipped date or an overrun.
 *
 * A fixed list plus free text, so the deferral register is analysable — "why does this team
 * slip?" becomes answerable — and a person explains in two taps instead of writing prose.
 * 'other' REQUIRES text.
 */
export const REASON_CODES: Record<string, string> = {
  client_delay: 'Waiting on the client',
  dependency: 'Blocked by someone or something else',
  reprioritised: 'Higher-priority work came in',
  scope_change: 'The work itself changed',
  capacity: 'Not enough capacity that day',
  estimate_wrong: 'It was bigger than estimated',
  leave: 'I was on leave',
  other: 'Other (please say)',
};

/**
 * Only these types have a reason-aware weight, i.e. only here does an explanation actually
 * change the score (date_shift 8→1, overrun 5→0). A reason on any other type is kept as
 * useful context but must NOT be presented as if it improved anything.
 */
export function reasonAffectsScore(eventType: string): boolean {
  return eventType === 'date_shift' || eventType === 'overrun';
}

/**
 * May this caller file a reason on this event?
 *
 * SELF-ONLY. A manager — or a partner — must not be able to file an explanation on someone
 * else's behalf: that puts words in a person's mouth on their own performance record. The
 * route and the test run this same function rather than each implementing the rule.
 */
export function canExplainEvent(
  callerEmail: string, eventRow: { ownerEmail?: string | null } | null,
): boolean {
  if (!eventRow) return false;
  const me = String(callerEmail || '').toLowerCase();
  if (!me) return false;
  return String(eventRow.ownerEmail || '').toLowerCase() === me;
}

/**
 * Which events count as a LIVE penalty on today's score, rather than history?
 *
 *   POINT events (date_shift, rework, zero_log_close, retro_log) are facts that happened:
 *   they count when they happened inside the window.
 *   STATE events (silent_overdue, unscheduled) are conditions: they count only while still
 *   OPEN.
 *
 * That second rule is what makes a mark on a vanished task history-only — the episode is
 * closed with `task_removed`, so it still shows in history but stops deducting.
 */
export function isLivePenalty(
  ev: IntegrityEvent, windowStartIso: string, windowEndIso: string,
): boolean {
  if (isStateEvent(ev.eventType)) return ev.resolvedAt == null;
  const at = ev.openedAt || '';
  return at >= windowStartIso && at < windowEndIso;
}

/** Deterministic id for a POINT event, so the same occurrence is never recorded twice. */
export function eventRowId(
  ev: IntegrityEvent, ownerZpuid: string, lm: string | null,
): string | null {
  switch (ev.eventType) {
    case 'date_shift': return `ds:${ev.taskId}:${ownerZpuid}:${ev.oldValue}:${ev.newValue}`;
    case 'rework': return `rw:${ev.taskId}:${ownerZpuid}:${lm || ''}`;
    case 'zero_log_close': return `zlc:${ev.taskId}:${ownerZpuid}:${lm || ''}`;
    case 'retro_log': return `rl:${ev.taskId}:${ownerZpuid}:${ev.magnitude ?? ''}`;
    default: return null;   // state events use episode ids, not this
  }
}

export interface AssembleOpts {
  windowStartIso: string;
  windowEndIso: string;
  workingDays: number;
  dailyCapacityMin: number;
  onDate: string;
}

/**
 * Assemble what buildScorecard expects from raw stored rows. PURE — the caller does all
 * the I/O, so the assembly rules (which tasks count, how actuals and estimates join, what
 * counts as a live penalty, how honest the baseline is) are unit-testable.
 */
export function assembleScorecardInput(
  closedSnapshots: SnapshotRow[],
  minutesByTask: Map<string, number>,
  planRows: { taskId: string; etMinutes: number }[],
  events: IntegrityEvent[],
  stCards: StandardTimeCard[],
  opts: AssembleOpts,
) {
  const { windowStartIso, windowEndIso, workingDays, dailyCapacityMin, onDate } = opts;
  const cards = Array.isArray(stCards) ? stCards : [];

  const ownerCountOf = (s: SnapshotRow) => {
    try { return (safeOwners(s.ownerEmails) || []).length || 1; } catch { return 1; }
  };

  const closedTasks: ClosedTask[] = closedSnapshots.map((s) => {
    const actual = minutesByTask.get(String(s.taskId)) ?? null;
    const plan = planRows.find((p) => String(p.taskId) === String(s.taskId)) || null;
    const shared = ownerCountOf(s) > 1;
    const st = (cards.length && !shared)
      ? resolveStandardTime(s.taskName, s.department || null, cards, onDate)
      : null;
    return {
      taskId: String(s.taskId),
      taskName: s.taskName,
      shared,
      // EFFICIENCY EXCLUDES CO-OWNED TASKS. The standard time is for the WHOLE task while
      // actualMinutes is only THIS person's, so two people splitting a 60-minute-standard
      // task 30/30 would each score 200%. Pro-rating by owner count would invent a split we
      // do not measure, and this engine never invents a number. So a shared task contributes
      // null here and `efficiency_basis` says so out loud. Estimate accuracy is unaffected
      // (own estimate against own minutes), as are on-time and first-pass yield.
      stMinutes: st ? st.stMinutes : null,
      etMinutes: plan ? plan.etMinutes : null,   // null when the person never estimated it
      actualMinutes: actual,
      completedOn: s.completedOn,
      baselineEndDate: s.baselineEndDate ?? null,
      baselineSource: s.baselineSource ?? null,
    };
  });

  const live = events.filter((e) => isLivePenalty(e, windowStartIso, windowEndIso));
  const reworkTaskIds = events.filter((e) => e.eventType === 'rework').map((e) => String(e.taskId));

  let minutesLogged = 0;
  for (const v of minutesByTask.values()) minutesLogged += (Number(v) || 0);

  const plannedTaskIds = planRows.map((p) => String(p.taskId));
  const taskIdsWithTime = [...minutesByTask.keys()].map(String);

  return {
    input: {
      closedTasks, reworkTaskIds, integrityEvents: live,
      minutesLogged, workingDays, dailyCapacityMin,
      plannedTaskIds, taskIdsWithTime,
    } as ScorecardInput,
    // Honesty metadata. The scorecard must never present a forward-built baseline as a
    // plan-time one, and must say when a pillar is null because its inputs do not exist yet.
    meta: {
      closed_total: closedTasks.length,
      baseline_plan_time: closedTasks.filter((t) => t.baselineSource === 'plan_time').length,
      baseline_observed_at_golive: closedTasks.filter((t) => t.baselineSource === 'observed_at_golive').length,
      baseline_missing: closedTasks.filter((t) => !t.baselineEndDate).length,
      with_estimate: closedTasks.filter((t) => (t.etMinutes ?? 0) > 0).length,
      with_standard_time: closedTasks.filter((t) => (t.stMinutes ?? 0) > 0).length,
      closed_shared: closedTasks.filter((t) => t.shared).length,
      standard_times_configured: cards.length,
      efficiency_basis: 'solo_tasks_only_co_owned_excluded',
      live_penalty_events: live.length,
      history_only_events: events.length - live.length,
      // A still-open mark from an earlier week deducts from THIS week's score too. Split it
      // out so a manager can tell "they slipped this week" from "an old flag is still open"
      // — otherwise someone who has fixed their behaviour still reads as bad, which is how
      // trust in the number dies.
      penalty_carried_from_earlier: live.filter((e) => isStateEvent(e.eventType) && (e.openedAt || '') < windowStartIso).length,
      penalty_in_window: live.filter((e) => !(isStateEvent(e.eventType) && (e.openedAt || '') < windowStartIso)).length,
    },
  };
}
