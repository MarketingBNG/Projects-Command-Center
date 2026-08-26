// The integrity sweep, THROUGH STORAGE (v30).
//
// WHY THIS SUITE EXISTS, in the handover brief's own words: "A field computed in memory must
// be stored, or it does not exist" — the backlog exemption was written, tested and shipped,
// but was never a database column, so it did nothing in production and everyone scored 76
// instead of 100. And it passed every test for days, "because the tests scored the in-memory
// object and never went through the database".
//
// So tools/test_integrity.mjs proves the ENGINE is right. This suite proves the engine's
// answers SURVIVE a write and a read. Anything asserted here is asserted on a row as it comes
// back out of the store, never on the object that went in.
//
// The mock records every write in the shape Prisma was called with, and reads come back out of
// that same recorded state — so a field the code computes but never persists is invisible to
// every assertion below, which is exactly the defect being guarded.
import { runIntegritySweep } from '../lib/integrity-sweep.ts';
import { buildScorecard, assembleScorecardInput } from '../lib/integrity.ts';

let pass = 0, fail = 0;
const ok = (d, c) => { if (c) { pass++; console.log(`  PASS  ${d}`); } else { fail++; console.log(`  FAIL  ${d}`); } };

// ── A Prisma-shaped store that really stores ─────────────────────────────────
function mockStore({ failTimerRead = false } = {}) {
  const snapshots = new Map();     // taskId -> row
  const events = new Map();        // id -> row
  const leases = new Map();
  const timeBlocks = [];
  const calls = [];

  const matchWhere = (row, where) => {
    for (const [k, v] of Object.entries(where || {})) {
      if (v === null) { if (row[k] !== null && row[k] !== undefined) return false; continue; }
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('in' in v && !v.in.includes(row[k])) return false;
        if ('not' in v && v.not === null && (row[k] === null || row[k] === undefined)) return false;
        if ('gte' in v && !(row[k] >= v.gte)) return false;
        if ('lt' in v && !(row[k] < v.lt)) return false;
        continue;
      }
      if (row[k] !== v) return false;
    }
    return true;
  };

  return {
    snapshots, events, timeBlocks, calls,
    taskSnapshot: {
      async findMany({ where }) {
        calls.push('snapshot.findMany');
        return [...snapshots.values()].filter((r) => matchWhere(r, where));
      },
      async count() { return snapshots.size; },
      async upsert({ where, create, update }) {
        const existing = snapshots.get(where.taskId);
        if (existing) snapshots.set(where.taskId, { ...existing, ...update });
        // firstSeenAt is only ever set on create — the store models that, so a test can
        // catch it being overwritten.
        else snapshots.set(where.taskId, { firstSeenAt: 'first', ...create });
        return snapshots.get(where.taskId);
      },
    },
    integrityEvent: {
      async findMany({ where, select }) {
        return [...events.values()].filter((r) => matchWhere(r, where))
          .map((r) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, r[k]])) : r));
      },
      async count({ where } = {}) {
        return [...events.values()].filter((r) => matchWhere(r, where || {})).length;
      },
      async groupBy({ where, _min }) {
        const rows = [...events.values()].filter((r) => matchWhere(r, where || {}));
        const by = new Map();
        for (const r of rows) {
          const k = `${r.taskId}|${r.ownerZpuid}|${r.eventType}`;
          const cur = by.get(k);
          if (!cur || r.openedAt < cur._min.openedAt) {
            by.set(k, { taskId: r.taskId, ownerZpuid: r.ownerZpuid, eventType: r.eventType, _min: { openedAt: r.openedAt } });
          }
        }
        return [...by.values()];
      },
      // INSERT ... ON CONFLICT DO UPDATE, where the update touches ONLY sweepId. An existing
      // row keeps every other column — above all the reason its owner wrote on it.
      async upsert({ where, create, update }) {
        if (events.has(where.id)) {
          events.set(where.id, { ...events.get(where.id), ...update });
          return events.get(where.id);
        }
        // The unique openKey is enforced, because it IS the one-open-episode guarantee.
        if (create.openKey != null
            && [...events.values()].some((r) => r.openKey === create.openKey)) {
          throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
        events.set(where.id, { ...create });
        return create;
      },

      async deleteMany() { const n = events.size; events.clear(); return { count: n }; },
    },
    timeBlock: {
      async groupBy() {
        if (failTimerRead) throw new Error('timer store unreachable');
        const by = new Map();
        for (const b of timeBlocks) {
          by.set(String(b.taskId), (by.get(String(b.taskId)) || 0) + (b.minutes || 0));
        }
        return [...by.entries()].map(([taskId, mins]) => ({ taskId, _sum: { minutes: mins } }));
      },
    },
    dayPlan: { async findMany() { return []; }, async upsert() { return {}; } },
    syncLease: {
      async findUnique({ where }) { return leases.get(where.name) || null; },
      // upsert with a NON-EMPTY update is a single statement on the real adapter, so it is
      // allowed — unlike the empty-update form, which is not.
      async upsert({ where, create, update }) {
        const cur = leases.get(where.name);
        leases.set(where.name, cur ? { ...cur, ...update } : { ...create });
        return leases.get(where.name);
      },
    },
    standardTime: { async findMany() { return []; } },
    // The resolve and close writes are raw SQL now, because updateMany is a transaction on the
    // real adapter. Interpreted rather than stubbed, so the assertions still test real
    // behaviour: what gets resolved, what gets closed as task_removed, and that openKey is
    // released to free the slot for a later recurrence.
    async $executeRaw(strings, ...values) {
      const sql = strings.join(' ? ');
      calls.push(['executeRaw', sql, values]);
      // The lease RELEASE must actually release. Stubbing this as a no-op left the lease held
      // by the previous sweep, so the next one stood down as 'leased' and every later
      // assertion in the file failed for a reason that had nothing to do with the code.
      if (/sync_lease/.test(sql)) {
        const [when, holder] = values;
        const cur = leases.get('integrity');
        if (cur && cur.holder === holder) leases.set('integrity', { ...cur, expiresAt: when });
        return 1;
      }
      const removed = /closureReason/.test(sql);
      const [when, taskId, oz, et] = values;
      let n = 0;
      for (const [id, r] of events) {
        if (String(r.taskId) !== String(taskId)) continue;
        if (String(r.ownerZpuid) !== String(oz)) continue;
        if (r.eventType !== et || r.resolvedAt != null) continue;
        events.set(id, {
          ...r,
          resolvedAt: when,
          openKey: null,
          ...(removed ? { closureReason: 'task_removed' } : {}),
        });
        n++;
      }
      return n;
    },
  };
}

// A mapped swept task, in the shape lib/swept-task.ts produces.
const task = (o = {}) => ({
  id: o.id || 'T1',
  name: o.name || 'Task',
  pname: o.pname || 'Acme',
  st: o.st || 'Open',
  closed: !!o.closed,
  due: o.due ?? null,
  sd: o.sd ?? null,
  co: o.co ?? null,
  ct: o.ct ?? null,
  lm: o.lm ?? 'm1',
  lh: o.lh ?? { t: '' },
  pc: o.pc ?? 0,
  dept: o.dept ?? '',
  owners: o.owners || [{ z: '101', e: 'a@x.com', n: 'A' }],
});

const CTX = (o = {}) => ({
  nowIso: '2026-08-26T06:00:00.000Z',
  todayIst: '2026-08-26',
  sweepId: 'sweep-1',
  goLive: '2026-08-22',
  ...o,
});

// ═══ THE DEFECT THIS SUITE EXISTS FOR ═══
console.log('=== backlog survives the round trip (the 76-instead-of-100 defect) ===');
{
  const db = mockStore();
  // Created in May, no dates: backlog. Surfaced, but must score NOTHING.
  await runIntegritySweep(db, [task({ ct: '2026-05-01T04:00:00Z' })], CTX());

  const stored = [...db.events.values()].find((e) => e.eventType === 'unscheduled');
  ok('the mark is written', !!stored);
  // THE assertion. Read off the STORED row, not the computed event.
  ok('backlog=true is actually PERSISTED, not just computed', stored.backlog === true);

  // And it still exempts once it has been through storage — which is what failed before.
  const scored = buildScorecard(assembleScorecardInput([], new Map(), [], [{
    eventType: stored.eventType,
    backlog: stored.backlog,
    openedAt: stored.openedAt.toISOString(),
    resolvedAt: stored.resolvedAt,
  }], [], {
    windowStartIso: '2026-08-20T00:00:00.000Z', windowEndIso: '2026-08-27T00:00:00.000Z',
    workingDays: 5, dailyCapacityMin: 480, onDate: '2026-08-26',
  }).input);
  ok('a stored backlog mark scores 100, not 76', scored.integrityScore === 100);
}
{
  const db = mockStore();
  // Created after go-live: this IS behaviour, and must persist as scoreable.
  await runIntegritySweep(db, [task({ id: 'T2', ct: '2026-08-25T04:00:00Z' })], CTX());
  const stored = [...db.events.values()].find((e) => e.eventType === 'unscheduled');
  ok('a post-go-live undated task persists backlog=false', stored.backlog === false);
  ok('and is stored as a warn, not info', stored.severity === 'warn');
}

console.log('\n=== the snapshot is what the next diff reads ===');
{
  const db = mockStore();
  const t = task({ due: '2026-08-30T12:30:00Z', ct: '2026-08-25T00:00:00Z' });
  await runIntegritySweep(db, [t], CTX());
  const snap = db.snapshots.get('T1');
  ok('a snapshot row is written', !!snap);
  ok('the due date is stored', snap.endDate === '2026-08-30T12:30:00Z');
  ok('the baseline is FROZEN on the first sweep that has a date', snap.baselineEndDate === '2026-08-30');
  ok('and labelled plan_time for a post-go-live task', snap.baselineSource === 'plan_time');
  ok('owner emails are stored as JSON, lower-cased', JSON.parse(snap.ownerEmails)[0] === 'a@x.com');
  ok('department is stored (dept-specific standards depend on it)', snap.department === '');

  // Second sweep, date pushed out. The shift can only be detected from the STORED prior.
  await runIntegritySweep(db, [task({ due: '2026-09-06T12:30:00Z', ct: '2026-08-25T00:00:00Z' })], CTX({ sweepId: 'sweep-2' }));
  const shift = [...db.events.values()].find((e) => e.eventType === 'date_shift');
  ok('the shift is detected against the stored snapshot', !!shift);
  ok('the old value persisted', shift.oldValue === '2026-08-30');
  ok('the new value persisted', shift.newValue === '2026-09-06');
  ok('the magnitude persisted', shift.magnitude === 7);
  const snap2 = db.snapshots.get('T1');
  ok('the shift counter is incremented IN STORAGE', snap2.shiftCount === 1);
  ok('the baseline did NOT move with the date — that is the whole point',
     snap2.baselineEndDate === '2026-08-30');
  ok('firstSeenAt is not overwritten on update', snap2.firstSeenAt === 'first');
}

console.log('\n=== one open episode, enforced by the stored key ===');
{
  const db = mockStore();
  const overdue = task({ due: '2026-08-18T12:30:00Z', ct: '2026-08-01T00:00:00Z' });
  // The first sweep of any task only ESTABLISHES the snapshot: silent_overdue is a diff, so
  // there is nothing to compare against on first sight and no mark can be raised yet.
  await runIntegritySweep(db, [overdue], CTX());
  await runIntegritySweep(db, [overdue], CTX({ sweepId: 's2' }));             // now overdue+untouched
  await runIntegritySweep(db, [overdue], CTX({ sweepId: 's3' }));             // and still
  await runIntegritySweep(db, [overdue], CTX({ sweepId: 's4' }));             // and still
  const so = [...db.events.values()].filter((e) => e.eventType === 'silent_overdue');
  // Six weeks of a silently-overdue task is ONE episode, not forty-two marks.
  ok('three sweeps of the same condition produce ONE episode', so.length === 1);
  ok('it is stored open (resolvedAt null)', so[0].resolvedAt === null);
  ok('and it holds the open key that reserves the slot',
     so[0].openKey === 'T1|101|silent_overdue');
}
{
  // Condition clears -> the episode resolves AND releases the key, so a recurrence is a new
  // episode. If the key were not released, the next occurrence would hit the unique index.
  const db = mockStore();
  const overdue = task({ due: '2026-08-18T12:30:00Z', ct: '2026-08-01T00:00:00Z' });
  await runIntegritySweep(db, [overdue], CTX());                    // establishes the snapshot
  await runIntegritySweep(db, [overdue], CTX({ sweepId: 's2' }));   // opens the episode
  // The date is fixed, so the condition no longer holds.
  await runIntegritySweep(db, [task({ due: '2026-09-30T12:30:00Z', ct: '2026-08-01T00:00:00Z' })], CTX({ sweepId: 's3' }));
  const first = [...db.events.values()].find((e) => e.eventType === 'silent_overdue');
  ok('the resolved episode has resolvedAt set in storage', first.resolvedAt !== null);
  ok('and its open key is released to null', first.openKey === null);

  // Two sweeps to recur, and that is the engine being right rather than slow: on the sweep the
  // date moves BACK, the date has just changed, so "past due and nobody touched it" is false by
  // definition. Only the sweep after — date unchanged, still overdue — is a genuine silence.
  await runIntegritySweep(db, [overdue], CTX({ sweepId: 's4' }));
  await runIntegritySweep(db, [overdue], CTX({ sweepId: 's5' }));
  const all = [...db.events.values()].filter((e) => e.eventType === 'silent_overdue');
  ok('a recurrence opens a SECOND episode, not a duplicate of the first', all.length === 2);
  ok('exactly one of them is open', all.filter((e) => e.resolvedAt === null).length === 1);
}

console.log('\n=== replay is idempotent, and never eats a reason ===');
{
  const db = mockStore();
  const a = task({ due: '2026-08-30T12:30:00Z', ct: '2026-08-25T00:00:00Z' });
  await runIntegritySweep(db, [a], CTX());
  await runIntegritySweep(db, [task({ due: '2026-09-06T12:30:00Z', ct: '2026-08-25T00:00:00Z' })], CTX({ sweepId: 's2' }));
  const id = [...db.events.values()].find((e) => e.eventType === 'date_shift').id;

  // The person explains it.
  db.events.set(id, { ...db.events.get(id), reasonCode: 'client_delay', reasonGivenAt: 'when' });

  // The same sweep runs again — a retry, a resumed offset, a re-triggered pass.
  await runIntegritySweep(db, [task({ due: '2026-09-06T12:30:00Z', ct: '2026-08-25T00:00:00Z' })], CTX({ sweepId: 's3' }));
  const shifts = [...db.events.values()].filter((e) => e.eventType === 'date_shift');
  ok('a replayed shift does not become a second mark', shifts.length === 1);
  // If the upsert overwrote instead of ignoring, this is where somebody's explanation
  // would silently disappear and their score would jump from -1 back to -8.
  ok("and the person's stored reason SURVIVES the replay", shifts[0].reasonGivenAt === 'when');
  ok('the reason code survives too', shifts[0].reasonCode === 'client_delay');
}

console.log('\n=== zero-log close reads OUR timer store ===');
{
  const db = mockStore();
  const open = task({ due: '2026-08-30T12:30:00Z', ct: '2026-08-25T00:00:00Z' });
  await runIntegritySweep(db, [open], CTX());
  // Time tracked in the timer, none in Zoho. Closing must NOT be a zero-log close.
  db.timeBlocks.push({ taskId: 'T1', minutes: 90 });
  await runIntegritySweep(db, [task({ ...open, closed: true, st: 'Completed' })], CTX({ sweepId: 's2' }));
  ok('time tracked only in our timer prevents a zero-log mark',
     ![...db.events.values()].some((e) => e.eventType === 'zero_log_close'));
}
{
  const db = mockStore();
  const open = task({ due: '2026-08-30T12:30:00Z', ct: '2026-08-25T00:00:00Z' });
  await runIntegritySweep(db, [open], CTX());
  await runIntegritySweep(db, [task({ ...open, closed: true, st: 'Completed' })], CTX({ sweepId: 's2' }));
  ok('genuinely no time anywhere DOES mark a zero-log close',
     [...db.events.values()].some((e) => e.eventType === 'zero_log_close'));
}
{
  // The timer read FAILS. Unknown must not become an accusation on someone's record.
  const db = mockStore({ failTimerRead: true });
  const open = task({ due: '2026-08-30T12:30:00Z', ct: '2026-08-25T00:00:00Z' });
  await runIntegritySweep(db, [open], CTX());
  const res = await runIntegritySweep(db, [task({ ...open, closed: true, st: 'Completed' })], CTX({ sweepId: 's2' }));
  ok('an unreadable timer store skips the check rather than guessing',
     ![...db.events.values()].some((e) => e.eventType === 'zero_log_close'));
  ok('and it is reported, not swallowed', res.timerUnknown === true);
}

console.log('\n=== co-owners each get a stored row ===');
{
  const db = mockStore();
  const shared = task({
    ct: '2026-08-25T00:00:00Z',
    owners: [{ z: '101', e: 'a@x.com', n: 'A' }, { z: '202', e: 'b@x.com', n: 'B' }],
  });
  await runIntegritySweep(db, [shared], CTX());
  const rows = [...db.events.values()].filter((e) => e.eventType === 'unscheduled');
  ok('two owners -> two stored rows, never collapsed to one', rows.length === 2);
  ok('both are stored flagged shared', rows.every((r) => r.shared === true));
  ok('each row carries its own owner', new Set(rows.map((r) => r.ownerZpuid)).size === 2);
  ok('and each has its own open key, so neither blocks the other',
     new Set(rows.map((r) => r.openKey)).size === 2);
}

console.log('\n=== a vanished task keeps its history and stops penalising ===');
{
  const db = mockStore();
  const overdue = task({ due: '2026-08-18T12:30:00Z', ct: '2026-08-01T00:00:00Z' });
  await runIntegritySweep(db, [overdue], CTX());                    // establishes the snapshot
  await runIntegritySweep(db, [overdue], CTX({ sweepId: 's2' }));   // opens the overdue episode
  // The task leaves the board. Final pass over a complete set.
  await runIntegritySweep(db, [], CTX({ sweepId: 's3', complete: true, presentTaskIds: [] }));
  const row = [...db.events.values()].find((e) => e.eventType === 'silent_overdue');
  ok('the mark is NOT deleted — it stays as history', !!row);
  ok('it is stored closed', row.resolvedAt !== null);
  ok("and closed with the system's own reason, not the person's", row.closureReason === 'task_removed');
  ok('the open key is released', row.openKey === null);
}
{
  // THE COMPLETENESS FLOOR. A truncated set must not mass-close the firm's live marks.
  const db = mockStore();
  const many = Array.from({ length: 20 }, (_, i) =>
    task({ id: `T${i}`, due: '2026-08-18T12:30:00Z', ct: '2026-08-01T00:00:00Z' }));
  await runIntegritySweep(db, many, CTX());                      // snapshots only
  await runIntegritySweep(db, many, CTX({ sweepId: 's1b' }));    // now the marks open
  const openBefore = [...db.events.values()].filter((e) => e.resolvedAt === null).length;
  ok('twenty overdue tasks produce twenty open marks', openBefore === 20);

  // Now a "complete" pass that only knows about two of them.
  const res = await runIntegritySweep(db, [], CTX({
    sweepId: 's2', complete: true, presentTaskIds: ['T0', 'T1'],
  }));
  ok('the close pass is SKIPPED below the floor', res.disappearSkipped?.reason === 'floor');
  ok('and nothing was closed', [...db.events.values()].filter((e) => e.resolvedAt === null).length === openBefore);
  ok('the numbers behind the refusal are reported',
     res.disappearSkipped.known === 20 && res.disappearSkipped.present === 2);
}
{
  // A returning task must not get a reset overdue clock.
  const db = mockStore();
  const overdue = task({ due: '2026-08-18T12:30:00Z', ct: '2026-08-01T00:00:00Z' });
  await runIntegritySweep(db, [overdue], CTX({ nowIso: '2026-07-01T00:00:00.000Z' }));
  await runIntegritySweep(db, [overdue], CTX({ sweepId: 's1b', nowIso: '2026-07-01T00:00:00.000Z' }));
  const originalOpened = [...db.events.values()].find((e) => e.eventType === 'silent_overdue').openedAt;
  await runIntegritySweep(db, [], CTX({ sweepId: 's2', complete: true, presentTaskIds: [] }));
  // It comes back — it was only missing from one bad sweep.
  await runIntegritySweep(db, [overdue], CTX({ sweepId: 's3', nowIso: '2026-08-26T06:00:00.000Z' }));
  const reopened = [...db.events.values()].filter((e) => e.resolvedAt === null);
  ok('a returning task reopens a mark', reopened.length === 1);
  ok('and it INHERITS the original openedAt — a glitch cannot reset the clock',
     String(reopened[0].openedAt) === String(originalOpened));
}

console.log('\n=== the delta-only write ===');
{
  const db = mockStore();
  const t = task({ due: '2026-08-30T12:30:00Z', ct: '2026-08-25T00:00:00Z' });
  const first = await runIntegritySweep(db, [t], CTX());
  ok('the first sweep writes the snapshot', first.snapshots === 1);
  const second = await runIntegritySweep(db, [t], CTX({ sweepId: 's2' }));
  // ~6,800 rows rewritten on every quiet sweep is what makes the pass unaffordable.
  ok('an unchanged task is NOT rewritten', second.snapshots === 0);
  const third = await runIntegritySweep(db, [{ ...t, pc: 40 }], CTX({ sweepId: 's3' }));
  ok('a real change IS written', third.snapshots === 1);
  ok('and the change is what comes back out', db.snapshots.get('T1').completionPct === 40);
}

console.log('\n=== the lease ===');
{
  const db = mockStore();
  await runIntegritySweep(db, [task()], CTX({ sweepId: 'holder-1' }));
  // Released on the way out, so the next pass is not locked out.
  const res = await runIntegritySweep(db, [task()], CTX({ sweepId: 'holder-2' }));
  ok('the lease is released, so a later sweep is not blocked', !res.skipped);
}
{
  const db = mockStore();
  db.syncLease.upsert({
    where: { name: 'integrity' },
    create: { name: 'integrity', holder: 'someone-else', acquiredAt: new Date(), expiresAt: new Date('2099-01-01') },
    update: { holder: 'someone-else' },
  });
  const res = await runIntegritySweep(db, [task()], CTX({ sweepId: 'me' }));
  ok('a held, unexpired lease makes another sweep stand down', res.skipped === 'leased');
  ok('and it says who holds it', res.by === 'someone-else');
  ok('no marks were written by the sweep that stood down', db.events.size === 0);
}

// The regression that took the first live pass down: an upsert Prisma could not compile to
// one statement became an interactive transaction, and this adapter rejects every one.
console.log('\n=== no write shape may need a transaction ===');
{
  const { readFileSync } = await import('node:fs');
  // Comments stripped: this file explains the ban at length, and a grep over raw text would
  // match its own explanation.
  const code = readFileSync('lib/integrity-sweep.ts', 'utf8').split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  // What is actually allowed on this adapter, verified against the live database:
  //   create, update (by unique), upsert with a NON-EMPTY update, deleteMany,
  //   findMany/findFirst/count/groupBy, $executeRaw   -> single statements, fine
  //   updateMany, createMany, upsert with `update: {}` -> Prisma opens a transaction, refused
  ok('no updateMany or createMany in the sweep',
     !/\.(updateMany|createMany)\s*\(/.test(code));
  ok('no empty-update upsert — that is the form that opens a transaction',
     !/update:\s*\{\s*\}/.test(code));
  ok('the event write updates ONLY sweepId on conflict, so a stored reason survives a replay',
     /update:\s*\{\s*sweepId\s*\}/.test(code));
  ok('set updates go through raw SQL', /\$executeRaw/.test(code));
  ok('and they keep their scoping in the WHERE, not just the id',
     /WHERE "taskId" = \$\{/.test(code) && /"ownerZpuid" = \$\{/.test(code));
  ok('the lease is only released by the holder that took it',
     /holder = \$\{sweepId\}/.test(code));
}

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
