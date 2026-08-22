// Committed-hours strip (v28.0). The important property is that it stays DORMANT:
// no estimates must mean no rows, never a strip of zeros implying empty days.
import { parseWorkHM, committedHoursByOwner, capacityRows, fmtHoursShort } from '../lib/capacity.ts';

let pass = 0, fail = 0;
const ok = (d, c) => { if (c) { pass++; console.log(`  PASS  ${d}`); } else { fail++; console.log(`  FAIL  ${d}`); } };
const always = () => true;
const T = (owners, o = {}) => ({ id: 'x', zohoTaskId: 'x', name: 'x', status: o.status || 'open',
  progress: 0, dueDate: o.due || '2026-01-01', ownerName: '', owners });

console.log('=== parseWorkHM ===');
ok('HH:MM', parseWorkHM('02:30') === 2.5);
ok('leading zeros', parseWorkHM('00:45') === 0.75);
ok('zero clock is zero', parseWorkHM('00:00') === 0);
ok('bare decimal', parseWorkHM('1.5') === 1.5);
ok('number passes through', parseWorkHM(3) === 3);
ok('empty string', parseWorkHM('') === 0);
ok('null', parseWorkHM(null) === 0);
ok('undefined', parseWorkHM(undefined) === 0);
ok('garbage is 0, not NaN', parseWorkHM('abc') === 0);
ok('object is 0', parseWorkHM({}) === 0);
ok('minutes over 59 are not a clock', parseWorkHM('1:75') === 0);
ok('Infinity rejected', parseWorkHM(Infinity) === 0);

console.log('\n=== Dormant until estimates exist ===');
const noEst = [T([{ zpuid: 'z1', name: 'A', work: '' }]), T([{ zpuid: 'z2', name: 'B', work: '00:00' }])];
ok('no estimates -> no rows at all', capacityRows(noEst, always).length === 0);
ok('auto-derived (dropped by the sweep) stays dormant', capacityRows([T([{ zpuid: 'z1', name: 'A', work: '' }])], always).length === 0);

console.log('\n=== Summing ===');
const tasks = [
  T([{ zpuid: 'z1', name: 'Manish Thakur', work: '02:00' }]),
  T([{ zpuid: 'z1', name: 'Manish Thakur', work: '01:30' }]),
  T([{ zpuid: 'z2', name: 'Manish Rajwani', work: '04:00' }]),
];
const by = committedHoursByOwner(tasks, always);
ok('sums per owner', by.z1.hours === 3.5);
// The two-Manishes trap: name-keyed totals would merge these into one 7.5h day.
ok('same first name is NOT merged', by.z2.hours === 4 && Object.keys(by).length === 2);
ok('busiest first', capacityRows(tasks, always)[0].zpuid === 'z2');

console.log('\n=== Exclusions ===');
ok('done tasks excluded',
   capacityRows([T([{ zpuid: 'z1', name: 'A', work: '05:00' }], { status: 'done' })], always).length === 0);
ok('other days excluded',
   capacityRows([T([{ zpuid: 'z1', name: 'A', work: '05:00' }], { due: '2026-02-02' })], d => d === '2026-01-01').length === 0);
ok('owner without a zpuid is skipped, not counted as ""',
   capacityRows([T([{ name: 'No id', work: '03:00' }])], always).length === 0);
ok('co-owned task counts for BOTH owners',
   (() => { const r = committedHoursByOwner([T([
     { zpuid: 'z1', name: 'A', work: '02:00' }, { zpuid: 'z2', name: 'B', work: '03:00' }])], always);
     return r.z1.hours === 2 && r.z2.hours === 3; })());

console.log('\n=== Formatting ===');
ok('whole hours have no decimal', fmtHoursShort(3) === '3h');
ok('halves show one decimal', fmtHoursShort(3.5) === '3.5h');
ok('rounds to one decimal', fmtHoursShort(3.44) === '3.4h');
ok('zero', fmtHoursShort(0) === '0h');

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
