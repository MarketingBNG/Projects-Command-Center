// Task-level predicates, activity heuristics and the swimlane board's column logic.
// Ported from public/index.html sections 13-15B. All pure; the ones that depend on
// "now" take it as a parameter so they can be pinned to fixed dates in tests.

import { daysLate, dueDayNum, fmtDate, isOverdueAt, isToday, istDayNumFromMs } from './format.ts';
import type { Task } from './types.ts';

// esc() and safeText() lived here and are gone. Both were string-assembly guards for
// the old innerHTML renderer: esc() escaped markup JSX now escapes for us, and
// safeText() stopped an object reaching the DOM as "[object Object]" from a template
// literal this app no longer writes. Neither had a caller — only a test each, which is
// a test proving a guard still guards nothing. The real guard for the shape that
// actually caused that bug is logHoursText() below, which IS called and IS tested.

/**
 * Whole days since Zoho last recorded a change, or null when it never said.
 *
 * NINTH v1/v3 DIVERGENCE, and the one with the widest blast radius so far. This read
 * `Number(t.lastUpdated)`, which is correct for v1's `last_modified_time_long` — an
 * epoch-milliseconds number. v3 does not carry that field at all (probed: 0 of 200
 * rows), so the sweep falls back to `last_modified_time`, an ISO string. `Number(
 * "2025-06-04T11:57:30.970Z")` is NaN.
 *
 * NaN is not a small error here, because every comparison against it is false:
 *   * stalledTasks asked `d > 14` -> false for everything, so "Gone Quiet" showed
 *     ZERO stalled tasks. Measured on the live index 24 Aug 2026: the true figure is
 *     1,994 of 2,268 open tasks. The view built specifically to surface neglected
 *     client work was reporting that none existed.
 *   * isTouchedWithin asked `d <= 3` -> false for everything, so Active Now lost two
 *     of its three evidence sources and showed only tasks whose status says "In
 *     Progress" (true count within 3 days: 65).
 *   * evidenceChips never rendered "Touched today" or "Touched Nd ago" at all.
 *
 * Both shapes are accepted now, and the epoch branch is kept rather than replaced: a
 * record cached by an older build still holds the numeric form, and the /api/zoho
 * proxy still speaks v1.
 */
export function daysSinceTouch(t: Task, now: number = Date.now()): number | null {
  if (!t.lastUpdated) return null;
  const raw = String(t.lastUpdated).trim();
  // All digits -> v1's epoch milliseconds. Anything else -> an ISO instant.
  const ms = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return Math.floor((now - ms) / 86400000);
}

function isTouchedWithin(t: Task, days: number, now: number = Date.now()): boolean {
  const d = daysSinceTouch(t, now);
  return d !== null && d <= days;
}

// v27.16: `log_hours` is NOT reliably a string on this endpoint. v27.13 did
// String(raw.log_hours), which renders an object as the literal "[object Object]" —
// it appeared on 100% of rows. The same defect corrupted the metric: hasLoggedTime()
// truthiness-tested that value, and a non-empty string is always truthy, so "has
// logged time" reported 100% when independent samples of this portal measured
// 10–64%. One bug, two symptoms: a visible cosmetic one and an invisible false metric.
//
// Never interpolate a value whose shape has not been proven.
//
// PROBED, not guessed. On the endpoint this app actually calls, log_hours is:
//     {"non_billable_hours": "0.0", "billable_hours": "0.0"}
// v27.16 guessed at total_hours/hours/value — none of which exist — so extraction
// returned empty for every task and "has logged time" went from a false 100% to a
// false 0%. Inverting a wrong answer is not fixing it. The lesson is the standing
// rule in ARCHITECTURE.md: probe the endpoint the code calls, then build.
export function logHoursText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string' || typeof raw === 'number') {
    const s = String(raw).trim();
    return /^0*[:.]?0*$/.test(s.replace(/\s/g, '')) ? '' : s;
  }
  if (typeof raw === 'object') {
    const r = raw as Record<string, unknown>;
    // v27.28: the two API versions disagree on FORMAT, not just keys.
    //   v1  {billable_hours:"1.5"}    decimal hours
    //   v3  {billable_hours:"01:30"}  HH:MM  (and adds total_hours)
    // Parse both. A colon means sexagesimal; otherwise it is decimal.
    // Minutes are CLAMPED because this portal emits malformed values — 0:83, 353:92,
    // 109612:72 have been observed, where Zoho formatted a decimal result as if it
    // were HH:MM. parseInt("83") would silently add 83 minutes and corrupt the total.
    const toHours = (v: unknown): number => {
      if (v === null || v === undefined) return NaN;
      const s = String(v).trim();
      if (!s) return NaN;
      if (s.includes(':')) {
        const [hh, mm] = s.split(':');
        const h = parseInt(hh, 10), m = Math.min(59, Math.max(0, parseInt(mm, 10) || 0));
        return Number.isNaN(h) ? NaN : h + m / 60;
      }
      return parseFloat(s);
    };
    // v3 gives a pre-summed total; prefer it over adding the parts ourselves.
    const tot = toHours(r.total_hours);
    if (!Number.isNaN(tot)) {
      if (tot <= 0) return '';
      return (Number.isInteger(tot) ? tot : tot.toFixed(1)) + 'h';
    }
    const b = toHours(r.billable_hours);
    const nb = toHours(r.non_billable_hours);
    if (!Number.isNaN(b) || !Number.isNaN(nb)) {
      const total = (Number.isNaN(b) ? 0 : b) + (Number.isNaN(nb) ? 0 : nb);
      if (total <= 0) return '';
      // Whole hours read better than "2.0h"; keep one decimal otherwise.
      return (Number.isInteger(total) ? total : total.toFixed(1)) + 'h';
    }
    // Fallbacks for any other shape this API might return elsewhere.
    for (const k of ['log_hours', 'total_hours', 'total', 'hours', 'value', 'display_value']) {
      const v = r[k];
      if (typeof v === 'string' || typeof v === 'number') {
        const s = String(v).trim();
        if (!/^0*[:.]?0*$/.test(s.replace(/\s/g, ''))) return s;
      }
    }
  }
  return '';
}

/** True only when a real, non-zero duration is present. */
export function hasLoggedTime(t: { logHours?: unknown }): boolean {
  const s = logHoursText(t.logHours);
  if (!s) return false;
  const compact = s.replace(/\s/g, '');
  if (/^0*[:.]?0*$/.test(compact)) return false;  // 0, 0:00, 00:00, 0.0
  return /[1-9]/.test(compact);                   // must contain a non-zero digit
}

export function isOpenTask(t: Task): boolean {
  const s = String(t.status || '').toLowerCase();
  return s !== 'done' && (t.progress || 0) < 100;
}

// ── v27.13: ACTIVE NOW ────────────────────────────────────────────────────────
// The board previously answered only "what is due today?". On this data that is
// structurally blind: 41% of open tasks carry no due date at all, so a due-date view
// shows "No tasks today" under every name while people are demonstrably working.
// This view answers "what is being worked on?" from evidence that already exists —
// In Progress status, recent modification, logged time.
//
// Deliberately a UNION with a stated reason per task. Never mix evidence silently:
// every row carries a chip saying why it is here.
export function activeNowTasks(tracked: Task[], now: number = Date.now()): Task[] {
  return tracked.filter((t) =>
    isOpenTask(t) && (
      String(t.zohoStatus || '').toLowerCase().includes('progress') ||
      isTouchedWithin(t, 3, now) ||
      (hasLoggedTime(t) && isTouchedWithin(t, 7, now))
    ));
}

// Open work nobody has touched in a fortnight. In a 29-task open sample this was 72%
// — quietly stalled client work is the failure mode that costs money and generates
// complaints, and nothing in the board surfaced it before.
export function stalledTasks(tracked: Task[], days: number, now: number = Date.now()): Task[] {
  return tracked.filter((t) => {
    if (!isOpenTask(t)) return false;
    const d = daysSinceTouch(t, now);
    return d !== null && d > (days || 14);
  });
}

// ═══════════════════════════════════════════════════════════
// SECTION 15B — SWIMLANE BOARD (read-only, v27.40)
// ═══════════════════════════════════════════════════════════
// Per BNG_BOARD_SPEC_REV2: a board that shows a WORKING SET, with all work reachable —
// not "everything at once", which at ~190 open tasks per person shows nothing usefully.
// Columns are derived from the real Zoho due date. There is no plannedFor yet, so a
// task sits in the column its due date dictates — an honest read of the data, not an
// inferred plan. Each task lands in exactly ONE column (precedence below).
export const BOARD_COLS = [
  { k: 'overdue',   label: 'Overdue',   cls: 'ov' },
  { k: 'today',     label: 'Today',     cls: 'td' },
  { k: 'tomorrow',  label: 'Tomorrow',  cls: 'tm' },
  { k: 'week',      label: 'This Week', cls: 'wk' },
  { k: 'urgent',    label: 'Urgent',    cls: 'ur' },
  { k: 'upcoming',  label: 'Upcoming',  cls: 'up' },
  { k: 'unplanned', label: 'No Date',   cls: 'un' },
] as const;

// Column placement compares IST CALENDAR DAYS, never the viewer's local clock — a US
// or UAE partner must see the same "overdue vs today" an IST colleague sees, and the
// sibling timelog builder anchors to IST for the same reason.
//
// These two used to be defined here as BOARD_IST_MS / boardDueDayNum, a second spelling
// of a rule format.ts also needed. That is exactly how the board's Overdue COLUMN and
// the Overdue FILTER came to disagree: the filter was on local midnight. One definition
// now, in format.ts, imported here. Re-exported under the old names so the board's
// vocabulary reads the same at its call sites.
export { istDayNumFromMs } from './format.ts';
export const boardDueDayNum = dueDayNum;

// Pure + deterministic (takes `todayMs` as a param) so it can be unit-tested without
// the clock. Assumes the task is already open — closed work is filtered out before here.
export function boardColumnFor(task: Task, todayMs: number): string {
  const high = /high|urgent/i.test(task.priority || '');
  const dd = boardDueDayNum(task.dueDate);
  if (dd !== null) {
    const diff = dd - istDayNumFromMs(todayMs);
    if (diff < 0) return 'overdue';
    if (diff === 0) return 'today';
    if (diff === 1) return 'tomorrow';
    if (diff <= 7) return 'week';
    return high ? 'urgent' : 'upcoming';  // dated far out: surface if flagged high
  }
  return high ? 'urgent' : 'unplanned';   // undated: high-priority is the actionable one
}

/** Which open tasks the current filter admits onto the board. */
export function boardWorkingSet(tracked: Task[], filter: string, now: number = Date.now()): Task[] {
  const open = tracked.filter(isOpenTask);
  if (filter === 'active')  return activeNowTasks(open, now);
  if (filter === 'quiet')   return stalledTasks(open, 14, now);
  if (filter === 'overdue') return open.filter((t) => isOverdueAt(t.dueDate, t.progress, now));
  if (filter === 'all')     return open;
  // 'focus' (default): the actionable now — dated within the week, or flagged high.
  return open.filter((t) => {
    const c = boardColumnFor(t, now);
    return c === 'overdue' || c === 'today' || c === 'tomorrow' || c === 'week' || c === 'urgent';
  });
}

/** Why a task is on the Active Now list. Never mix evidence silently: every row
 *  carries a chip saying why it is here. Port of evidenceChips (index.html:2021). */
export function evidenceChips(t: Task, now: number = Date.now()): [string, string][] {
  const out: [string, string][] = [];
  if (String(t.zohoStatus || '').toLowerCase().includes('progress')) out.push(['In Progress', 'var(--accent)']);
  if (isTouchedWithin(t, 1, now)) out.push(['Touched today', 'var(--green)']);
  else if (isTouchedWithin(t, 7, now)) out.push([`Touched ${daysSinceTouch(t, now)}d ago`, 'var(--text3)']);
  if (hasLoggedTime(t)) out.push([`${logHoursText(t.logHours)} logged`, 'var(--purple)']);
  if (String(t.priority || '').toLowerCase() === 'high') out.push(['Urgent', 'var(--red)']);
  return out;
}

export interface Alert {
  type: 'a-ov' | 'a-dt' | 'a-block' | 'a-req';
  icon: string;
  title: string;
  desc: string;
  task: Task;
}

/** Port of getAlertTasks (index.html:3572). Full-access only — the caller gates. */
export function getAlertTasks(tracked: Task[]): Alert[] {
  const alerts: Alert[] = [];
  tracked.filter((t) => isOverdueAt(t.dueDate, t.progress, Date.now()) && (t.priority || '').toLowerCase().includes('high'))
    .forEach((t) => alerts.push({ type: 'a-ov', icon: '🚨', title: `[HIGH] Overdue: ${t.name}`, desc: `${t.ownerName || '—'} · ${daysLate(t.dueDate)} days late`, task: t }));
  tracked.filter((t) => isToday(t.dueDate) && t.progress === 0)
    .forEach((t) => alerts.push({ type: 'a-dt', icon: '⚡', title: `Not Started — Due Today: ${t.name}`, desc: `${t.ownerName || '—'} · hasn't begun`, task: t }));
  tracked.filter((t) => t.status === 'blocked')
    .forEach((t) => alerts.push({ type: 'a-block', icon: '🔒', title: `Blocked: ${t.name}`, desc: `${t.ownerName || '—'} · needs unblocking`, task: t }));
  tracked.filter((t) => t.name.startsWith('[Requested]'))
    .forEach((t) => alerts.push({ type: 'a-req', icon: '📝', title: `Task Request: ${t.name.replace('[Requested]', '').trim()}`, desc: `Requested by ${t.ownerName || '—'} · ${fmtDate(t.dueDate)}`, task: t }));
  return alerts;
}

/** Plain text (JSX escapes on render — do not pre-escape here). */
export function boardMemberNote(m: { canLogTime?: boolean; noLogReason?: string }): string {
  if (m.canLogTime === false)
    return `Can't be assessed here — ${m.noLogReason || 'not a Zoho Projects user'}.`;
  return '';  // a genuinely idle person just gets empty cells
}
