// Task-level predicates, activity heuristics and the swimlane board's column logic.
// Ported from public/index.html sections 13-15B. All pure; the ones that depend on
// "now" take it as a parameter so they can be pinned to fixed dates in tests.

import { daysLate, dueDayNum, fmtDate, isOverdue, isOverdueAt, isThisWeek, isToday, isTomorrow, istDayNumFromMs } from './format.ts';
import { taskOwnerMembers, visibleBoardMembers } from './roles.ts';
import type { CurrentUser, Member, Task } from './types.ts';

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

/**
 * Which COLUMNS a filter can ever put something in.
 *
 * 'focus' admits overdue / today / tomorrow / week / urgent and nothing else (see
 * boardWorkingSet below), so on the default view Upcoming and No Date are not "empty
 * today" — they are unable to hold anything, and they were drawing two of seven column
 * lanes to say so. That matters more than it sounds: the ~1,976 undated tasks are the
 * bulk of this portal, and a permanently blank No Date column reads as "there are none"
 * rather than "switch filters to see them".
 *
 * Derived from the same list the working set is built on, so a change to what focus
 * admits moves both together rather than leaving a column that can never fill.
 */
export const FOCUS_COLUMNS = ['overdue', 'today', 'tomorrow', 'week', 'urgent'];

export function boardColumnsFor(filter: string): typeof BOARD_COLS[number][] {
  if (filter !== 'focus') return [...BOARD_COLS];
  return BOARD_COLS.filter((c) => FOCUS_COLUMNS.includes(c.k));
}

/** Which open tasks the current filter admits onto the board. */
export function boardWorkingSet(tracked: Task[], filter: string, now: number = Date.now()): Task[] {
  const open = tracked.filter(isOpenTask);
  if (filter === 'active')  return activeNowTasks(open, now);
  if (filter === 'quiet')   return stalledTasks(open, 14, now);
  if (filter === 'overdue') return open.filter((t) => isOverdueAt(t.dueDate, t.progress, now));
  if (filter === 'all')     return open;
  // 'focus' (default): the actionable now — dated within the week, or flagged high.
  // FOCUS_COLUMNS is the same list boardColumnsFor() hides the other columns by.
  return open.filter((t) => FOCUS_COLUMNS.includes(boardColumnFor(t, now)));
}

/** Why a task is on the Active Now list. Never mix evidence silently: every row
 *  carries a chip saying why it is here. Port of evidenceChips (index.html:2021). */
export function evidenceChips(t: Task, now: number = Date.now()): [string, string][] {
  const out: [string, string][] = [];
  if (String(t.zohoStatus || '').toLowerCase().includes('progress')) out.push(['In Progress', 'var(--gl-link)']);
  if (isTouchedWithin(t, 1, now)) out.push(['Touched today', 'var(--gl-green)']);
  else if (isTouchedWithin(t, 7, now)) out.push([`Touched ${daysSinceTouch(t, now)}d ago`, 'var(--gl-sub)']);
  if (hasLoggedTime(t)) out.push([`${logHoursText(t.logHours)} logged`, 'var(--gl-purple)']);
  if (String(t.priority || '').toLowerCase() === 'high') out.push(['Urgent', 'var(--gl-red)']);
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

/**
 * The Zoho Projects deep link for one task.
 *
 * Task.zohoUrl has existed on the type since the port and was NEVER populated — nothing
 * in the app assigned it — so DetailPanel's `{zohoUrl && …}` guard was permanently false
 * and its "Open in Zoho" button has never rendered for anybody. The task list's row
 * action needed the same link, and building it a second time inline is how the two would
 * come to disagree about the portal or the fragment. Built here, set once in fromSwept,
 * and read by both.
 *
 * Returns '' when either id is missing rather than a half-formed URL that 404s — the
 * callers treat '' as "no link" and hide the affordance.
 */
export function zohoTaskUrl(portal: string, projectId: string, taskId: string): string {
  if (!portal || !projectId || !taskId) return '';
  return `https://projects.zoho.in/portal/${portal}#taskdetail/${projectId}/${taskId}`;
}

// ── WHO HAS WORK, AND WHY THE REST DO NOT ─────────────────────────────────────
// Today rendered one card per visible member whether or not there was anything in it.
// Measured on the live index, 25 Aug 2026: 14 cards, 11 of them empty, and all 73 tasks
// on the list belonged to a single team. So the view spent most of its area saying
// "nothing" eleven times, and the three cards that mattered were somewhere in the middle
// of it.
//
// The fix is not to hide the empty ones. "No tasks" is THREE different facts here and
// they must not be merged:
//
//   idle          nothing assigned in this view — the only one that means what the
//                 words say
//   onLeave       approved leave (lib/leave.ts). The note on that file says the one
//                 failure it must never make is naming someone who was excused, and a
//                 card reading "no tasks" against a person on leave is that failure in
//                 a different font.
//   unassessable  boardMemberNote() — Karan is not a Zoho Projects user (shared
//                 mailbox), so this dashboard cannot see his work at all. "No tasks"
//                 for him is not an observation, it is a gap in the data.
//
// A single "people with no tasks" list would flatten all three into a sentence that
// reads "these people are not working" — a claim about colleagues, and wrong for two
// of the three groups.
export interface MemberSlot { member: Member; tasks: Task[] }

export interface MemberSplit {
  /** Has at least one task in this view, most pressing first. */
  active: MemberSlot[];
  idle: Member[];
  onLeave: Member[];
  unassessable: { member: Member; why: string }[];
}

/**
 * Split the visible members by what this view can say about them.
 *
 * `tasksFor` is supplied by the caller because each Today variant scopes its set
 * differently (the partner view filters isTodayishPartner, the manager view
 * isTodayish); the ordering and the three-way split are the parts that must not be
 * spelled twice.
 *
 * `leaveEmails` is optional and lowercased. /api/timelogs/leave is partner/controller
 * only — a manager reading it gets a 403 — so for everyone else it arrives empty and
 * those people fall into `idle`. That is why the rail labels that group after the VIEW
 * ("no tasks in this view") rather than after the person: it is a true statement either
 * way, where "nothing assigned" would not be.
 */
export function splitMembers(
  members: Member[],
  tasksFor: (m: Member) => Task[],
  opts: { leaveEmails?: Set<string>; now?: number } = {},
): MemberSplit {
  const now = opts.now ?? Date.now();
  const leave = opts.leaveEmails ?? new Set<string>();
  const out: MemberSplit = { active: [], idle: [], onLeave: [], unassessable: [] };

  for (const m of members) {
    const tasks = tasksFor(m);
    if (tasks.length) { out.active.push({ member: m, tasks }); continue; }
    // Precedence is deliberate: a person who cannot be assessed is that whether or not
    // they are also on leave, because the dashboard has nothing to show either way.
    const why = boardMemberNote(m);
    if (why) { out.unassessable.push({ member: m, why }); continue; }
    if (leave.has((m.email || '').toLowerCase())) { out.onLeave.push(m); continue; }
    out.idle.push(m);
  }

  // Sorted by PRESSURE, not by roster order. The top-left card should always be the one
  // to look at first: most overdue, then latest, then busiest. Roster order put Akshay
  // and Nidhi — who carry almost no client tasks — above every team doing the work.
  const pressure = (s: MemberSlot) => {
    let overdue = 0, worst = 0;
    for (const t of s.tasks) {
      if (isOverdueAt(t.dueDate, t.progress, now)) {
        overdue++;
        worst = Math.max(worst, daysLate(t.dueDate));
      }
    }
    return { overdue, worst, total: s.tasks.length };
  };
  out.active.sort((a, b) => {
    const pa = pressure(a), pb = pressure(b);
    return pb.overdue - pa.overdue
      || pb.worst - pa.worst
      || pb.total - pa.total
      || a.member.name.localeCompare(b.member.name);
  });

  return out;
}

/**
 * The tasks the WEEK VIEW lists: due in the next 7 days, or already in progress
 * whenever it is due.
 *
 * This rule lived as a private `isThisWeekish` inside components/views/Week.tsx while
 * the sidebar badge counted plain isThisWeek(), so the tab said 27 and the view it
 * opened listed 100 — the 73 difference being in-progress work with a due date outside
 * the window, which the view deliberately includes and the badge had no idea about.
 *
 * Moved here, so the count and the view are the same sentence. The date half is now
 * isThisWeek() — the IST calendar-day predicate every other view uses — rather than the
 * local-midnight arithmetic the private copy did: identical for a viewer in India, and
 * for a partner in the US it stops the week starting on the wrong day.
 */
export function weekWorkingSet(tracked: Task[]): Task[] {
  return tracked.filter((t) =>
    isThisWeek(t.dueDate) || (t.progress > 0 && t.progress < 100));
}

/**
 * The DISTINCT tasks the board actually draws, which is not the same as its working set.
 *
 * boardWorkingSet() answers "what does this filter admit"; the grid then draws only the
 * swimlanes this viewer is allowed to see, so a task owned entirely by someone outside
 * their visibility is admitted by the filter and never rendered. The badge counted the
 * former (131) and the grid printed the latter (123) two lines below it.
 *
 * The grid's own header line is derived from this function now, so the two numbers come
 * from one place and a change to visibility moves both together.
 */
export function boardShownTasks(
  tracked: Task[], filter: string, user: CurrentUser, now: number = Date.now(),
): Task[] {
  return boardVisible(boardWorkingSet(tracked, filter, now), user);
}

/**
 * The visibility half on its own, for a list that has already been narrowed further.
 *
 * The board's own header line has to count what is on the screen INCLUDING the search
 * box, so it filters its set and then calls this; the sidebar badge has no search to
 * apply and calls boardShownTasks above. Both end at the same rule about who a viewer
 * can see, which is the part that used to be spelled only inside the component.
 */
export function boardVisible(tasks: Task[], user: CurrentUser): Task[] {
  const visible = new Set(
    Object.values(visibleBoardMembers(user)).flat().map((m) => m.name));
  const seen = new Set<string>();
  return tasks.filter((t) => {
    if (seen.has(t.zohoTaskId)) return false;   // DISTINCT tasks, never per-owner chips
    if (!taskOwnerMembers(t).some((m) => visible.has(m.name))) return false;
    seen.add(t.zohoTaskId);
    return true;
  });
}

// ── THE VIEW COUNTS ───────────────────────────────────────────────────────────
// The number on each sidebar badge, and the number the topbar reports for the view
// someone is looking at.
//
// This map used to be a local `badges` object inside the sidebar (deleted Sep 2026 with
// the glass revamp; its navigation is components/Topbar.tsx now), which meant
// the topbar had no way to say how big the current view was and said "2,274 tasks in
// view" on every screen instead — including the Board, which printed 123 two lines
// below it. Two numbers for one view, one of them wrong everywhere. Lifted here so both
// read the same definition, in the tradition of the normStat note in lib/format.ts.
//
// Keyed by the tab ids from getTabsForRole (lib/roles.ts). Every entry is derived from
// the predicate the VIEW itself uses — never a count of its own invention, or the badge
// and the grid it opens start disagreeing.
export function viewCounts(
  tracked: Task[],
  own: Task[],
  opts: { alertCount: number; boardFilter: string; user: CurrentUser },
): Record<string, number> {
  return {
    // v27.52: My Work counts only what is actually pressing on YOUR plate — overdue or
    // due today — not every task you own, or it reads as a backlog and stops meaning
    // anything. VIEW_COUNT_HINT below is what tells the reader that.
    mywork:   own.filter((t) => isOverdue(t.dueDate, t.progress) || isToday(t.dueDate)).length,
    today:    tracked.filter((t) => isToday(t.dueDate) || (t.progress > 0 && t.progress < 100 && !isOverdue(t.dueDate, t.progress))).length,
    tomorrow: tracked.filter((t) => isTomorrow(t.dueDate)).length,
    // The view's own rule, not a narrower one — see weekWorkingSet above.
    week:     weekWorkingSet(tracked).length,
    overdue:  tracked.filter((t) => isOverdue(t.dueDate, t.progress)).length,
    alerts:   opts.alertCount,
    all:      tracked.length,
    undated:  tracked.filter((t) => !t.dueDate || t.dueDate === '').length,
    // v27.23: these were missing entirely, so the lookup was undefined and both tabs
    // rendered a hardcoded grey 0 while their views listed hundreds of tasks. Derived
    // from the SAME functions the views call — one source, or the two drift apart
    // again the moment either definition changes.
    active:   activeNowTasks(tracked).length,
    stalled:  stalledTasks(tracked, 14).length,
    // v30: the number Insights puts at the top of its own page, from the same predicate
    // the view filters on. Deliberately NOT `tracked.length` — that is `all`, and the
    // Insights page is entirely about OPEN work, so a badge counting closed-inclusive
    // totals would be larger than every figure on the page it opens.
    insights: tracked.filter(isOpenTask).length,
    // Board had the SAME defect the v27.23 note above describes, and it outlived the
    // fix: there was no `board` key, so the lookup was undefined, the falsy branch ran,
    // and the tab wore a hardcoded grey 0 while the Board listed the whole team's open
    // work. Measured against the live index: 0 shown, 2,270 tracked.
    //
    // boardWorkingSet with the CURRENT filter, not a count of its own invention — the
    // badge has to agree with the grid the tab opens, and the grid's own header line is
    // derived from the same call. `focus` is the store's default, so the two match on
    // first paint and keep matching when someone changes the filter. Counted as DISTINCT
    // tasks, which is what boardWorkingSet returns; the grid draws one chip per owner
    // and those are assignments, a different and larger number.
    board:    boardShownTasks(tracked, opts.boardFilter, opts.user).length,
  };
}

/**
 * What each of those numbers actually counts, in words.
 *
 * Not decoration. Every badge in this sidebar is a bare integer against a tab name, and
 * two of them legitimately count something narrower than the tab: My Work shows 3 beside
 * a view that then lists 23 tasks, and Today includes work in progress that is not due
 * today at all. A reader with no way to tell a narrow count from a wrong one has to
 * assume the app is broken.
 */
export const VIEW_COUNT_HINT: Record<string, string> = {
  mywork:   'your tasks that are overdue or due today',
  board:    "tasks drawn on the board for you, counted once each",
  active:   'tasks touched in the last 3 days',
  today:    'due today, plus anything already in progress',
  tomorrow: 'due tomorrow',
  week:     'due in the next 7 days, plus anything already in progress',
  overdue:  'past their due date and not complete',
  insights: 'open tasks summarised on that page',
  stalled:  'open with no activity for 14 days or more',
  alerts:   "tasks needing a partner's attention",
  all:      'every open task the roster owns',
  undated:  'open tasks with no due date in Zoho',
};
