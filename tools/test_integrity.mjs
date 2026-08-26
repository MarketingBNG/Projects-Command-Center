// The v30 INTEGRITY ENGINE — the pure snapshot-diff detection and four-pillar scoring.
//
// These are the functions that decide whether a date shuffle, a padded estimate, a silent
// overdue or a zero-log close gets flagged, and how a scorecard reads. Get them wrong and
// the accountability layer either cries wolf or lets concealment through, and either
// failure ends the feature: a number people do not trust is worse than no number.
//
// Ported from the module's 35 Vitest cases via the worker's own suite. Field names are this
// repo's camelCase (see lib/integrity.ts) rather than the D1 column names.
import {
  hhmmToMinutes, minutesToHhmm, resolveStandardTime, efficiency, estimateAccuracy,
  onTimePct, firstPassYield, effectiveness, timesheetCoverage, planAdherence,
  integrityScore, overrunState, capacityState, buildScorecard, diffTask, isOnTodayBoard,
  toIstDate, retroHours, fanOutEventsToOwners, deriveActivitySignal, isLivePenalty,
  assembleScorecardInput, workingDaysBetween, freshBaseline, canExplainEvent,
  reasonAffectsScore, snapshotRowFromMapped, INTEGRITY_MAX_PENALTY_PER_CATEGORY,
} from '../lib/integrity.ts';

let pass = 0, fail = 0;
const fails = [];
const ok = (c, m) => { if (c) pass++; else { fail++; fails.push(m); } };
const eq = (a, b, m) => ok(Object.is(a, b), `${m} — expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
const near = (a, b, tol, m) => ok(Math.abs(a - b) <= tol, `${m} — expected ~${b}, got ${a}`);

// ===== time parsing =====
eq(hhmmToMinutes('02:30'), 150, 'parses Zoho HH:MM 02:30');
eq(hhmmToMinutes('00:00'), 0, 'parses 00:00');
eq(hhmmToMinutes('76680:00'), 4600800, 'parses the copy_task_duration artefact rather than choking');
eq(hhmmToMinutes('3:75'), null, 'null on garbage minutes');
eq(hhmmToMinutes(null), null, 'null on null');
eq(hhmmToMinutes(''), null, 'null on empty — never 0, which would read as known-zero');
eq(minutesToHhmm(225), '3:45', 'round-trips 225 -> 3:45');
eq(minutesToHhmm(null), null, 'null minutes render as null, not 0:00');

// ===== standard time resolution =====
const stCards = [
  { id: '1', matchPattern: 'gstr', department: null, stMinutes: 60, effectiveFrom: '2026-01-01', effectiveTo: null },
  { id: '2', matchPattern: 'gstr-3b filing', department: null, stMinutes: 45, effectiveFrom: '2026-01-01', effectiveTo: null },
  { id: '3', matchPattern: 'gstr-3b filing', department: 'Compliance', stMinutes: 35, effectiveFrom: '2026-01-01', effectiveTo: null },
];
eq(resolveStandardTime('GSTR-3B Filing', 'Compliance', stCards, '2026-08-21').stMinutes, 35, 'dept-specific beats firm-wide');
eq(resolveStandardTime('GSTR-3B Filing', 'CFO', stCards, '2026-08-21').stMinutes, 45, 'longest pattern wins');
eq(resolveStandardTime('Bespoke 754 election memo', 'CFO', stCards, '2026-08-21'), null, 'returns null rather than inventing a standard');
eq(resolveStandardTime('GSTR-3B Filing', null, stCards, '2025-01-01'), null, 'a card not yet effective does not apply');

// ===== pillars =====
const closed = [
  { taskId: 't1', stMinutes: 60, etMinutes: 60, actualMinutes: 50, completedOn: '2026-08-20T10:00:00Z', baselineEndDate: '2026-08-20' },
  { taskId: 't2', stMinutes: 45, etMinutes: 45, actualMinutes: 90, completedOn: '2026-08-22T10:00:00Z', baselineEndDate: '2026-08-21' },
];
eq(efficiency(closed), 75, 'efficiency is ST/AT (105/140)');
eq(estimateAccuracy([{ taskId: 'x', stMinutes: 60, etMinutes: 240, actualMinutes: 60 }]), 25, 'estimate accuracy punishes padding');
eq(onTimePct(closed), 50, 'on-time uses the baseline, not the shifted, due date');
// The IST boundary: closing at 20:00Z on the baseline day is 01:30 IST the NEXT day, so it
// is LATE. A scorecard that errs toward "on-time" is still a lying scorecard.
eq(onTimePct([{ taskId: 'e1', completedOn: '2026-08-21T20:00:00Z', baselineEndDate: '2026-08-21' }]), 0, 'an evening UTC close past IST midnight counts as late');
eq(onTimePct([{ taskId: 'e2', completedOn: '2026-08-21T10:00:00Z', baselineEndDate: '2026-08-21' }]), 100, 'a daytime close on the baseline day is on-time');
eq(firstPassYield(closed, ['t2']), 50, 'first-pass yield');
eq(effectiveness(50, 50), 25, 'effectiveness compounds on-time and quality');
eq(planAdherence(['a', 'b'], ['a']), 50, 'plan adherence is planned tasks actually worked');

console.log('=== nulls are never zero ===');
eq(efficiency([]), null, 'efficiency is null, not zero, when uncomputable');
eq(estimateAccuracy([]), null, 'estimate accuracy is null when nobody estimated');
eq(onTimePct([]), null, 'on-time is null with no baselines');
eq(firstPassYield([], []), null, 'first-pass yield is null with nothing closed');
eq(effectiveness(null, 50), null, 'effectiveness is null if either half is null');
eq(timesheetCoverage(0, 0, 480), null, 'coverage is null when capacity is 0');
eq(planAdherence([], ['a']), null, 'plan adherence is null when nothing was planned');

// ===== the integrity asymmetry — the whole mechanism =====
console.log('=== the asymmetry ===');
eq(integrityScore([{ eventType: 'date_shift', reasonGivenAt: '2026-08-21T04:00:00Z', shiftCountForTask: 1 }]).score, 99, 'an explained deferral costs 1');
eq(integrityScore([{ eventType: 'date_shift', reasonGivenAt: null, shiftCountForTask: 1 }]).score, 92, 'a hidden deferral costs 8');
ok(integrityScore([{ eventType: 'silent_overdue' }]).score
   < integrityScore([{ eventType: 'date_shift', reasonGivenAt: 'x', shiftCountForTask: 1 }]).score,
   'silence costs MORE than an explained deferral — if it did not, people would hide instead of defer');
eq(integrityScore([{ eventType: 'date_shift', reasonGivenAt: 'x', shiftCountForTask: 3 }]).score, 88, 'a third shift on one task escalates even when explained');

// ===== IST conversion =====
eq(toIstDate('2026-08-20T19:55:00.000Z'), '2026-08-21', 'a UTC evening maps to the next IST day');
eq(toIstDate('2026-08-21T03:30:00.000Z'), '2026-08-21', 'a standard 09:00 IST start');
eq(toIstDate(null), null, 'null in, null out');
eq(toIstDate('not a date'), null, 'unparseable in, null out');

// ===== date shift detection =====
console.log('=== detection ===');
const base = {
  taskId: 'T1', taskName: 'GSTR-3B Filing', projectName: 'Acme',
  ownerZpuids: '["283967000003185514"]', statusIsClosed: false,
  startDate: '2026-08-21T03:30:00.000Z', endDate: '2026-08-21T12:30:00.000Z',
  zohoLastModified: '2026-08-21T05:00:00.000Z', zohoLoggedMin: 30,
};
{
  const curr = { ...base, endDate: '2026-08-25T12:30:00.000Z' };
  const ev = diffTask(base, curr, { todayIst: '2026-08-21', priorShiftCount: 0 });
  const shift = ev.find((e) => e.eventType === 'date_shift');
  eq(shift.magnitude, 4, 'raises date_shift on a push-out, magnitude 4');
  eq(shift.severity, 'warn', 'a push-out is a warn');
}
{
  const curr = { ...base, endDate: '2026-08-25T12:30:00.000Z' };
  const ev = diffTask(base, curr, { todayIst: '2026-08-21', priorShiftCount: 2 });
  eq(ev.find((e) => e.eventType === 'date_shift').severity, 'breach', 'the third shift escalates to breach');
}
{
  const curr = { ...base, endDate: '2026-08-19T12:30:00.000Z' };
  eq(diffTask(base, curr, { todayIst: '2026-08-21', priorShiftCount: 0 })
    .find((e) => e.eventType === 'date_shift').severity, 'info',
  'pulling a date IN is good news, not a violation');
}
{
  const curr = { ...base, endDate: null };
  ok(diffTask(base, curr, { todayIst: '2026-08-21' })
    .some((e) => e.eventType === 'unscheduled' && e.severity === 'breach'),
  'removing a due date is a breach — it hides the work rather than replanning it');
}
{
  const curr = { ...base, statusIsClosed: true, statusName: 'Completed', zohoLoggedMin: 0, ccLoggedMin: 0 };
  ok(diffTask(base, curr, { todayIst: '2026-08-21' }).some((e) => e.eventType === 'zero_log_close'),
    'flags a close with no time recorded anywhere');
  // UNKNOWN must never become an accusation.
  const unknownTimer = { ...base, statusIsClosed: true, statusName: 'Completed', zohoLoggedMin: 0, ccLoggedMin: null };
  ok(!diffTask(base, unknownTimer, { todayIst: '2026-08-21' }).some((e) => e.eventType === 'zero_log_close'),
    'an UNKNOWN timer total does not accuse — a failed read must not become a permanent mark');
}
{
  const past = { ...base, endDate: '2026-08-18T12:30:00.000Z' };
  ok(diffTask(past, { ...past }, { todayIst: '2026-08-21' }).some((e) => e.eventType === 'silent_overdue'),
    'flags silent overdue when genuinely untouched');
  const touched = { ...past, zohoLastModified: '2026-08-21T06:00:00.000Z' };
  ok(!diffTask(past, touched, { todayIst: '2026-08-21' }).some((e) => e.eventType === 'silent_overdue'),
    'no silent overdue when last-modified changed (the weak fallback)');
  // Zoho does not bump modified_time for a comment or a timelog, so the explicit signal
  // has to win — otherwise this fires breaches at people who were working the whole time.
  const reallyTouched = { ...past, hadActivitySincePrev: true };
  ok(!diffTask(past, reallyTouched, { todayIst: '2026-08-21' }).some((e) => e.eventType === 'silent_overdue'),
    'an explicit activity signal suppresses the breach even with last-modified unchanged');
  const reallySilent = { ...past, hadActivitySincePrev: false };
  ok(diffTask(past, reallySilent, { todayIst: '2026-08-21' }).some((e) => e.eventType === 'silent_overdue'),
    'an explicit no-activity signal still flags it');
}

// ===== the today board — the defect this replaced =====
console.log('=== today board ===');
{
  const me = '283967000003185514';
  const t = (o) => ({ projectIsActive: true, ownerZpuids: `["${me}"]`, statusIsClosed: false, ...o });
  ok(isOnTodayBoard(t({ startDate: null, endDate: null }), me, '2026-08-21'), 'shows an unscheduled task instead of dropping it');
  ok(isOnTodayBoard(t({ startDate: '2026-08-01T03:30:00Z', endDate: '2026-08-31T12:30:00Z' }), me, '2026-08-21'), 'shows a multi-day task mid-range');
  ok(isOnTodayBoard(t({ startDate: '2026-08-18T03:30:00Z', endDate: '2026-08-20T12:30:00Z' }), me, '2026-08-21'), 'still shows an overdue task');
  ok(!isOnTodayBoard(t({ startDate: null, endDate: null }), '999', '2026-08-21'), "excludes another person's task");
  ok(!isOnTodayBoard(t({ projectIsActive: false, endDate: '2026-08-21T12:30:00Z' }), me, '2026-08-21'), 'excludes tasks on inactive projects');
  // The regression that started all of this: an open task must NEVER fall off the board
  // just because its due date passed. That is what made completed work look undone.
  ok(isOnTodayBoard(t({ startDate: '2026-07-01T03:30:00Z', endDate: '2026-07-15T12:30:00Z' }), me, '2026-08-21'), 'keeps a task overdue by weeks');
  ok(!isOnTodayBoard(t({ statusIsClosed: true, completedOn: '2026-08-19T10:00:00Z', endDate: '2026-08-19T12:30:00Z' }), me, '2026-08-21'), 'drops it once genuinely closed on an earlier day');
  ok(isOnTodayBoard(t({ statusIsClosed: true, completedOn: '2026-08-21T06:00:00Z', endDate: '2026-08-21T12:30:00Z' }), me, '2026-08-21'), "shows today's wins");
}

// ===== live nudges =====
eq(overrunState(40, 60).level, 'ok', 'overrun 66.7% -> ok');
eq(overrunState(50, 60).level, 'near', 'overrun 83.3% -> near');
eq(overrunState(65, 60).level, 'over', 'overrun 108% -> over');
eq(overrunState(95, 60).level, 'breach', 'overrun 158% -> breach');
eq(overrunState(30, null).level, 'none', 'no estimate -> no nudge, rather than a nudge against 0');
eq(capacityState(435, 480).level, 'ok', 'capacity 435/480 -> ok');
eq(capacityState(540, 480).level, 'over', 'capacity 540/480 -> over');
eq(capacityState(200, 480).level, 'under', 'capacity 200/480 -> under');
eq(capacityState(100, 0).level, 'unknown', 'no capacity -> unknown, never a divide by zero');

// ===== retro logging =====
near(retroHours('2026-08-20', '2026-08-22T13:00:00.000Z'), 48, 0.2, 'lateness is measured from the end of the work day');
eq(retroHours('2026-08-21', '2026-08-21T11:00:00.000Z'), 0, 'zero for a same-day entry');

// ===== attribution =====
console.log('=== attribution and activity ===');
{
  const ev = [{ eventType: 'silent_overdue', taskId: 'T9', severity: 'breach' }];
  const two = fanOutEventsToOwners(ev, [{ z: '1', e: 'A@x.com' }, { z: '2', e: 'B@x.com' }]);
  eq(two.length, 2, 'one event across two owners -> two rows');
  ok(two.every((r) => r.shared === true), 'multi-owner rows are flagged shared, so a manager sees it was not a solo miss');
  eq(two[0].ownerZpuid, '1', 'owner zpuid is set');
  eq(two[1].ownerEmail, 'b@x.com', 'owner email is lower-cased');
  const one = fanOutEventsToOwners(ev, [{ z: '1', e: 'A@x.com' }]);
  eq(one.length, 1, 'a solo owner -> one row');
  ok(one[0].shared === false, 'the solo row is not flagged shared');
  eq(fanOutEventsToOwners(ev, []).length, 0, 'no owners -> no rows, rather than an unattributed mark');
  eq(fanOutEventsToOwners(ev, [{ e: 'noid@x.com' }]).length, 0, 'an owner with no zpuid is dropped');
}
{
  const p = { zohoLastModified: 'm1', loggedTotalHhmm: '00:30', completionPct: 10, statusName: 'Open' };
  eq(deriveActivitySignal(null, p), null, 'first sight is unknown (null), not false');
  ok(deriveActivitySignal(p, { ...p }) === false, 'nothing changed -> false');
  ok(deriveActivitySignal(p, { ...p, zohoLastModified: 'm2' }) === true, 'a modified_time change -> true');
  ok(deriveActivitySignal(p, { ...p, loggedTotalHhmm: '01:00' }) === true, 'logged hours changed -> true, which last-modified alone would have missed');
  ok(deriveActivitySignal(p, { ...p, completionPct: 40 }) === true, 'a completion change -> true');
  ok(deriveActivitySignal(p, { ...p, statusName: 'In Progress' }) === true, 'a status change -> true');
}

// ===== live penalty vs history =====
console.log('=== live penalty vs history ===');
const W = { s: '2026-08-15T00:00:00.000Z', e: '2026-08-22T00:00:00.000Z' };
{
  const removed = { eventType: 'silent_overdue', openedAt: '2026-08-16T00:00:00.000Z', resolvedAt: '2026-08-20T00:00:00.000Z' };
  ok(!isLivePenalty(removed, W.s, W.e), 'a mark on a vanished task is history-only and stops deducting');
  const openOld = { eventType: 'silent_overdue', openedAt: '2026-07-01T00:00:00.000Z', resolvedAt: null };
  ok(isLivePenalty(openOld, W.s, W.e), 'a still-open silent overdue counts, whenever it opened');
  const fixed = { eventType: 'unscheduled', openedAt: '2026-08-16T00:00:00.000Z', resolvedAt: '2026-08-18T00:00:00.000Z' };
  ok(!isLivePenalty(fixed, W.s, W.e), 'a state mark resolved by real work stops counting');
  ok(isLivePenalty({ eventType: 'date_shift', openedAt: '2026-08-16T00:00:00.000Z' }, W.s, W.e), 'a date shift inside the window counts');
  ok(!isLivePenalty({ eventType: 'date_shift', openedAt: '2026-08-01T00:00:00.000Z' }, W.s, W.e), 'a date shift before the window does not');
}

// ===== scorecard assembly =====
console.log('=== assembly ===');
const OPTS = { windowStartIso: W.s, windowEndIso: W.e, workingDays: 5, dailyCapacityMin: 480, onDate: '2026-08-21' };
{
  const snaps = [
    { taskId: 'T1', taskName: 'GSTR-3B Filing', department: 'Compliance', completedOn: '2026-08-20T10:00:00Z', baselineEndDate: '2026-08-20', baselineSource: 'plan_time' },
    { taskId: 'T2', taskName: 'Bespoke memo', department: 'CFO', completedOn: '2026-08-21T10:00:00Z', baselineEndDate: '2026-08-19', baselineSource: 'observed_at_golive' },
  ];
  const mins = new Map([['T1', 50], ['T2', 90]]);
  const plan = [{ taskId: 'T1', etMinutes: 60 }];
  const events = [
    { eventType: 'date_shift', openedAt: '2026-08-16T00:00:00.000Z', taskId: 'T2' },
    { eventType: 'silent_overdue', openedAt: '2026-08-10T00:00:00.000Z', resolvedAt: '2026-08-19T00:00:00.000Z', taskId: 'T9' },
  ];

  const a = assembleScorecardInput(snaps, mins, plan, events, [], OPTS);
  eq(a.input.closedTasks.length, 2, 'both closed tasks included');
  eq(a.input.closedTasks[0].stMinutes, null, 'no standard card -> stMinutes null, not invented');
  eq(a.input.closedTasks[0].etMinutes, 60, 'the estimate is joined from the day plan');
  eq(a.input.closedTasks[1].etMinutes, null, 'no estimate -> null, not zero');
  eq(a.input.closedTasks[0].actualMinutes, 50, 'actual minutes joined from the time blocks');
  eq(a.input.minutesLogged, 140, 'total logged minutes summed');
  eq(a.input.integrityEvents.length, 1, 'only the live penalty counts');
  eq(a.meta.history_only_events, 1, 'the excluded mark is reported as history, not dropped silently');
  eq(a.meta.baseline_plan_time, 1, 'baseline honesty: one plan-time');
  eq(a.meta.baseline_observed_at_golive, 1, 'baseline honesty: one forward-built');
  eq(a.meta.standard_times_configured, 0, 'reports that no standards exist yet');

  const cards = [{ id: '1', matchPattern: 'gstr', department: null, stMinutes: 60, effectiveFrom: '2026-01-01', effectiveTo: null }];
  const b = assembleScorecardInput(snaps, mins, plan, events, cards, OPTS);
  eq(b.input.closedTasks[0].stMinutes, 60, 'a standard resolves when a card matches');
  eq(b.meta.with_standard_time, 1, 'counts the tasks that have a standard');

  const sc = buildScorecard(a.input);
  eq(sc.efficiencyPct, null, 'efficiency stays null with no standards — it renders as "—", never 0');
  eq(sc.onTimePct, 50, 'on-time computed from baselines');
  eq(sc.integrityScore, 92, 'one unexplained date shift deducts 8');
}

// ===== co-owned tasks must not inflate efficiency =====
{
  // Standard 60 min, two owners splitting it 30/30. Crediting each with the FULL standard
  // would score them both 200%, and pro-rating would invent a split nothing measures.
  const shared = [{ taskId: 'S1', taskName: 'GSTR-3B Filing', department: null, ownerEmails: '["a@x.com","b@x.com"]', completedOn: '2026-08-20T10:00:00Z', baselineEndDate: '2026-08-20', baselineSource: 'plan_time' }];
  const solo = [{ taskId: 'S2', taskName: 'GSTR-3B Filing', department: null, ownerEmails: '["a@x.com"]', completedOn: '2026-08-20T10:00:00Z', baselineEndDate: '2026-08-20', baselineSource: 'plan_time' }];
  const cards = [{ id: '1', matchPattern: 'gstr', department: null, stMinutes: 60, effectiveFrom: '2026-01-01', effectiveTo: null }];

  const sh = assembleScorecardInput(shared, new Map([['S1', 30]]), [], [], cards, OPTS);
  eq(sh.input.closedTasks[0].shared, true, 'a co-owned task is marked shared');
  eq(sh.input.closedTasks[0].stMinutes, null, 'a co-owned task contributes NO standard time');
  eq(buildScorecard(sh.input).efficiencyPct, null, 'efficiency excludes co-owned work rather than reporting 200%');
  eq(sh.meta.closed_shared, 1, 'the meta reports how many closed tasks were shared');
  eq(sh.meta.efficiency_basis, 'solo_tasks_only_co_owned_excluded', 'the basis is stated out loud');

  const so = assembleScorecardInput(solo, new Map([['S2', 30]]), [], [], cards, OPTS);
  eq(so.input.closedTasks[0].stMinutes, 60, 'a solo task still resolves its standard');
  eq(buildScorecard(so.input).efficiencyPct, 200, 'a genuinely fast solo task still scores above 100');
}

// ===== carried-forward vs this week =====
{
  const events = [
    { eventType: 'silent_overdue', openedAt: '2026-07-01T00:00:00.000Z', resolvedAt: null },
    { eventType: 'date_shift', openedAt: '2026-08-16T00:00:00.000Z' },
  ];
  const a = assembleScorecardInput([], new Map(), [], events, [], OPTS);
  // Without this split, someone who has fixed their behaviour still reads as bad.
  eq(a.meta.penalty_carried_from_earlier, 1, 'an old still-open flag is reported as CARRIED, not as this week');
  eq(a.meta.penalty_in_window, 1, "this window's own event is counted separately");
}

// ===== the working-day denominator =====
eq(workingDaysBetween(Date.parse('2026-08-17T00:00:00+05:30'), Date.parse('2026-08-24T00:00:00+05:30')), 5, 'a full Mon-Sun week is 5 working days');
eq(workingDaysBetween(Date.parse('2026-08-22T00:00:00+05:30'), Date.parse('2026-08-24T00:00:00+05:30')), 0, 'a Sat-Sun window is 0');
eq(workingDaysBetween(Date.parse('2026-08-17T00:00:00+05:30'), Date.parse('2026-08-17T00:00:00+05:30')), 0, 'an empty window is 0');
eq(timesheetCoverage(100, 0, 480), null, 'zero working days -> coverage null, never a divide-by-zero score');

// ===== a reason must actually reach the score =====
console.log('=== reasons reach the score ===');
{
  const shiftRow = (extra) => ([{ eventType: 'date_shift', openedAt: '2026-08-16T00:00:00.000Z', taskId: 'T1', shiftCountForTask: 1, ...extra }]);
  const silent = assembleScorecardInput([], new Map(), [], shiftRow({ reasonGivenAt: null }), [], OPTS);
  const explained = assembleScorecardInput([], new Map(), [], shiftRow({ reasonGivenAt: '2026-08-16T02:00:00.000Z' }), [], OPTS);
  eq(buildScorecard(silent.input).integrityScore, 92, 'an UNEXPLAINED date change costs 8');
  eq(buildScorecard(explained.input).integrityScore, 99, 'an EXPLAINED one costs 1 — the reason reaches the score end to end');
  eq(buildScorecard(explained.input).integrityBreakdown.date_shift_with_reason, 1, 'booked as an explained deferral');
  eq(buildScorecard(silent.input).integrityBreakdown.date_shift_no_reason, 1, 'the silent one is booked as hidden');

  const ovr = (r) => assembleScorecardInput([], new Map(), [], [{ eventType: 'overrun', openedAt: '2026-08-16T00:00:00.000Z', taskId: 'T2', ...r }], [], OPTS);
  eq(buildScorecard(ovr({ reasonGivenAt: null }).input).integrityScore, 95, 'an unflagged overrun costs 5');
  eq(buildScorecard(ovr({ reasonGivenAt: 'x' }).input).integrityScore, 100, 'a flagged overrun costs nothing');

  // A reason on a type with no reason-aware weight must not pretend to have helped.
  const zlc = assembleScorecardInput([], new Map(), [], [{ eventType: 'zero_log_close', openedAt: '2026-08-16T00:00:00.000Z', taskId: 'T3', reasonGivenAt: 'x' }], [], OPTS);
  eq(buildScorecard(zlc.input).integrityScore, 94, 'a reason does NOT change a zero-log close — no false credit');
  ok(reasonAffectsScore('date_shift') && reasonAffectsScore('overrun'), 'only date shifts and overruns are reason-aware');
  ok(!reasonAffectsScore('zero_log_close') && !reasonAffectsScore('silent_overdue'), 'and nothing else claims to be');
}

// ===== backlog is not behaviour =====
console.log('=== backlog is not behaviour ===');
{
  // 91% of this portal's open tasks carry no due date, two people holding ~1,900 each. At
  // -4 apiece that is a hard 0 on day one for a data-hygiene backlog they did not create.
  const GO = '2026-08-22';
  const undated = (ct) => ({
    taskId: 'T1', taskName: 'Old backlog task', projectName: 'Acme',
    ownerZpuids: '["101"]', statusIsClosed: false, startDate: null, endDate: null,
    createdTime: ct, zohoLastModified: 'm1',
  });
  const old = diffTask(null, undated('2026-05-01T04:00:00Z'), { todayIst: '2026-08-22', goLive: GO });
  const oldEv = old.find((e) => e.eventType === 'unscheduled');
  ok(!!oldEv, 'an old undated task is still SURFACED — managers need the cleanup list');
  eq(oldEv.backlog, true, 'it is flagged as backlog');
  eq(oldEv.severity, 'info', 'severity is info, not warn');
  eq(integrityScore([oldEv]).score, 100, 'and it costs NOTHING');

  const fresh = diffTask(null, undated('2026-08-22T04:00:00Z'), { todayIst: '2026-08-22', goLive: GO });
  const freshEv = fresh.find((e) => e.eventType === 'unscheduled');
  eq(freshEv.backlog, false, "a task created after go-live is not backlog — that IS this week's behaviour");
  eq(freshEv.severity, 'warn', 'and it is a warn');
  eq(integrityScore([freshEv]).score, 96, 'and it does cost 4');

  const unknown = diffTask(null, undated(null), { todayIst: '2026-08-22', goLive: GO });
  eq(integrityScore([unknown.find((e) => e.eventType === 'unscheduled')]).score, 100,
    'an unknown creation date is treated as backlog — never accuse on missing data');
}

// ===== one category must not swamp the score =====
console.log('=== the per-category cap ===');
{
  const many = (n) => Array.from({ length: n }, () => ({ eventType: 'unscheduled', backlog: false }));
  eq(integrityScore(many(1)).score, 96, 'one new undated task: -4');
  eq(integrityScore(many(6)).score, 76, 'six: -24, at the cap');
  const heavy = integrityScore(many(500));
  eq(heavy.score, 76, '500 undated tasks still only -24, so the score keeps discriminating');
  eq(heavy.breakdown.unscheduled, 500, 'the true count is still reported honestly');
  eq(heavy.capped.unscheduled.uncapped, 2000, 'and the uncapped total is disclosed, not hidden');
  eq(INTEGRITY_MAX_PENALTY_PER_CATEGORY, 24, 'the cap is a named constant');
  const mixed = integrityScore([...many(500), { eventType: 'silent_overdue' }, { eventType: 'zero_log_close' }]);
  eq(mixed.score, 60, 'separate problems still add up (24 + 10 + 6) — the cap is per category');
}

// ===== baselines are labelled honestly =====
console.log('=== baseline honesty ===');
{
  const GO = '2026-08-22';
  eq(freshBaseline({ endDate: null, createdTime: '2026-08-25T00:00:00Z' }, GO).be, null, 'no due date -> no baseline yet');
  eq(freshBaseline({ endDate: null, createdTime: '2026-08-25T00:00:00Z' }, GO).bs, null,
    'and NO source — claiming a source without a baseline would claim knowledge we lack');
  const planned = freshBaseline({ endDate: '2026-09-01T12:30:00Z', createdTime: '2026-08-25T00:00:00Z' }, GO);
  eq(planned.bs, 'plan_time', 'a task created after go-live has a genuine plan-time baseline');
  eq(planned.be, '2026-09-01', 'the baseline is the IST due date');
  const legacy = freshBaseline({ endDate: '2026-09-01T12:30:00Z', createdTime: '2026-05-01T00:00:00Z' }, GO);
  eq(legacy.bs, 'observed_at_golive', 'an older task is labelled forward-built — it may already have slipped');
  const noCreated = freshBaseline({ endDate: '2026-09-01T12:30:00Z', createdTime: null }, GO);
  eq(noCreated.bs, 'observed_at_golive', 'an unknown creation date never claims plan-time knowledge');
}

// ===== a reason is self-only =====
console.log('=== reasons are self-only ===');
{
  const row = { ownerEmail: 'purvi@usaindiacfo.com' };
  ok(canExplainEvent('purvi@usaindiacfo.com', row), 'you can explain your own mark');
  ok(canExplainEvent('PURVI@usaindiacfo.com', row), 'email comparison is case-insensitive');
  ok(!canExplainEvent('akshay@usaindiacfo.com', row),
    'a partner CANNOT explain on your behalf — that would put words in your mouth on your own record');
  ok(!canExplainEvent('', row), 'no caller, no explanation');
  ok(!canExplainEvent('purvi@usaindiacfo.com', null), 'no event, no explanation');
}

// ===== the swept record maps into a snapshot =====
{
  const row = snapshotRowFromMapped({
    id: 123, name: 'Task', pname: 'Proj', st: 'Open', closed: false,
    due: '2026-08-30T12:30:00Z', sd: '2026-08-01T03:30:00Z', co: '', ct: '2026-08-01T03:00:00Z',
    lm: 'm1', lh: { t: '01:30' }, pc: 20, dept: 'Compliance',
    owners: [{ z: '1', e: 'A@x.com', n: 'A' }],
  });
  eq(row.taskId, '123', 'the task id is stringified — an 18-digit Zoho id must not become a float');
  eq(row.zohoLoggedMin, 90, 'the logged total is parsed into minutes');
  eq(row.completedOn, null, 'an absent completion date is null, not an empty string');
  eq(JSON.parse(row.ownerEmails)[0], 'a@x.com', 'owner emails are lower-cased');
  eq(row.department, 'Compliance', 'the department carries through for dept-specific standards');
}

if (fail) {
  console.log(`\nRESULT: ${pass} passed, ${fail} FAILED`);
  for (const f of fails) console.log('  ✗ ' + f);
  process.exit(1);
}
console.log(`\n────────────────────────\nRESULT: ${pass} passed, 0 failed`);
