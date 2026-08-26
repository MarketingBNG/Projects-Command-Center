// The timesheet timer and day close-out (v29.0 / v29.1).
//
// The properties worth testing here are the ones that turn into wrong invoices: one
// running timer per person, a cap on a forgotten one, IST day boundaries, and writes
// that cannot reach another person's rows. The mock client below records every call, so
// the ORDER of operations is assertable — closing before inserting is the single-timer
// rule, not an implementation detail.
import {
  cappedBlockMinutes, istDayRange, applyTimerAction, applyDayClose, findRunning,
  fmtMinutes, MAX_BLOCK_MIN,
} from '../lib/timer.ts';

let pass = 0, fail = 0;
const ok = (d, c) => { if (c) { pass++; console.log(`  PASS  ${d}`); } else { fail++; console.log(`  FAIL  ${d}`); } };

// A Prisma-shaped mock. `rows` is the whole table; `calls` is the audit trail.
// `raceOnCreate` models the only way the unique index can actually fire: a concurrent
// request claims the open slot in the gap between our close and our insert. So the mock
// inserts that competitor's block and THEN throws, which is the state production would
// be in — not a bare throw, which would imply the slot was left empty.
function mockDb({ rows = [], failCreate = null, raceOnCreate = null } = {}) {
  const calls = [];
  let seq = 0;
  const db = {
    calls, rows,
    timeBlock: {
      async findFirst(a) {
        calls.push(['findFirst', a]);
        const r = rows.filter((x) => x.email === a.where.email
          && (a.where.endMs === null ? x.endMs == null : true));
        return r.sort((x, y) => Number(y.startMs) - Number(x.startMs))[0] || null;
      },
      async findMany(a) { calls.push(['findMany', a]); return rows.filter((x) => x.email === a.where.email); },
      async create(a) {
        calls.push(['create', a]);
        if (raceOnCreate) { rows.push(raceOnCreate); throw uniqueErr; }
        if (failCreate) throw failCreate;
        const row = { id: `new${++seq}`, minutes: null, endMs: null, outcome: null, ...a.data };
        rows.push(row);
        return row;
      },
      async update(a) {
        calls.push(['update', a]);
        const row = rows.find((x) => x.id === a.where.id);
        if (row) Object.assign(row, a.data);
        return row;
      },
    },
    // Raw SQL replaces updateMany (a transaction on the real adapter). Recorded as
    // ['executeRaw', sql, values] so the tests still assert the SCOPING, which is the
    // property that matters: email AND task AND the day's bounds.
    async $executeRaw(strings, ...values) {
      calls.push(['executeRaw', strings.join('|'), values]);
      return 1;
    },
    dayPlan: {
      async findMany(a) { calls.push(['dayPlan.findMany', a]); return []; },
      async upsert(a) { calls.push(['dayPlan.upsert', a]); return a.create; },
    },
  };
  return db;
}

const MIN = 60000;
const uniqueErr = Object.assign(new Error('Unique constraint failed on the fields: (`openFor`)'), { code: 'P2002' });

console.log('=== cappedBlockMinutes ===');
ok('whole minutes, floored', cappedBlockMinutes(0, 90 * 1000) === 1);
ok('exact', cappedBlockMinutes(0, 45 * MIN) === 45);
ok('seconds are dropped, never rounded up', cappedBlockMinutes(0, 59 * 1000) === 0);
ok('a backwards clock is 0, never negative', cappedBlockMinutes(1000, 0) === 0);
ok('forgotten overnight timer is capped at 12h', cappedBlockMinutes(0, 30 * 60 * MIN) === MAX_BLOCK_MIN);
ok('a real long day is NOT capped short', cappedBlockMinutes(0, 11 * 60 * MIN) === 660);
ok('garbage is 0, not NaN', cappedBlockMinutes('x', 'y') === 0);

console.log('\n=== istDayRange ===');
{
  const r = istDayRange('2026-08-26');
  // 00:00 IST on the 26th is 18:30 UTC on the 25th. A UTC-day implementation would put
  // the whole evening in the wrong day, so this is the assertion that catches it.
  ok('starts at 00:00 IST, not 00:00 UTC', new Date(r.startMs).toISOString() === '2026-08-25T18:30:00.000Z');
  ok('exactly 24h long', r.endMs - r.startMs === 86400000);
  ok('end is exclusive (next midnight IST)', new Date(r.endMs).toISOString() === '2026-08-26T18:30:00.000Z');
  ok('malformed date -> null', istDayRange('26-08-2026') === null);
  ok('empty -> null', istDayRange('') === null);
  ok('null -> null', istDayRange(null) === null);
  ok('a datetime is not a day', istDayRange('2026-08-26T10:00') === null);
}

console.log('\n=== start: nothing running ===');
{
  const db = mockDb();
  const res = await applyTimerAction(db, 'me@x.com', 'start',
    { taskId: 't1', taskName: 'BRS', projectId: 'p1', account: 'Acme' }, 1000);
  ok('a block is created', !!res.running && res.running.taskId === 't1');
  ok('it is open (no endMs)', res.running.endMs == null);
  ok('openFor holds the email, claiming the one open slot', res.running.openFor === 'me@x.com');
  ok('no close was attempted', !db.calls.some((c) => c[0] === 'update'));
  ok('not reported as a race', !res.raced);
}

console.log('\n=== start while something else runs: it is a SWITCH, not a second timer ===');
{
  const rows = [{ id: 'old', email: 'me@x.com', startMs: 0, endMs: null, minutes: null, openFor: 'me@x.com' }];
  const db = mockDb({ rows });
  await applyTimerAction(db, 'me@x.com', 'start', { taskId: 't2' }, 25 * MIN);
  const order = db.calls.map((c) => c[0]);
  ok('the running block is closed BEFORE the new one is created',
     order.indexOf('update') < order.indexOf('create') && order.includes('create'));
  ok('the old block gets its minutes', rows[0].minutes === 25);
  ok('the old end matches the minutes exactly', Number(rows[0].endMs) === 25 * MIN);
  ok('the old block releases the open slot', rows[0].openFor === null);
  ok('exactly one block is open afterwards', rows.filter((r) => r.endMs == null).length === 1);
}

console.log('\n=== the cap is applied on close, and end agrees with minutes ===');
{
  const rows = [{ id: 'old', email: 'me@x.com', startMs: 0, endMs: null, minutes: null, openFor: 'me@x.com' }];
  const db = mockDb({ rows });
  await applyTimerAction(db, 'me@x.com', 'stop', {}, 40 * 60 * MIN);   // 40h later
  ok('capped to 12h', rows[0].minutes === MAX_BLOCK_MIN);
  // If these disagreed, a reader recomputing minutes from the stamps would get 40h while
  // the screen said 12h — the same block worth two different invoices.
  ok('stored end is start + capped minutes, not `now`',
     Number(rows[0].endMs) === MAX_BLOCK_MIN * MIN);
}

console.log('\n=== stop ===');
{
  const rows = [{ id: 'a', email: 'me@x.com', startMs: 0, endMs: null, minutes: null, openFor: 'me@x.com' }];
  const db = mockDb({ rows });
  const res = await applyTimerAction(db, 'me@x.com', 'stop', {}, 10 * MIN);
  ok('reports what it stopped', res.stopped.id === 'a');
  ok('nothing is running after', res.running === null);
  ok('no new block is created by a stop', !db.calls.some((c) => c[0] === 'create'));
}
{
  const db = mockDb();
  const res = await applyTimerAction(db, 'me@x.com', 'stop', {}, 1000);
  ok('stopping with nothing running is not an error', res.stopped === null && res.running === null);
  ok('and writes nothing at all', !db.calls.some((c) => c[0] === 'update' || c[0] === 'create'));
}

console.log('\n=== the double-tap race ===');
{
  // Two taps. This one closes the old block, and in the gap the other tap claims the open
  // slot — so our insert violates the unique index. The person must end up with the block
  // that WON, not with an error and not with two timers.
  const rows = [{ id: 'old', email: 'me@x.com', startMs: 500, endMs: null, minutes: null, openFor: 'me@x.com' }];
  const winner = { id: 'winner', email: 'me@x.com', taskId: 't8', startMs: 900, endMs: null, minutes: null, openFor: 'me@x.com' };
  const db = mockDb({ rows, raceOnCreate: winner });
  const res = await applyTimerAction(db, 'me@x.com', 'start', { taskId: 't9' }, 1000);
  ok('the winning block is returned', res.running && res.running.id === 'winner');
  ok('flagged as a race so the UI can say so', res.raced === true);
  ok('the person is left with exactly one running timer', rows.filter((r) => r.endMs == null).length === 1);
  // The close is not rolled back (there is no transaction to roll back), and it does not
  // need to be: the block kept the minutes it had earned.
  ok('no recorded time was lost by the losing tap', rows.find((r) => r.id === 'old').minutes === 0);
}
{
  // A REAL database failure must not be swallowed as a successful start — that is how a
  // day of time goes missing with nobody told.
  const db = mockDb({ failCreate: new Error('connection terminated') });
  let threw = false;
  try { await applyTimerAction(db, 'me@x.com', 'start', { taskId: 't1' }, 1000); } catch { threw = true; }
  ok('a non-unique error propagates', threw);
}

console.log('\n=== two people are independent ===');
{
  const rows = [{ id: 'hers', email: 'her@x.com', startMs: 0, endMs: null, minutes: null, openFor: 'her@x.com' }];
  const db = mockDb({ rows });
  await applyTimerAction(db, 'me@x.com', 'start', { taskId: 't1' }, 5 * MIN);
  ok("my start does not stop her timer", rows[0].endMs == null && rows[0].minutes === null);
  ok('both are now running, one each', rows.filter((r) => r.endMs == null).length === 2);
  ok('findRunning is scoped to the caller',
     (await findRunning(db, 'me@x.com')).email === 'me@x.com');
}

console.log('\n=== close-out: outcomes ===');
{
  const db = mockDb();
  const range = istDayRange('2026-08-26');
  await applyDayClose(db, 'me@x.com', {
    range,
    outcomes: [
      { taskId: 't1', outcome: 'done' },
      { taskId: 't2', outcome: 'CARRY' },          // case-insensitive
      { taskId: 't3', outcome: 'procrastinated' }, // unknown -> ignored
      { taskId: '', outcome: 'done' },             // blank id -> ignored
    ],
    planDate: null,
  });
  const ups = db.calls.filter((c) => c[0] === 'executeRaw');
  ok('only the two valid outcomes are written', ups.length === 2);
  ok('an unknown outcome is dropped, not stored', !ups.some((c) => c[2].includes('procrastinated')));
  ok('outcome is lower-cased', ups[1][2][0] === 'carry');
  ok('every write is scoped to my email', ups.every((c) => c[2].includes('me@x.com')));
  // The id alone must not be authority: without the day bounds, a posted id could retro-edit
  // a block from any date. Asserted on the BOUND VALUES, so the scoping cannot be dropped
  // from the SQL without this failing.
  ok('and to the day bounds', ups.every((c) =>
    c[2].some((v) => Number(v) === range.startMs) && c[2].some((v) => Number(v) === range.endMs)));
  ok('one bad row does not discard the good ones', ups.length === 2);
}
{
  const db = mockDb();
  const res = await applyDayClose(db, 'me@x.com', { range: null, outcomes: [{ taskId: 't1', outcome: 'done' }], planDate: null });
  ok('no day range -> outcomes are not written at all', res.wrote === 0);
}

console.log('\n=== close-out: tomorrow\'s plan ===');
{
  const db = mockDb();
  await applyDayClose(db, 'me@x.com', {
    range: null, planDate: '2026-08-27',
    plan: [
      { taskId: 'p1', taskName: 'GST filing', etMinutes: 90 },
      { taskId: 'p2', etMinutes: 99999 },     // clamped to a day
      { taskId: 'p3', etMinutes: -5 },        // clamped at 0
      { taskId: 'p4', etMinutes: 'abc' },     // garbage -> 0, never NaN
      { taskId: '' },                         // ignored
    ],
  });
  const ups = db.calls.filter((c) => c[0] === 'dayPlan.upsert');
  ok('four rows planned, the blank id skipped', ups.length === 4);
  ok('a real estimate is kept', ups[0][1].create.etMinutes === 90);
  ok('over a day is clamped to 1440', ups[1][1].create.etMinutes === 1440);
  ok('negative is clamped to 0', ups[2][1].create.etMinutes === 0);
  ok('garbage is 0, not NaN', ups[3][1].create.etMinutes === 0);
  ok('upsert is keyed on (email, day, task) so a re-close overwrites',
     ups[0][1].where.email_day_taskId.email === 'me@x.com'
     && ups[0][1].where.email_day_taskId.day === '2026-08-27'
     && ups[0][1].where.email_day_taskId.taskId === 'p1');
  ok('the update half carries the same values, so re-closing is idempotent',
     ups[0][1].update.etMinutes === 90);
}
{
  // Both halves at once: the ordinary close-out.
  const db = mockDb();
  const res = await applyDayClose(db, 'me@x.com', {
    range: istDayRange('2026-08-26'), outcomes: [{ taskId: 't1', outcome: 'done' }],
    planDate: '2026-08-27', plan: [{ taskId: 'p1', etMinutes: 60 }],
  });
  ok('outcomes and plan are written together', res.wrote === 2);
}
{
  const db = mockDb();
  const res = await applyDayClose(db, 'me@x.com', { range: null, planDate: null });
  ok('an empty close-out writes nothing rather than failing', res.wrote === 0);
}
{
  // The caps exist so one posted payload cannot become an unbounded write.
  const db = mockDb();
  const many = Array.from({ length: 500 }, (_, i) => ({ taskId: `t${i}`, outcome: 'done' }));
  await applyDayClose(db, 'me@x.com', { range: istDayRange('2026-08-26'), outcomes: many, planDate: null });
  ok('outcomes are capped at 200 rows', db.calls.filter((c) => c[0] === 'executeRaw').length === 200);
}

console.log('\n=== fmtMinutes ===');
ok('minutes only', fmtMinutes(45) === '45m');
ok('whole hours have no minutes', fmtMinutes(120) === '2h');
ok('hours and minutes', fmtMinutes(135) === '2h 15m');
ok('zero', fmtMinutes(0) === '0m');
ok('negative never renders', fmtMinutes(-10) === '0m');

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
