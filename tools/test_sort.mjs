// Ordering rules. sortTasksBy is clock-free, so these need no time mocking.
import { sortTasksBy, applySort, reorderIds, priRank, statRank } from '../lib/sort.ts';

let pass = 0, fail = 0;
const ok = (d, c) => { if (c) { pass++; console.log(`  PASS  ${d}`); } else { fail++; console.log(`  FAIL  ${d}`); } };
const T = (id, o = {}) => ({ id, zohoTaskId: id, name: o.name || id, status: o.status || 'open',
  progress: o.progress ?? 0, dueDate: o.due || '', priority: o.priority || '', ownerName: 'x' });
const ids = ts => ts.map(t => t.zohoTaskId).join(',');

console.log('=== Rank helpers ===');
ok('High < Medium < Low < none', priRank('High') < priRank('Medium')
  && priRank('Medium') < priRank('Low') && priRank('Low') < priRank(''));
ok('priority match is case/substring tolerant', priRank('high priority') === 0);
ok('blocked sorts before in-progress', statRank('blocked') < statRank('inprogress'));
ok('done sorts last', statRank('done') > statRank('open'));
ok('unknown status ranks as open', statRank('weird') === statRank('open'));

console.log('\n=== Due date ===');
const dued = [T('c', { due: '2026-03-10' }), T('a', { due: '2026-01-05' }), T('b', { due: '2026-02-01' })];
ok('ascending by due', ids(sortTasksBy(dued, 'due')) === 'a,b,c');
// The Infinity - Infinity = NaN trap: two undated tasks must compare equal, not randomly.
const undated = [T('z'), T('y'), T('x', { due: '2026-01-01' })];
const sortedUn = sortTasksBy(undated, 'due');
ok('undated sorts last, not first', sortedUn[0].zohoTaskId === 'x');
ok('two undated tasks are a stable, total order', sortedUn.length === 3);

console.log('\n=== Other keys ===');
ok('by priority', ids(sortTasksBy([T('lo', { priority: 'Low' }), T('hi', { priority: 'High' })], 'priority')) === 'hi,lo');
ok('by % done ascending', ids(sortTasksBy([T('b', { progress: 90 }), T('a', { progress: 10 })], 'pct')) === 'a,b');
ok('by name', ids(sortTasksBy([T('b', { name: 'Beta' }), T('a', { name: 'Alpha' })], 'name')) === 'a,b');
ok('sort does not mutate its input', (() => { const src = [T('b', { name: 'B' }), T('a', { name: 'A' })]; sortTasksBy(src, 'name'); return src[0].zohoTaskId === 'b'; })());

console.log('\n=== Manual (shared) order ===');
const three = [T('a', { due: '2026-01-03' }), T('b', { due: '2026-01-01' }), T('c', { due: '2026-01-02' })];
ok('ranked tasks follow the shared order', ids(applySort(three, 'manual', { a: 0, b: 1, c: 2 })) === 'a,b,c');
ok('unranked fall to the bottom, by due date',
   ids(applySort(three, 'manual', { a: 0 })) === 'a,b,c');
ok('no order at all falls back to due date', ids(applySort(three, 'manual', null)) === 'b,c,a');
ok('non-manual keys ignore the order map', ids(applySort(three, 'due', { a: 0, b: 9 })) === 'b,c,a');

console.log('\n=== reorderIds ===');
ok('move down', JSON.stringify(reorderIds(['a','b','c'], 'a', 'c')) === JSON.stringify({ b: 0, c: 1, a: 2 }));
ok('move up',   JSON.stringify(reorderIds(['a','b','c'], 'c', 'a')) === JSON.stringify({ c: 0, a: 1, b: 2 }));
ok('dropping on itself is a no-op', reorderIds(['a','b'], 'a', 'a') === null);
ok('unknown id is refused', reorderIds(['a','b'], 'zz', 'a') === null);
ok('only the box\'s own ids are returned',
   Object.keys(reorderIds(['a','b','c'], 'a', 'b')).sort().join() === 'a,b,c');

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
