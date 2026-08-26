// Persisting an integrity pass. Port of runIntegritySweep (public/_worker.js:1090-1230, v30).
//
// The engine in lib/integrity.ts decides WHAT happened. This decides what to record, and
// almost all of its complexity is about not lying in the four ways this can go wrong:
//
//   1. COUNTING THE SAME THING TWICE. Every row id is deterministic, so replaying a sweep
//      collapses onto the same row. This is what actually protects the numbers — the lease
//      below is advisory and two sweeps can both pass it.
//
//   2. A DUPLICATE MARK EVERY SWEEP. A task that is silently overdue for six weeks is one
//      episode, not forty-two marks. State events open once and resolve when the condition
//      clears; the openKey unique column enforces it at the database level.
//
//   3. MASS-CLOSING LIVE MARKS. When a task leaves the board its open episodes are closed
//      as 'task_removed' — kept as history, no longer penalising. But a truncated sweep
//      looks exactly like the whole firm's work vanishing, so that pass runs only on a
//      complete set AND only above a completeness floor.
//
//   4. RESETTING SOMEONE'S OVERDUE CLOCK. If a task closed as 'task_removed' comes back —
//      it was merely missing from one bad sweep — the reopened mark inherits the ORIGINAL
//      openedAt. Otherwise a glitch makes long-overdue work look newly slipped.
//
// There are no transactions (the Neon HTTP adapter rejects them — see lib/prisma.ts), which
// is exactly why every write here is idempotent on its own.

import {
  deriveActivitySignal, diffTask, eventRowId, fanOutEventsToOwners, freshBaseline,
  isStateEvent, snapshotRowFromMapped, INTEGRITY_GO_LIVE,
  type IntegrityEvent, type SnapshotRow,
} from './integrity.ts';
import type { PrismaClient } from './generated/prisma/client';

/** How long a sweep may hold the advisory lease before another may take it. */
const LEASE_MS = 10 * 60 * 1000;

/**
 * The default completeness floor for the disappear pass.
 *
 * A present set smaller than 70% of every task ever snapshotted is treated as truncated
 * rather than as a real shrink. The cost of getting this wrong in the permissive direction
 * is closing the whole firm's live marks and then reopening them on the next good run with
 * every overdue clock reset — so it fails closed.
 */
const DISAPPEAR_FLOOR = 0.7;

/** Prior snapshots fetched per query. See the note at the loop — 500 was too many live. */
const PRIOR_QUERY_IDS = 100;

export interface SweepCtx {
  nowIso: string;
  todayIst: string;
  sweepId?: string;
  goLive?: string;
  /** True only on the final call of a full pass. Gates the disappear handling. */
  complete?: boolean;
  /** The FULL id set when a build is processed in slices — see the note where it is used. */
  presentTaskIds?: string[];
  /** Supervised override for a genuine large shrink. */
  force?: boolean;
  disappearFloor?: number;
}

export interface SweepResult {
  skipped?: string;
  by?: string;
  tasks?: number;
  events?: number;
  snapshots?: number;
  disappearSkipped?: { reason: string; known: number; present: number; floor: number } | null;
  /** True when the timer store could not be read, so zero_log_close was skipped. */
  timerUnknown?: boolean;
}

/** Mapped swept tasks in, recorded marks out. */
export async function runIntegritySweep(
  db: PrismaClient | null,
  mappedTasks: Record<string, any>[],
  ctx: SweepCtx,
): Promise<SweepResult> {
  if (!db) return { skipped: 'no-db' };

  const nowIso = ctx.nowIso;
  const now = new Date(nowIso);
  const today = ctx.todayIst;
  const sweepId = ctx.sweepId || nowIso;
  const goLive = ctx.goLive || INTEGRITY_GO_LIVE;

  // 1. THE ADVISORY LEASE.
  //
  // Check-then-set is not atomic, so two sweeps can both pass this. That is tolerated on
  // purpose: what prevents double-counting is the deterministic ids below and last-write-wins
  // snapshots. The lease only stops two sweeps burning the same work.
  const lease = await db.syncLease.findUnique({ where: { name: 'integrity' } });
  if (lease && lease.expiresAt > now && lease.holder !== sweepId) {
    return { skipped: 'leased', by: lease.holder };
  }
  const expiresAt = new Date(now.getTime() + LEASE_MS);
  await db.syncLease.upsert({
    where: { name: 'integrity' },
    create: { name: 'integrity', holder: sweepId, acquiredAt: now, expiresAt },
    update: { holder: sweepId, acquiredAt: now, expiresAt },
  });

  // 2. PRIOR SNAPSHOTS, for the tasks in THIS chunk only.
  //
  // Loading the whole table made every chunk O(all tasks). It worked for the first few and
  // then blew the request budget partway through the first live 6,852-task build (observed
  // hanging around offset 1500). `prior` is only ever read as prior.get(taskId) inside the
  // loop, and the disappear pass works off the event table and presentTaskIds rather than
  // this map, so scoping it here is safe.
  //
  // 100 ids per query, not 500: the handover brief records that 500 in one request was too
  // many against the live 6,852-task set. Measured on the build that actually ran, so it wins
  // over the theoretical parameter limit.
  const wantIds = [...new Set(mappedTasks.map((m) => String(m.id)))];
  const prior = new Map<string, Record<string, any>>();
  for (let i = 0; i < wantIds.length; i += PRIOR_QUERY_IDS) {
    const slice = wantIds.slice(i, i + PRIOR_QUERY_IDS);
    if (!slice.length) continue;
    const rows = await db.taskSnapshot.findMany({ where: { taskId: { in: slice } } });
    for (const r of rows) prior.set(String(r.taskId), r as Record<string, any>);
  }

  // The present set for the disappear pass. Normally derived from the tasks passed in — but a
  // paged first build processes SLICES, so the final pass has to be handed the FULL id set,
  // or every task not in the last slice looks like it disappeared.
  const presentTaskIds = ctx.presentTaskIds
    ? new Set(ctx.presentTaskIds.map(String))
    : new Set(mappedTasks.map((m) => String(m.id)));

  // 3. OUR OWN TIMER HOURS.
  //
  // Time tracked in the Command Center timer lives in time_block, not in Zoho (write-back is
  // Phase 3), so a task closed with time tracked only here must NOT read as a zero-log close.
  // If the read FAILS, ccLoggedMin stays null — UNKNOWN — and the check is skipped rather
  // than guessed: a permanent "closed with no time logged" mark against someone who did track
  // their time is not a bug worth risking.
  let ccByTask = new Map<string, number>();
  let ccLoaded = true;
  try {
    const grouped = await db.timeBlock.groupBy({
      by: ['taskId'],
      where: { taskId: { not: null } },
      _sum: { minutes: true },
    });
    ccByTask = new Map(grouped.map((g) => [String(g.taskId), Number(g._sum.minutes) || 0]));
  } catch {
    ccLoaded = false;
  }

  // 4. CURRENTLY-OPEN EPISODES, so a condition that is still true is not re-marked.
  const openRows = await db.integrityEvent.findMany({
    where: { resolvedAt: null },
    select: { taskId: true, ownerZpuid: true, eventType: true },
  });
  const openByTask = new Map<string, { oz: string; et: string }[]>();
  for (const r of openRows) {
    const arr = openByTask.get(String(r.taskId)) || [];
    arr.push({ oz: String(r.ownerZpuid), et: r.eventType });
    openByTask.set(String(r.taskId), arr);
  }

  // 5. MARKS PREVIOUSLY CLOSED ONLY BECAUSE THE TASK VANISHED.
  //
  // If such a task comes back, the reopened mark inherits the earliest original openedAt, so
  // a bad sweep can never silently reset an overdue clock and make long-overdue work look
  // newly slipped.
  const removedAge = new Map<string, Date>();
  try {
    const rem = await db.integrityEvent.groupBy({
      by: ['taskId', 'ownerZpuid', 'eventType'],
      where: { closureReason: 'task_removed' },
      _min: { openedAt: true },
    });
    for (const r of rem) {
      if (r._min.openedAt) {
        removedAge.set(`${r.taskId}|${r.ownerZpuid}|${r.eventType}`, r._min.openedAt);
      }
    }
  } catch { /* no prior removals */ }

  const writes: Promise<unknown>[] = [];
  let eventsN = 0, snapsN = 0;

  const insertEvent = (
    id: string, curr: SnapshotRow, ev: IntegrityEvent,
    openedAt: Date, resolvedAt: Date | null, openKey: string | null,
  ) => {
    const row = {
      id,
      taskId: curr.taskId,
      ownerZpuid: String(ev.ownerZpuid || ''),
      ownerEmail: String(ev.ownerEmail || ''),
      shared: !!ev.shared,
      eventType: ev.eventType,
      severity: ev.severity ?? null,
      oldValue: ev.oldValue ?? null,
      newValue: ev.newValue ?? null,
      magnitude: ev.magnitude ?? null,
      shiftCountForTask: ev.shiftCountForTask ?? null,
      backlog: !!ev.backlog,
      taskName: curr.taskName,
      projectName: curr.projectName,
      openedAt,
      resolvedAt,
      sweepId,
      openKey,
    };
    // INSERT ... ON CONFLICT DO UPDATE, with an update that cannot do harm.
    //
    // Three shapes were tried against this adapter before this one. `upsert` with an empty
    // `update: {}` — the obvious spelling of insert-or-ignore — makes Prisma fall back to an
    // interactive TRANSACTION, which the Neon HTTP adapter rejects outright; that is what took
    // the first live pass down. `createMany({ skipDuplicates })` fails the same way. `create`
    // in a try/catch works, but costs a round trip per mark.
    //
    // So the conflict clause updates sweepId and nothing else: a truthful record of which
    // sweep last saw this mark, and it deliberately leaves every other column — above all
    // reasonGivenAt, reasonCode and reasonText — exactly as their owner left them. A replayed
    // sweep must never erase somebody's explanation.
    writes.push(db.integrityEvent.upsert({
      where: { id },
      create: row,
      update: { sweepId },
    }));
    eventsN++;
  };

  for (const m of mappedTasks) {
    const curr = snapshotRowFromMapped(m);
    const prev = (prior.get(curr.taskId) || null) as SnapshotRow | null;

    curr.ccLoggedMin = ccLoaded ? (ccByTask.get(curr.taskId) ?? 0) : null;
    curr.hadActivitySincePrev = deriveActivitySignal(prev, curr);

    const priorShiftCount = prev ? ((prev as any).shiftCount || 0) : 0;
    const detected = diffTask(prev, curr, { todayIst: today, priorShiftCount, goLive });

    const owners = (m.owners || [])
      .map((o: any) => ({ z: String(o.z), e: String(o.e || '').toLowerCase(), n: o.n || '' }))
      .filter((o: any) => o.z);
    const perOwner = fanOutEventsToOwners(detected, owners);

    const presentStates = new Set<string>();
    let sawShift = false;
    let wroteEvent = false;

    for (const ev of perOwner) {
      const oz = String(ev.ownerZpuid || '');
      if (isStateEvent(ev.eventType)) {
        presentStates.add(`${oz}|${ev.eventType}`);
        const already = (openByTask.get(curr.taskId) || []).some((o) => o.oz === oz && o.et === ev.eventType);
        if (already) continue;   // the condition was already recorded; do not mark it twice

        // Keyed on sweepId rather than the calendar day, so a same-day open → resolve →
        // reopen gets a fresh row instead of colliding with the resolved one.
        const id = `${ev.eventType}:${curr.taskId}:${oz}:${sweepId}`;
        const openedAt = removedAge.get(`${curr.taskId}|${oz}|${ev.eventType}`) || now;
        insertEvent(id, curr, ev, openedAt, null, `${curr.taskId}|${oz}|${ev.eventType}`);
        const arr = openByTask.get(curr.taskId) || [];
        arr.push({ oz, et: ev.eventType });
        openByTask.set(curr.taskId, arr);
        wroteEvent = true;
      } else {
        const id = eventRowId(ev, oz, curr.zohoLastModified);
        if (!id) continue;
        // Point events are complete the instant they happen, so they are inserted already
        // resolved and never occupy an open-episode slot.
        insertEvent(id, curr, ev, now, now, null);
        wroteEvent = true;
        if (ev.eventType === 'date_shift') sawShift = true;
      }
    }

    // Resolve open episodes for this task whose condition no longer holds, so a later
    // recurrence opens a FRESH episode: overdue → touched → overdue again is two episodes,
    // not one that never ended.
    for (const o of (openByTask.get(curr.taskId) || [])) {
      if (isStateEvent(o.et) && !presentStates.has(`${o.oz}|${o.et}`)) {
        // Raw, because updateMany is a transaction on this adapter (verified) and this is a
        // set update with no unique key to address. One statement; openKey is released in the
        // same one, since it is what reserves the open slot.
        writes.push(db.$executeRaw`
          UPDATE integrity_event SET "resolvedAt" = ${now}, "openKey" = NULL
          WHERE "taskId" = ${curr.taskId} AND "ownerZpuid" = ${o.oz}
            AND "eventType" = ${o.et} AND "resolvedAt" IS NULL`);
      }
    }

    // THE BASELINE. A frozen (non-null) baseline is kept forever; otherwise try to freeze one
    // this sweep now that the task may have a due date. Written idempotently, so a still-null
    // baseline becomes real the moment a date appears and a set one rewrites to itself.
    let baseBe = (prev as any)?.baselineEndDate ?? null;
    let baseBs = (prev as any)?.baselineSource ?? null;
    if (baseBe == null) {
      const fb = freshBaseline(curr, goLive);
      baseBe = fb.be; baseBs = fb.bs;
    }
    const newShiftCount = ((prev as any)?.shiftCount || 0) + (sawShift ? 1 : 0);

    // DELTA-ONLY WRITE. A quiet sweep must not rewrite all ~6,800 rows — the per-request
    // statement budget is the binding constraint on this whole pass. A brand-new task, any
    // event this sweep, a shift, or a first-time baseline all count as changed.
    const p = prev as any;
    const changed = !prev || wroteEvent || sawShift
      || baseBe !== (p.baselineEndDate ?? null)
      || (curr.endDate || null) !== (p.endDate ?? null)
      // Feeds on-time scoring directly; never trust last-modified to imply it.
      || (curr.completedOn || null) !== (p.completedOn ?? null)
      || curr.statusIsClosed !== (p.statusIsClosed ?? null)
      || (curr.statusName || '') !== (p.statusName ?? '')
      || (curr.zohoLastModified || null) !== (p.zohoLastModified ?? null)
      || String(curr.completionPct) !== String(p.completionPct ?? '')
      || (curr.loggedTotalHhmm || '') !== (p.loggedTotalHhmm ?? '')
      || curr.ownerZpuids !== (p.ownerZpuids ?? '');

    if (changed) {
      const row = {
        taskName: curr.taskName,
        projectName: curr.projectName,
        projectIsActive: curr.projectIsActive,
        ownerZpuids: String(curr.ownerZpuids),
        ownerEmails: String(curr.ownerEmails),
        startDate: curr.startDate,
        endDate: curr.endDate,
        statusIsClosed: curr.statusIsClosed,
        statusName: curr.statusName,
        completedOn: curr.completedOn,
        createdTime: curr.createdTime,
        zohoLastModified: curr.zohoLastModified,
        loggedTotalHhmm: curr.loggedTotalHhmm,
        completionPct: curr.completionPct,
        department: curr.department,
        baselineEndDate: baseBe,
        baselineSource: baseBs,
        shiftCount: newShiftCount,
      };
      // upsert is safe HERE because the update clause is non-empty, so Prisma compiles it to
      // a single INSERT ... ON CONFLICT DO UPDATE. (An empty update is what forces a
      // transaction — see the event write above.)
      //
      // firstSeenAt is set on create and NEVER updated: it is the only record of when the task
      // entered the system, and the baseline honesty label depends on it.
      writes.push(db.taskSnapshot.upsert({
        where: { taskId: curr.taskId },
        create: { taskId: curr.taskId, ...row },
        update: row,
      }));
      snapsN++;
    }
  }

  // 6. THE DISAPPEAR PASS.
  //
  // POLICY (Akshay, 22 Aug 2026): keep the mark on record, stop the live penalty. A task that
  // leaves the board — deleted, project archived, reassigned off the roster — has its open
  // episodes CLOSED with closureReason 'task_removed'. The row is never deleted, so it stays
  // in the person's history while dropping out of the live score. Resolutions from real work
  // leave closureReason null, which is what distinguishes the two in the history view.
  let disappearSkipped: SweepResult['disappearSkipped'] = null;
  if (ctx.complete) {
    // THE COMPLETENESS FLOOR. A truncated-but-"ready" sweep would otherwise mass-close the
    // whole firm's live marks, and reopening them on the next good run resets every overdue
    // clock. `known` counts every task ever snapshotted — counted with a COUNT, not from
    // `prior`, which is scoped to this CHUNK and would compare the whole portal against one
    // slice and skip the close every time. First-ever run (known === 0) has nothing to close.
    const known = await db.taskSnapshot.count();
    const floor = ctx.disappearFloor ?? DISAPPEAR_FLOOR;
    if (ctx.force || known === 0 || presentTaskIds.size >= Math.floor(known * floor)) {
      for (const [tid, arr] of openByTask) {
        if (presentTaskIds.has(tid)) continue;
        for (const o of arr) {
          if (!isStateEvent(o.et)) continue;
          writes.push(db.$executeRaw`
            UPDATE integrity_event
               SET "resolvedAt" = ${now}, "closureReason" = 'task_removed', "openKey" = NULL
             WHERE "taskId" = ${tid} AND "ownerZpuid" = ${o.oz}
               AND "eventType" = ${o.et} AND "resolvedAt" IS NULL`);
        }
      }
    } else {
      disappearSkipped = { reason: 'floor', known, present: presentTaskIds.size, floor };
    }
  }

  // Every write is independent and idempotent, so a partial failure leaves a
  // partly-recorded sweep that the next pass completes — there is nothing to unwind.
  for (let i = 0; i < writes.length; i += 25) {
    await Promise.all(writes.slice(i, i + 25));
  }

  // Release the lease, but only if we still hold it.
  // Raw for the same adapter reason, and the holder check has to stay in the WHERE: a sweep
  // must only release a lease it still holds, or it hands the next one a lease it never took.
  await db.$executeRaw`
    UPDATE sync_lease SET "expiresAt" = ${now}
     WHERE name = 'integrity' AND holder = ${sweepId}`;

  return {
    tasks: mappedTasks.length,
    events: eventsN,
    snapshots: snapsN,
    disappearSkipped,
    timerUnknown: !ccLoaded,
  };
}
