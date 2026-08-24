// "When was this last touched" — the field that silently became NaN.
//
// daysSinceTouch, stalledTasks, activeNowTasks and evidenceChips had NO test coverage
// between them, which is how the whole group could return nothing for months without
// anyone noticing. daysSinceTouch parsed `lastUpdated` with Number(), correct for v1's
// epoch-ms `last_modified_time_long` and NaN for v3's ISO `last_modified_time` — the
// only shape the board has actually held since the sweep moved to v3.
//
// Every comparison against NaN is false, so:
//   Gone Quiet showed 0 of a true 1,994 stalled tasks (live index, 24 Aug 2026)
//   Active Now lost 2 of its 3 evidence sources
//   "Touched today" / "Touched Nd ago" chips never rendered
//
// The counts below are pinned to a fixed clock, so these fail if the parsing regresses
// to either shape alone.
import { daysSinceTouch, stalledTasks, activeNowTasks, evidenceChips } from '../lib/tasks.ts';

let pass = 0, fail = 0;
const t = (d, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  PASS  ${d}`); }
  else { fail++; console.log(`  FAIL  ${d} -> got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

const NOW = Date.parse('2026-08-24T06:00:00.000Z');
const daysAgo = (n) => new Date(NOW - n * 86400000).toISOString();

console.log('=== A. Both timestamp shapes, because both reach this code ===');
// v3: ISO string. THE regression case — Number() of this is NaN.
t('ISO 0d',   daysSinceTouch({ lastUpdated: daysAgo(0) }, NOW), 0);
t('ISO 3d',   daysSinceTouch({ lastUpdated: daysAgo(3) }, NOW), 3);
t('ISO 20d',  daysSinceTouch({ lastUpdated: daysAgo(20) }, NOW), 20);
t('ISO 450d', daysSinceTouch({ lastUpdated: daysAgo(450) }, NOW), 450);
// v1: epoch ms, as a number and as the numeric string a cached record may hold.
t('epoch ms number', daysSinceTouch({ lastUpdated: NOW - 5 * 86400000 }, NOW), 5);
t('epoch ms string', daysSinceTouch({ lastUpdated: String(NOW - 5 * 86400000) }, NOW), 5);

console.log('\n=== B. Absent and unparseable are null, never NaN ===');
// null is "Zoho never said", which the callers handle. NaN is a number that fails every
// comparison silently — the whole bug. Nothing may return it.
for (const v of [undefined, null, '', 0]) t(`${JSON.stringify(v)} -> null`, daysSinceTouch({ lastUpdated: v }, NOW), null);
t('junk -> null', daysSinceTouch({ lastUpdated: 'last Tuesday' }, NOW), null);
t('never NaN for junk', Number.isNaN(daysSinceTouch({ lastUpdated: 'nope' }, NOW)), false);

console.log('\n=== C. Gone Quiet actually finds stalled work ===');
const open = (id, ago, extra = {}) => ({ id, name: id, status: 'open', progress: 0, dueDate: '', lastUpdated: daysAgo(ago), ...extra });
const set = [open('fresh', 1), open('week', 8), open('stale', 30), open('ancient', 400)];
t('>14d finds both stale ones', stalledTasks(set, 14, NOW).map((x) => x.id), ['stale', 'ancient']);
t('>7d widens correctly', stalledTasks(set, 7, NOW).map((x) => x.id), ['week', 'stale', 'ancient']);
// The exact failure that shipped: an ISO-stamped set must not come back empty.
t('an all-ISO set is not empty', stalledTasks(set, 14, NOW).length > 0, true);
// Closed work is not "quiet", it is finished.
t('done work is excluded', stalledTasks([open('d', 99, { status: 'done' })], 14, NOW).length, 0);
t('100% work is excluded', stalledTasks([open('p', 99, { progress: 100 })], 14, NOW).length, 0);
t('no timestamp is not stalled', stalledTasks([{ id: 'x', name: 'x', status: 'open', progress: 0, dueDate: '' }], 14, NOW).length, 0);

console.log('\n=== D. Active Now keeps all three evidence sources ===');
t('recent touch alone qualifies',
  activeNowTasks([open('touched', 2)], NOW).map((x) => x.id), ['touched']);
t('In Progress alone qualifies',
  activeNowTasks([open('prog', 400, { zohoStatus: 'In Progress' })], NOW).map((x) => x.id), ['prog']);
t('logged time plus a touch inside 7d qualifies',
  activeNowTasks([open('logged', 5, { logHours: { total_hours: '02:30' } })], NOW).map((x) => x.id), ['logged']);
t('old and untouched does not qualify',
  activeNowTasks([open('cold', 400)], NOW).length, 0);

console.log('\n=== E. The chips that never rendered ===');
const chips = (task) => evidenceChips(task, NOW).map((c) => c[0]);
t('touched today', chips(open('a', 0)), ['Touched today']);
t('touched 4d ago', chips(open('b', 4)), ['Touched 4d ago']);
t('past 7d earns no touch chip', chips(open('c', 30)), []);

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
