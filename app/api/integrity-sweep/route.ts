// The integrity pass. Port of /api/integrity-sweep (public/_worker.js, v30).
//
// Deliberately NOT on a schedule. Nothing runs until this is called, so the whole feature is
// dormant on deploy and a partner decides when the first marks are written. There is no cron
// entry for it anywhere in this repo, and that is the design, not an omission.
//
// Paged: ?offset= and ?chunk=, because a 6,800-task pass does not fit one serverless
// invocation. Every write is idempotent, so re-running any offset is safe — which is also
// what makes the "resume from this offset" advice in the error path true rather than hopeful.
//
// Reads the cached roster sweep and writes only our own store. Zoho is READ-ONLY throughout.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { kvGet } from '@/lib/redis';
import { ROSTER_TASKS_KEY } from '@/lib/cache';
import { isFullAccess } from '@/lib/roles';
import { toIstDate } from '@/lib/integrity';
import { runIntegritySweep } from '@/lib/integrity-sweep';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/** The shared key the scheduled job would use, if one is ever scheduled. */
function isKeyedCaller(request: NextRequest): boolean {
  const secret = (process.env.CRON_SECRET || '').trim();
  if (!secret) return false;
  const header = request.headers.get('authorization') || '';
  return header === `Bearer ${secret}` || request.headers.get('x-cron-key') === secret;
}

export async function GET(request: NextRequest) {
  const db = prisma();
  if (!db) return json({ error: 'NO_DB', message: 'The integrity store is not connected — see /api/health.' }, 503);

  const url = new URL(request.url);
  const keyed = isKeyedCaller(request);
  const session = keyed ? null : await getSession();
  const senior = !!session?.user && isFullAccess(session.user.role);

  // A partner or controller, or the keyed job. Nobody else: this writes the marks that
  // everyone's score is computed from.
  if (!keyed && !senior) {
    return json({
      error: 'FORBIDDEN',
      message: 'Only a partner or controller, or the scheduled job, may run the integrity pass.',
    }, 403);
  }

  const cached = await kvGet(ROSTER_TASKS_KEY);
  let parsed: { ready?: boolean; tasks?: Record<string, any>[]; built?: string } | null = null;
  try { parsed = cached ? JSON.parse(cached) : null; } catch { parsed = null; }
  if (!parsed?.ready || !Array.isArray(parsed.tasks)) {
    return json({
      error: 'NO_COMPLETE_SWEEP',
      message: 'No complete roster sweep is cached yet. Run /api/roster-tasks?sweep=1 to completion first.',
    }, 503);
  }

  // THE SHAPE GUARD, and it is not optional.
  //
  // This version added completed_on and department to the swept record. Between a deploy and
  // the re-sweep that captures them, the cache can still hold the old shape — and running
  // against that would freeze every baselineSource as 'observed_at_golive' PERMANENTLY,
  // because a baseline is frozen once and never recomputed, as well as firing false
  // `unscheduled` marks on tasks whose dates it simply cannot see. Refuse rather than
  // silently mislabel every task in the firm.
  const sample = (parsed.tasks || []).slice(0, 50);
  if (sample.length && !sample.some((t) => 'co' in t && 'dept' in t)) {
    return json({
      error: 'SWEEP_SHAPE_STALE',
      message: 'The cached task list predates this version (no completed_on/department). '
        + 'Run /api/roster-tasks?sweep=1&restart=1 to completion FIRST, then re-run this — '
        + 'running now would permanently mislabel every task baseline.',
    }, 503);
  }

  const tasks = parsed.tasks;
  const total = tasks.length;
  const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0);
  // 100 by default, not 1000. The handover brief is explicit that ~100 tasks per request is
  // what the live 6,852-task build actually sustained and that 500 was already too many, so
  // the default matches the measurement rather than the old worker's optimism. The ceiling is
  // kept high for a supervised caller who knows the set is small.
  const chunk = Math.min(2000, Math.max(1, parseInt(url.searchParams.get('chunk') || '100', 10) || 100));
  const nowIso = new Date().toISOString();
  const todayIst = toIstDate(nowIso)!;

  // ?rebuild=1 — clear the marks so the pass regenerates them from scratch.
  //
  // Needed when a stored FIELD changes meaning: `backlog` became a column only after the first
  // build, so rows written before it exist with backlog=false and would keep scoring a
  // pre-go-live backlog as this week's behaviour. Senior-only and explicit, because it
  // DISCARDS flag history including any reasons people have already given — appropriate only
  // while the data is young. Snapshots are untouched; they are idempotent and rebuild anyway.
  let rebuilt: { cleared: number; reasonsLost: number } | null = null;
  if (url.searchParams.get('rebuild') === '1' && offset === 0) {
    if (!senior) {
      return json({ error: 'FORBIDDEN', message: 'Only a partner or controller may rebuild the flag history.' }, 403);
    }
    const before = await db.integrityEvent.count();
    const reasonsLost = await db.integrityEvent.count({ where: { reasonGivenAt: { not: null } } });
    await db.integrityEvent.deleteMany({});
    rebuilt = { cleared: before, reasonsLost };
    console.log(`[IntegritySweep] rebuild=1 cleared ${before} events (${reasonsLost} had reasons)`);
  }

  // Stable per cached build, so every chunk of one pass shares an id and a re-run is
  // idempotent rather than opening a second episode for the same condition.
  const sweepId = String(parsed.built || nowIso);
  const slice = tasks.slice(offset, offset + chunk);

  let res;
  try {
    res = await runIntegritySweep(db, slice, { todayIst, nowIso, sweepId, complete: false });
  } catch (e) {
    // Detail to the log, not the wire: this is the one place a raw driver string could reach
    // a caller. Resuming from this offset is safe because every write is idempotent.
    console.error('[IntegritySweep] chunk failed at offset', offset, (e as Error).message);
    return json({
      error: 'CHUNK_FAILED', offset,
      message: 'The chunk failed; see the server logs. Re-run from this offset — the writes are idempotent.',
    }, 500);
  }

  const nextOffset = offset + chunk;
  // A chunk the core SKIPPED (a concurrent run held the lease) did no work, so this run must
  // not claim completion — that would report success over silently unprocessed tasks.
  const skipped = !!res?.skipped;
  const done = nextOffset >= total && !skipped;

  let disappear = null;
  // Three guards on the close-marks step: a non-empty set, real work done on THIS call (so a
  // huge ?offset= cannot fire the close pass alone on a zero-work request), and the core's own
  // completeness floor.
  if (done && total > 0 && slice.length > 0) {
    try {
      disappear = await runIntegritySweep(db, [], {
        todayIst, nowIso, sweepId, complete: true,
        presentTaskIds: tasks.map((t) => String(t.id)),
        force: url.searchParams.get('force') === '1',
      });
    } catch (e) {
      console.error('[IntegritySweep] disappear pass failed', (e as Error).message);
      return json({
        error: 'DISAPPEAR_FAILED',
        message: 'The disappear pass failed; see the server logs. Snapshots for this run are already written.',
        chunkResult: res,
      }, 500);
    }
  }

  return json({
    ok: true, offset, chunk, total, done, rebuilt,
    nextOffset: done ? null : Math.min(nextOffset, total),
    result: res, disappear,
    // Said out loud rather than buried: if the timer store could not be read, zero-log closes
    // were SKIPPED this pass, not evaluated and cleared.
    note: res?.timerUnknown
      ? 'The timer store could not be read, so zero-log closes were skipped this pass rather than guessed.'
      : undefined,
  });
}
