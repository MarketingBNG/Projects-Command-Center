// Board drag-to-reschedule (v27.49 + the v27.57 timezone and pin fixes).
// The pin logic is what stops a 30s poll silently undoing a real Zoho write.
import { boardColTargetIso, applyPending, isoFromDisplay, RESCHEDULE_COLUMNS, PEND_RECONCILE_MAX_MS } from '../lib/reschedule.ts';

let pass = 0, fail = 0;
const ok = (d, c) => { if (c) { pass++; console.log(`  PASS  ${d}`); } else { fail++; console.log(`  FAIL  ${d}`); } };
// 2026-01-15T04:00Z — inside IST day 20468 whichever side of midnight the viewer is on.
const NOW = Date.UTC(2026, 0, 15, 4, 0, 0);

console.log('=== Which columns accept a drop ===');
ok('today',    boardColTargetIso('today', NOW) === '2026-01-15');
ok('tomorrow', boardColTargetIso('tomorrow', NOW) === '2026-01-16');
ok('week proposes a mid-week day', boardColTargetIso('week', NOW) === '2026-01-18');
for (const c of ['overdue', 'urgent', 'upcoming', 'unplanned']) {
  ok(`${c} is a RANGE, not a drop target`, boardColTargetIso(c, NOW) === null);
}
ok('the target list matches what resolves',
   RESCHEDULE_COLUMNS.every(c => boardColTargetIso(c, NOW) !== null));

console.log('\n=== Timezone (the v27.57 bug) ===');
// A US partner dropping on "Today" at 22:00 their time is still the same IST day here.
const usEvening = Date.UTC(2026, 0, 15, 3, 30);   // 09:00 IST
const usLate    = Date.UTC(2026, 0, 15, 18, 30);  // 00:00 IST next day
ok('same IST day gives the same date', boardColTargetIso('today', usEvening) === '2026-01-15');
ok('crossing IST midnight moves the day', boardColTargetIso('today', usLate) === '2026-01-16');

console.log('\n=== isoFromDisplay ===');
ok('MM-DD-YYYY parses', isoFromDisplay('03-09-2026') === '2026-03-09');
ok('empty is empty', isoFromDisplay('') === '');
ok('garbage is empty, not a wrong date', isoFromDisplay('not a date') === '');
ok('bare ISO passes through', isoFromDisplay('2026-03-09') === '2026-03-09');
// The pin is compared against this string, so it must be the IST day the BOARD placed
// the card on — not the viewer's local day. 20:00Z is 01:30 IST the next morning.
ok('a v3 instant after 18:30 UTC reads as the NEXT IST day',
   isoFromDisplay('2026-03-09T20:00:00.000Z') === '2026-03-10');
ok('a v3 instant before 18:30 UTC stays on the same IST day',
   isoFromDisplay('2026-03-09T12:30:00.000Z') === '2026-03-09');

console.log('\n=== The reconcile pin ===');
const T = (id, due) => ({ zohoTaskId: id, dueDate: due });
const pin = { t1: { iso: '2026-02-02', since: NOW } };

// The whole point: the snapshot still holds the OLD date for up to a sweep interval.
const stale = applyPending([T('t1', '01-15-2026')], pin, NOW);
ok('a stale snapshot does not undo the write', stale.tasks[0].dueDate === '2026-02-02');
ok('and the pin is kept while it disagrees', !!stale.pending.t1);

const caught = applyPending([T('t1', '02-02-2026')], pin, NOW);
ok('once the snapshot agrees the pin is dropped', !caught.pending.t1);
ok('and the snapshot value is used', caught.tasks[0].dueDate === '02-02-2026');

const expired = applyPending([T('t1', '01-15-2026')], pin, NOW + PEND_RECONCILE_MAX_MS + 1);
ok('an expired pin stops overriding', expired.tasks[0].dueDate === '01-15-2026');
ok('a write that never lands cannot freeze a task forever', !expired.pending.t1);

ok('no pins is a no-op', applyPending([T('t1', '01-15-2026')], {}, NOW).tasks[0].dueDate === '01-15-2026');
ok('other tasks are untouched',
   applyPending([T('t1', '01-15-2026'), T('t2', '01-20-2026')], pin, NOW).tasks[1].dueDate === '01-20-2026');

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
