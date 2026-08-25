// The sidebar badge, the topbar subtitle and the view itself must report one number.
//
// This file guards the defect that has now happened three times (v27.23 for Active Now
// and Gone Quiet, later for Board): a tab exists in getTabsForRole but has no entry in
// the counts map, the lookup is undefined, the falsy branch runs, and the tab wears a
// hardcoded grey 0 while its view lists hundreds of tasks. A missing key is silent by
// construction, so it has to be asserted rather than noticed.
import { getTabsForRole } from '../lib/roles.ts';
import { boardShownTasks, splitMembers, viewCounts, weekWorkingSet, VIEW_COUNT_HINT } from '../lib/tasks.ts';

let pass = 0, fail = 0;
const t = (d, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  PASS  ${d}`); }
  else { fail++; console.log(`  FAIL  ${d} -> got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

const USER = { email: 'akshay@usaindiacfo.com', name: 'Akshay Nahar', role: 'partner', team: '' };
const counts = viewCounts([], [], { alertCount: 0, boardFilter: 'focus', user: USER });

console.log('=== A. Every tab a role can see has a count and an explanation ===');
for (const role of ['partner', 'manager', 'member']) {
  const tabs = getTabsForRole(role, 'Akshay Nahar');
  t(`${role} sees at least one tab`, tabs.length > 0, true);
  for (const tab of tabs) {
    t(`${role}/${tab.id} has a count`, typeof counts[tab.id], 'number');
    t(`${role}/${tab.id} has a hint`, typeof VIEW_COUNT_HINT[tab.id], 'string');
  }
}

console.log('\n=== B. The narrow counts are narrow on purpose ===');
// My Work counts what is pressing (overdue or due today), NOT everything owned — the
// view's own heading is the larger "assigned to me" number. Both are correct and they
// are not the same; this pins the difference so neither is quietly redefined.
const day = 86400000;
const iso = (offsetDays) => new Date(Date.now() + offsetDays * day).toISOString().slice(0, 10);
const own = [
  { zohoTaskId: '1', dueDate: iso(-3), progress: 0, status: 'open' },   // overdue
  { zohoTaskId: '2', dueDate: iso(0),  progress: 0, status: 'open' },   // due today
  { zohoTaskId: '3', dueDate: iso(30), progress: 0, status: 'open' },   // owned, not pressing
  { zohoTaskId: '4', dueDate: '',      progress: 0, status: 'open' },   // owned, undated
];
const c = viewCounts(own, own, { alertCount: 0, boardFilter: 'focus', user: USER });
t('mywork counts only overdue + due today', c.mywork, 2);
t('all counts the whole tracked set', c.all, 4);
t('undated counts the one with no date', c.undated, 1);

console.log('\n=== C. A badge counts what its view lists, not something narrower ===');
// This Week listed 100 while its badge said 27: the view includes work already in
// progress whatever its due date, and the badge counted only the 7-day window.
const inProgressFarOff = { zohoTaskId: '9', dueDate: iso(60), progress: 40, status: 'inprogress' };
const weekSet = [{ zohoTaskId: '8', dueDate: iso(2), progress: 0, status: 'open' }, inProgressFarOff];
t('week includes in-progress work due outside the window',
  weekWorkingSet(weekSet).map((x) => x.zohoTaskId), ['8', '9']);
t('and the badge is that same set',
  viewCounts(weekSet, [], { alertCount: 0, boardFilter: 'focus', user: USER }).week, 2);

// The board badge said 131 while the grid drew 123: a task nobody visible owns is
// admitted by the filter and never rendered. Neither of these has a roster owner, so a
// viewer who can see the whole roster still gets none of them on the board.
t('board counts only what a swimlane will draw',
  boardShownTasks(weekSet, 'all', USER).length, 0);

console.log('\n=== D. "No tasks" is three facts, not one ===');
// A single "people with no tasks" list would read as "these people are not working" —
// true for one of the three groups and a libel for the other two.
{
  const idle       = { name: 'Idle Person',   email: 'idle@usaindiacfo.com',  team: 'T' };
  const excused    = { name: 'On Leave',      email: 'leave@usaindiacfo.com', team: 'T' };
  const blind      = { name: 'Karan',         email: 'marketing@usaindiacfo.com', team: 'T',
                       canLogTime: false, noLogReason: 'not a Zoho Projects user (shared mailbox)' };
  const busy       = { name: 'Busy Person',   email: 'busy@usaindiacfo.com',  team: 'T' };
  const busier     = { name: 'Busier Person', email: 'more@usaindiacfo.com',  team: 'T' };
  const now = Date.parse('2026-08-25T06:00:00Z');
  const task = (id, due) => ({ zohoTaskId: id, name: id, dueDate: due, progress: 0, status: 'open' });
  const byName = {
    'Busy Person':   [task('a', '2026-08-30')],
    'Busier Person': [task('b', '2026-08-01'), task('c', '2026-08-10')],
  };
  const split = splitMembers([idle, excused, blind, busy, busier],
    (m) => byName[m.name] || [],
    { leaveEmails: new Set(['leave@usaindiacfo.com']), now });

  t('a member with work is active',      split.active.length, 2);
  t('overdue work sorts first',          split.active[0].member.name, 'Busier Person');
  t('genuinely idle is its own group',   split.idle.map((m) => m.name).join(','), 'Idle Person');
  t('approved leave is not "no tasks"',  split.onLeave.map((m) => m.name).join(','), 'On Leave');
  t('unassessable is not "no tasks"',    split.unassessable.map((u) => u.member.name).join(','), 'Karan');
  t('and it carries the reason',         /shared mailbox/.test(split.unassessable[0].why), true);
  // Precedence: cannot-be-assessed wins over leave, because the dashboard has nothing
  // to show for that person either way and the honest label is the stronger one.
  const both = splitMembers([blind], () => [],
    { leaveEmails: new Set(['marketing@usaindiacfo.com']), now });
  t('unassessable outranks leave', both.unassessable.length === 1 && both.onLeave.length === 0, true);
  // Without the leave list (a manager gets a 403 from /api/timelogs/leave) the excused
  // person falls into idle — which is why the rail labels that group after the VIEW.
  const noLeave = splitMembers([excused], () => [], { now });
  t('no leave list -> idle, never a wrong claim', noLeave.idle.map((m) => m.name).join(','), 'On Leave');
}

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
