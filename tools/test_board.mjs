// Guards the swimlane board's placement logic (v27.40).
//
// The board's one job that can be wrong silently is putting a task in the wrong column
// — a task overdue by two months showing under "This Week" would quietly understate
// risk. boardColumnFor is pure and takes `today` as a parameter precisely so this can
// be pinned to fixed dates.
//
// Before the Next.js migration this string-extracted the functions out of
// public/index.html and stubbed their clock-touching dependencies. They are real
// modules now, and every clock-dependent one takes `now` as a parameter, so the
// pinning happens by passing TODAY rather than by rewriting source.
import { BOARD_COLS, boardColumnFor, boardColumnsFor, boardWorkingSet, boardMemberNote } from '../lib/tasks.ts';
// Section F asserts the board's columns and the app's date FILTERS give the same task
// the same verdict. Both now derive from the IST day primitives in format.ts.
import { daysLateAt, isOverdueAt, isThisWeekAt, isTodayAt, isTomorrowAt } from '../lib/format.ts';

const TODAY = Date.parse('2026-08-15T06:00:00Z');   // Sat 15 Aug 2026
let pass = 0, fail = 0;
const t = (d, got, want) => {
  const ok = got === want;
  if (ok) { pass++; console.log(`  PASS  ${d}`); }
  else { fail++; console.log(`  FAIL  ${d} -> got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};
const task = (due, priority='') => ({ dueDate: due, priority, status:'open', progress:0 });

console.log('=== 0. A member who cannot be assessed explains WHY, never looks idle ===');
{
  const karan    = { name:'Karan', email:'marketing@usaindiacfo.com', canLogTime:false, noLogReason:'not a Zoho Projects user (shared mailbox)' };
  // A synthetic non-Karan exempt member proves the note is driven off the canLogTime
  // FLAG, not a hardcoded email — so if anyone is ever marked unverifiable again it
  // explains itself, without a code change.
  const anyExempt = { name:'Someone', email:'someone@usaindiacfo.com', canLogTime:false, noLogReason:'login not yet confirmed' };
  // Tanisha is now a NORMAL member (Akshay confirmed her Zoho login 15 Aug) — no flag.
  const tanisha  = { name:'Tanisha Murkya', email:'tanisha.murkya@usaindiacfo.com' };
  const dimple   = { name:'Dimple Rajola', email:'dimple@usaindiacfo.com' };
  const kn = boardMemberNote(karan), an = boardMemberNote(anyExempt), tn = boardMemberNote(tanisha), dn = boardMemberNote(dimple);
  t('Karan row carries a note',              /Can't be assessed/.test(kn) && /shared mailbox/.test(kn), true);
  t('note driven off the flag, not the email', /Can't be assessed/.test(an) && an !== '' && an !== kn, true);
  t('Tanisha (now normal) gets NO note',     tn === '', true);
  t('a normal member gets NO note (empty cells = genuinely idle)', dn === '', true);
}

console.log('=== A. Column is derived from the real due date, one column per task ===');
t('two months overdue -> overdue (NOT this week)', boardColumnFor(task('2025-06-15'), TODAY), 'overdue');
t('yesterday -> overdue',      boardColumnFor(task('2026-08-14'), TODAY), 'overdue');
t('today -> today',            boardColumnFor(task('2026-08-15T12:30:00Z'), TODAY), 'today');
t('tomorrow -> tomorrow',      boardColumnFor(task('2026-08-16'), TODAY), 'tomorrow');
t('in 5 days -> this week',    boardColumnFor(task('2026-08-20'), TODAY), 'week');
t('exactly 7 days -> this week', boardColumnFor(task('2026-08-22'), TODAY), 'week');
t('in 8 days, normal -> upcoming', boardColumnFor(task('2026-08-23'), TODAY), 'upcoming');
t('far future, normal -> upcoming', boardColumnFor(task('2026-12-01'), TODAY), 'upcoming');

console.log('\n=== B. Priority never overrides a near-term date, but rescues far/undated ===');
t('overdue AND high -> still overdue (date wins)', boardColumnFor(task('2026-08-01','High'), TODAY), 'overdue');
t('today AND high -> still today',                 boardColumnFor(task('2026-08-15T09:00:00Z','High'), TODAY), 'today');
t('far-future high -> urgent (flag rescues it)',   boardColumnFor(task('2026-12-01','High'), TODAY), 'urgent');
t('undated high -> urgent',                        boardColumnFor(task('','High'), TODAY), 'urgent');
t('undated normal -> no date',                     boardColumnFor(task(''), TODAY), 'unplanned');
t('null due normal -> no date',                    boardColumnFor(task(null), TODAY), 'unplanned');

console.log('\n=== C. Focus filter = the actionable now; excludes upcoming + undated ===');
const bag = [
  task('2026-06-01'),                 // overdue
  task('2026-08-15T12:00:00Z'),       // today
  task('2026-08-20'),                 // week
  task('','High'),                    // urgent (undated high)
  task('2026-11-01'),                 // upcoming
  task(''),                           // unplanned
  { dueDate:'', priority:'', status:'done', progress:100 },   // closed — never on board
];
const focus = boardWorkingSet(bag, 'focus', TODAY);
t('focus keeps overdue/today/week/urgent (4)', focus.length, 4);
t('focus drops the upcoming task',   focus.some(x=>x.dueDate==='2026-11-01'), false);
t('focus drops the undated task',    focus.some(x=>x.dueDate===''&&!/high/i.test(x.priority)), false);
t('focus drops the closed task',     focus.some(x=>x.status==='done'), false);

console.log('\n=== D. All-open shows everything open, closed excluded ===');
const all = boardWorkingSet(bag, 'all', TODAY);
t('all-open = 6 open tasks (7 minus the closed one)', all.length, 6);
t('all-open still excludes closed', all.some(x=>x.status==='done'), false);

console.log('\n=== E. Overdue filter is exactly the overdue set ===');
t('overdue filter -> 1', boardWorkingSet(bag, 'overdue', TODAY).length, 1);

console.log('\n=== F. Column is anchored to IST, not the viewer/test-machine clock ===');
// These use ISO instants whose IST calendar day differs from their UTC (and US/EU) day.
// The placement is UTC-based, so it must give the SAME answer on any machine — an
// overdue task can never read as "today" for a partner in a different timezone.
// TODAY here = 2026-08-15T06:00Z = 11:30 IST Aug 15 → IST "today" is Aug 15.
t('20:00Z (=01:30 IST Aug 16) -> tomorrow, not today',
  boardColumnFor(task('2026-08-15T20:00:00Z'), TODAY), 'tomorrow');
// A task due 2026-08-14T20:00Z = 01:30 IST Aug 15 → that IS today in IST (diff 0),
// even though 20:00Z Aug 14 is still "Aug 14" in every Western zone.
t('14th 20:00Z (=Aug15 IST) -> today, not overdue',
  boardColumnFor(task('2026-08-14T20:00:00Z'), TODAY), 'today');
// And the genuinely-overdue case stays overdue regardless of zone.
t('13th 20:00Z (=Aug14 IST) -> overdue',
  boardColumnFor(task('2026-08-13T20:00:00Z'), TODAY), 'overdue');
// Prove it does not depend on the machine TZ: compute the same call as if the process
// clock were UTC-8 by shifting nothing — the function ignores local time entirely.
t('date-only is a literal IST day (no drift)',
  boardColumnFor(task('2026-08-16'), TODAY), 'tomorrow');

console.log('=== F. The FILTER and the COLUMN agree — same task, same verdict ===');
// The defect this section exists for: boardColumnFor compared IST calendar days while
// isOverdueAt/isToday compared the VIEWER's local midnight. On the same screen, for the
// same task, the `overdue` filter could admit a task the board then drew under Today —
// or hide one it drew under Overdue. Whoever was looking had no way to tell which of
// the two numbers was the real one.
//
// These are boundary instants chosen so the two clocks genuinely disagree: 20:00Z is
// the previous calendar day in every Western zone and the NEXT day in IST. Both rules
// now come from one definition, so agreement is structural — but it is asserted here
// because a future edit to either file could silently re-split them.
{
  const agrees = (due) => {
    const col = boardColumnFor(task(due), TODAY);
    const ov = isOverdueAt(due, 0, TODAY);
    const td = isTodayAt(due, TODAY);
    // Overdue and Today are mutually exclusive and each must match its column.
    return ov === (col === 'overdue') && td === (col === 'today');
  };
  t('14th 20:00Z (=Aug15 IST): filter agrees with column', agrees('2026-08-14T20:00:00Z'), true);
  t('13th 20:00Z (=Aug14 IST): filter agrees with column', agrees('2026-08-13T20:00:00Z'), true);
  t('15th 20:00Z (=Aug16 IST): filter agrees with column', agrees('2026-08-15T20:00:00Z'), true);
  t('date-only today:  filter agrees with column',         agrees('2026-08-15'), true);
  t('date-only past:   filter agrees with column',         agrees('2026-06-01'), true);

  // An undated task is UNKNOWN, not breached. 41% of this portal's open tasks carry no
  // due date, so a predicate that called them overdue would invent thousands of them.
  t('undated is not overdue',        isOverdueAt('', 0, TODAY), false);
  t('undated is not overdue (null)', isOverdueAt(null, 0, TODAY), false);
  t('undated is not today',          isTodayAt('', TODAY), false);
  t('undated lands in unplanned',    boardColumnFor(task(''), TODAY), 'unplanned');
  t('undated daysLate is 0, never negative', daysLateAt('', TODAY), 0);

  // A completed task is never overdue however late its date.
  t('100% progress is never overdue', isOverdueAt('2026-01-01', 100, TODAY), false);

  // daysLate counts IST days and never goes negative on future work.
  t('overdue by 75 IST days', daysLateAt('2026-06-01', TODAY), 75);
  t('future work is 0 late',  daysLateAt('2026-09-01', TODAY), 0);

  // This week is today..+7 inclusive; yesterday is not "this week".
  t('today is this week',      isThisWeekAt('2026-08-15', TODAY), true);
  t('+7 days is this week',    isThisWeekAt('2026-08-22', TODAY), true);
  t('+8 days is NOT this week', isThisWeekAt('2026-08-23', TODAY), false);
  t('yesterday is NOT this week', isThisWeekAt('2026-08-14', TODAY), false);
  t('tomorrow is tomorrow',    isTomorrowAt('2026-08-16', TODAY), true);
}

console.log('\n=== G. Columns a filter can never fill are not drawn ===');
// 'focus' admits only the five actionable columns, so Upcoming and No Date sat blank on
// the default board for a reason no reader could tell apart from "there are none" — with
// ~1,976 undated tasks one filter away.
// t() compares with ===, so the column lists are joined rather than passed as arrays.
t('focus drops upcoming and unplanned',
  boardColumnsFor('focus').map((c) => c.k).join(','),
  'overdue,today,tomorrow,week,urgent');
t('every other filter keeps all seven', boardColumnsFor('all').length, BOARD_COLS.length);
t('active keeps all seven', boardColumnsFor('active').length, BOARD_COLS.length);
// The guard that matters: the columns drawn must be exactly the ones the working set can
// produce, or one of them is blank by construction again.
{
  const now = Date.parse('2026-08-25T06:00:00Z');
  const mk = (id, due, priority) => ({ zohoTaskId: id, name: id, dueDate: due, progress: 0,
    status: 'open', priority: priority || '', ownerName: 'Simran Teckchandani' });
  const sample = [mk('a', '2026-08-01'), mk('b', '2026-08-25'), mk('c', '2026-08-26'),
    mk('d', '2026-08-29'), mk('e', '2026-12-01', 'High'), mk('f', '2026-12-01'), mk('g', '')];
  const produced = new Set(boardWorkingSet(sample, 'focus', now).map((x) => boardColumnFor(x, now)));
  t('focus produces nothing outside its columns',
    [...produced].filter((k) => !boardColumnsFor('focus').some((c) => c.k === k)).join(','), '');
}

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

