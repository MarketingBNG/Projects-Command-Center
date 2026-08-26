// The swept task record, and THE one function that builds it.
//
// This lived inline in app/api/roster-tasks/route.ts, which was fine while the sweep was
// the only thing producing these records. It is not any more: /api/task/[id] reads a
// single task live so the detail panel is never showing a 40-minute-old copy, and it has
// to produce a record of exactly the same shape.
//
// Two spellings of one mapping is the specific mistake this codebase keeps paying for —
// normStat vs AppShell's private normaliseStatus disagreeing about "In Review", the
// worker's ROSTER vs index.html's ROLES_CONFIG drifting apart. So there is one mapper,
// here, and both callers use it. A field added for the sweep appears in the live read
// automatically.
//
// Every field is documented where it is declared. The short keys are the wire format:
// the payload carries ~6,900 records and the names would otherwise dominate it.

export interface SweptTask {
  id: string; name: string; pid: string; pname: string;
  st: string; closed: boolean; due: string; pr: string;
  oz: string; oe: string; on: string;
  owners: { z: string; e: string; n: string }[];
  oc: number; lm: string | null; lh: unknown; pc: number;
  /**
   * start_date, which was being dropped. Worth having — a task that starts next month
   * is not the same as one that started in May — but do NOT reach for it to rescue the
   * undated majority. Measured on 191 roster rows, 24 Aug 2026: start_date is set on
   * exactly the rows that also carry end_date, and on ZERO rows where end_date is
   * empty. Zoho writes both or neither. The 89% of open roster tasks with no due date
   * (2,004 of 2,257) have no start date either; `ct` below is the only time signal
   * they have.
   */
  sd: string;
  /** Subtask depth and parent. The portal task list DOES include subtasks (probed:
   *  4 of the 200 rows on page 1, depth 1), and dropping `depth` stored them flat —
   *  a subtask rendered as a top-level task with no sign it belonged to anything.
   *  `pt` is parental_info.parent_task_id; '' at depth 0. */
  dp: number; pt: string;
  /**
   * Milestone and tasklist names, '' when Zoho's placeholder "None".
   *
   * Measured on the same 191 rows: tasklist 191/191, milestone 0/191 — this portal does
   * not use milestones at all. `ms` is kept because it costs nothing and an empty column
   * is the honest answer to "which milestone", but do not build a view that assumes it
   * is populated. `tl` is the real grouping the swept set previously had no way to
   * express.
   */
  ms: string; tl: string;
  /** budget_info.hourly_budget_info.actual_hours, "H:MM". Distinct from `lh` — this
   *  rolls up subtask time, log_hours does not. Sparse — non-zero on 9 of 191 rows, so
   *  treat "0:00" as "nothing booked", never as "no data". NOT accompanied by planned_hours:
   *  that field is total_work x 60 (36:00 -> "2160:00", probed), so it is a unit bug
   *  in Zoho's own output and storing it would put confident nonsense on a card. */
  ah: string;
  /**
   * created_time and billing_type, both present on 191/191 rows measured.
   *
   * `ct` matters more than it looks: with no due date and no start date on 89% of open
   * roster tasks, creation time is the ONLY thing that distinguishes a task raised this
   * morning from one that has sat open since May 2025. Any "how long has this been
   * outstanding" question has to be answered from it.
   *
   * `bt` is 'billable' | 'non_billable' | 'none' — Zoho's own spelling, and 'none' is a
   * real value here, not a missing one.
   */
  ct: string; bt: string;
  /**
   * v30 (integrity engine): the two fields that make a mark defensible.
   *
   * `co` is completed_on — present on closed tasks only. On-time is judged by comparing
   * it against the baseline due date, in IST: an evening close at 20:00Z is 01:30 IST the
   * NEXT day, so comparing the raw UTC stamp would quietly count a late close as on-time,
   * and a scorecard that errs toward "on-time" is still a lying scorecard.
   *
   * `dept` is department, and it exists so a standard time can be department-specific —
   * "GST filing" does not mean the same amount of work in two different teams.
   *
   * Both are a SHAPE CHANGE: a snapshot swept before this field existed has them absent,
   * which is why the integrity pass refuses to run against an old accumulator rather than
   * reading the gap as "no completion date" (see SWEEP_SHAPE_STALE).
   */
  co: string; dept: string;
}

/**
 * One Zoho v3 task -> the swept record, or null when no roster member owns it.
 *
 * `rosterEmails` must be lowercased. Matching is on EMAIL ONLY, never on name: this
 * portal has two people called Manish and two called Vidhi, and with writes enabled a
 * name collision stops being a display bug and becomes a wrong write to Zoho.
 *
 * Both v3 shapes are accepted. The portal list returns tasks with `project` attached;
 * the single-task endpoint (/projects/{pid}/tasks/{tid}) does not, so the caller passes
 * the project it asked about via `fallbackProject`. Without that the live read would
 * store an empty project id and the record would lose its own "Open in Zoho" link.
 */
export function toSweptTask(
  t: Record<string, any>,
  rosterEmails: Set<string>,
  fallbackProject?: { id: string; name: string },
): SweptTask | null {
  const owners = (t.owners_and_work?.owners || []) as Record<string, any>[];
  const mineAll = owners.filter((o) => rosterEmails.has(String(o.email || '').toLowerCase()));
  if (!mineAll.length) return null;
  const mine = mineAll[0];  // retained for the legacy single-owner fields
  const st = t.status || {};
  const project = t.project?.id ? t.project : (fallbackProject || {});
  return {
    id: String(t.id), name: t.name || '',
    pid: String(project.id || ''), pname: project.name || '',
    st: st.name || '', closed: !!st.is_closed_type,
    due: t.end_date || '', pr: t.priority || '',
    oz: String(mine.zpuid || ''), oe: String(mine.email || '').toLowerCase(),
    on: mine.full_name || mine.name || '',
    // Every roster owner of this task. The UI renders the task once per person,
    // so a shared task legitimately appears in several swimlanes.
    owners: mineAll.map((o) => ({
      z: String(o.zpuid || ''),
      e: String(o.email || '').toLowerCase(),
      n: o.full_name || o.name || '',
      // v28: this owner's ESTIMATE (owners_and_work.owners[].work_values, "HH:MM"),
      // but ONLY when a human set it. copy_task_duration is a PER-TASK flag: true
      // means work_values is Zoho's auto-derived duration×9h, which is not an
      // estimate of anything and would render as confident nonsense. Gate on the
      // flag rather than trying to spot bad values later.
      w: (t.owners_and_work && t.owners_and_work.copy_task_duration)
        ? '' : (o.work_values || ''),
    })),
    // Total owners including people outside the roster — lets the card show "+2"
    // so a partner can see the work is shared before reassigning it.
    oc: owners.length,
    // last_modified_time_long does NOT exist on v3 (probed 24 Aug 2026: 0 of 200
    // rows carry it), so this is always the ISO last_modified_time. The || is kept
    // because v1 does carry the _long form and this record is read by code that
    // predates the v3 move.
    lm: t.last_modified_time_long || t.last_modified_time || null,
    // v27.28: this read t.log_hours.log_hours — a key that DOES NOT EXIST on v3 —
    // so it stored '' for all 6,613 tasks, and aggregating those empty strings was
    // one step from reporting "your team does not log time in Zoho", a claim about
    // how the firm works derived entirely from an extraction bug.
    //
    // EIGHTH v1/v3 divergence, probed: the two versions disagree on FORMAT as well
    // as keys.
    //   v1: {billable_hours:"0.0",  non_billable_hours:"0.0"}   decimal, no total
    //   v3: {billable_hours:"00:00", non_billable_hours:"00:00", total_hours:"00:00"}  HH:MM
    // Store the raw object and let the renderer decide — no lossy guess here.
    lh: (t.log_hours && typeof t.log_hours === 'object')
      ? { b: t.log_hours.billable_hours ?? '', n: t.log_hours.non_billable_hours ?? '', t: t.log_hours.total_hours ?? '' }
      : (t.log_hours ?? ''),
    pc: t.completion_percentage ?? 0,
    sd: t.start_date || '',
    dp: t.depth ?? 0,
    pt: String(t.parental_info?.parent_task_id || ''),
    // Zoho writes the literal string "None" for a task in no milestone. Storing
    // that would render as a milestone called None on every card.
    ms: t.milestone?.name && t.milestone.name !== 'None' ? t.milestone.name : '',
    tl: t.tasklist?.name && t.tasklist.name !== 'None' ? t.tasklist.name : '',
    ah: t.budget_info?.hourly_budget_info?.actual_hours || '',
    ct: t.created_time || '',
    bt: t.billing_type || '',
    // v30. Zoho omits the date keys entirely when unset rather than sending null, so an
    // absent completed_on is '' here and reads as "not closed" — which is correct.
    co: t.completed_on || '',
    dept: t.department || '',
  };
}
