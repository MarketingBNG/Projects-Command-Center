// Loading one person's scorecard. Port of loadScorecard (public/_worker.js, v30 Phase C).
//
// All the I/O for a scorecard lives here so that the ASSEMBLY rules stay pure and testable in
// lib/integrity.ts. What this file adds is the four honesty guards that only a reader can
// apply, each of which exists because the alternative is a number that accuses someone of
// something untrue:
//
//   * a co-owned close counts for EVERY owner, matching the attribution rule for marks, so a
//     shared task is not credited to whichever owner happens to be listed first;
//   * someone the roster already knows cannot log time is shown NO coverage figure, because 0%
//     against a 40-hour denominator is a false accusation the roster predicted;
//   * a login email that does not match the Zoho owner email is REPORTED, because otherwise
//     every task read comes back empty and a broken identity is indistinguishable from a
//     genuinely quiet week;
//   * the working-day denominator says what it counts (weekdays, no holiday calendar), because
//     a festival week overstates capacity and understates everyone's coverage.

import {
  assembleScorecardInput, buildScorecard, workingDaysBetween,
  type IntegrityEvent, type SnapshotRow, type StandardTimeCard,
} from '@/lib/integrity';
import type { PrismaClient } from '@/lib/generated/prisma/client';

export interface ScorecardOpts {
  windowStartIso: string;
  windowEndIso: string;
  startMs: number;
  endMs: number;
  onDate: string;
  dailyCapacityMin: number;
  /** False when the roster already knows this person has no Zoho Projects user. */
  canLogTime?: boolean;
  noLogReason?: string | null;
}

export async function loadScorecard(
  db: PrismaClient, email: string, opts: ScorecardOpts,
) {
  const {
    windowStartIso, windowEndIso, startMs, endMs, onDate, dailyCapacityMin,
  } = opts;

  // Prefiltered in the database — out-of-scope rows should not enter the process at all — with
  // the exact JSON membership test below still authoritative, because `contains` alone would
  // also match a longer address that happens to contain this one.
  const closedAll = await db.taskSnapshot.findMany({
    where: {
      statusIsClosed: true,
      completedOn: { gte: windowStartIso, lt: windowEndIso },
      ownerEmails: { contains: email },
    },
  });
  const closed = closedAll.filter((s) => {
    try { return (JSON.parse(s.ownerEmails || '[]') || []).includes(email); }
    catch { return false; }
  }) as unknown as SnapshotRow[];

  // THE IDENTITY CHECK. time_block and day_plan key on the LOGIN email; task_snapshot keys on
  // the ZOHO owner email. Where those diverge for someone, every task read is empty and the
  // scorecard would say "closed nothing" — which reads as a bad week rather than a broken
  // join. Report which it is instead of letting the number imply the wrong one.
  const anyOwnedEver = await db.taskSnapshot.findFirst({
    where: { ownerEmails: { contains: email } }, select: { taskId: true },
  });
  const zohoIdentityMatched = !!anyOwnedEver;

  const blockRows = await db.timeBlock.groupBy({
    by: ['taskId'],
    where: {
      email,
      taskId: { not: null },
      startMs: { gte: BigInt(startMs), lt: BigInt(endMs) },
    },
    _sum: { minutes: true },
  });
  const minutesByTask = new Map<string, number>(
    blockRows.map((r) => [String(r.taskId), Number(r._sum.minutes) || 0]),
  );

  const planRows = await db.dayPlan.findMany({
    where: { email, day: { gte: windowStartIso.slice(0, 10), lte: windowEndIso.slice(0, 10) } },
    select: { taskId: true, etMinutes: true },
  });

  // Open marks whenever they opened, plus anything that opened inside the window. The first
  // half is what makes a still-open flag from an earlier week keep counting; the assembler
  // then reports it separately as carried-over rather than as this week's behaviour.
  const eventRows = await db.integrityEvent.findMany({
    where: {
      ownerEmail: email,
      OR: [{ resolvedAt: null }, { openedAt: { gte: new Date(windowStartIso) } }],
    },
  });
  const events = eventRows.map((e) => ({
    ...e,
    openedAt: e.openedAt.toISOString(),
    resolvedAt: e.resolvedAt ? e.resolvedAt.toISOString() : null,
    reasonGivenAt: e.reasonGivenAt ? e.reasonGivenAt.toISOString() : null,
  })) as unknown as IntegrityEvent[];

  const stCards = await db.standardTime.findMany({
    where: {
      effectiveFrom: { lte: onDate },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: onDate } }],
    },
  }) as unknown as StandardTimeCard[];

  const workingDays = workingDaysBetween(startMs, endMs);
  const { input, meta } = assembleScorecardInput(
    closed, minutesByTask, planRows, events, stCards,
    { windowStartIso, windowEndIso, workingDays, dailyCapacityMin, onDate },
  );

  const scorecard = buildScorecard(input) as ReturnType<typeof buildScorecard>
    & { coverageExcludedReason?: string };

  // COVERAGE IS NULL UNTIL ANYONE IS TRACKING AT ALL.
  //
  // The engine computes coverage whenever capacity > 0, so with no time blocks it returns a
  // measured 0% — and on a scorecard where every other pillar honestly reads "—", that 0 was
  // the only number on the screen. It reads as an accusation, on a week where the timer had
  // only just shipped and nobody had been asked to use it yet. That is the brief's own rule
  // ("a number that cannot be worked out shows as —, never as 0") failing in the one place the
  // engine could not see it, because from inside the arithmetic 0 and 0 are the same.
  //
  // The distinction that makes it honest: if the store holds NO blocks for ANYONE in this
  // window, the feature is not in use and there is nothing to report. If colleagues are
  // tracking and this person is not, their 0% is a real measurement and stands.
  if (minutesByTask.size === 0) {
    const anyoneTracking = await db.timeBlock.findFirst({
      where: { startMs: { gte: BigInt(startMs), lt: BigInt(endMs) } },
      select: { id: true },
    });
    if (!anyoneTracking) {
      scorecard.timesheetCoveragePct = null;
      scorecard.coverageExcludedReason = 'No time has been tracked by anyone yet, so there is nothing to measure against.';
    }
  }

  // The firm already knows this person cannot log time. Publishing a coverage percentage
  // against a full-capacity denominator would read as "logged nothing" when the truth is "not
  // expected to" — so the pillar is withheld and the reason is given.
  if (opts.canLogTime === false) {
    scorecard.timesheetCoveragePct = null;
    scorecard.coverageExcludedReason = opts.noLogReason || 'Not set up to log time';
  }

  return {
    scorecard,
    meta: {
      ...meta,
      working_days: workingDays,
      daily_capacity_min: dailyCapacityMin,
      zoho_identity_matched: zohoIdentityMatched,
      working_days_basis: 'weekdays_ist_no_holiday_calendar',
    },
  };
}
