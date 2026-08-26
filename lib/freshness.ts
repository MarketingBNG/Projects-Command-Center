// How old is the board, and should we say so? Port of freshnessInfo() / updateFreshness()
// from public/index.html:5364-5426 (v27.51, corrected in v27.55, calmed in v27.56).
//
// This exists because of the founding failure: the sweep can die, or the Zoho token
// refresh can silently fail, and the board goes on rendering FROZEN data with no error
// at all. 78 days of that happened once. A stale-but-200 board is worse than an outage
// in an accounting context, because nobody goes looking.
//
// Pure and time-injectable so tools/test_freshness.mjs can assert the thresholds without
// waiting hours.

// ── These four numbers are one system, and the cron is part of it ─────────────
//
// Every threshold below is a multiple of how often the sweep actually runs. That makes
// the cron schedule in .github/workflows/warm-index.yml load-bearing HERE, which is not
// obvious from either file — so the cadence is stated as a constant and the ordering is
// asserted in tools/test_freshness.mjs. Change the cron without changing this and the
// test fails, which is the point: the thresholds were tuned for a 2-hour cadence and
// silently left behind when the cron moved to 30 minutes, leaving the alarm at 4.5 hours
// — nine missed sweeps before anyone was told. The founding incident of this project is
// stale data rendering perfectly, so an alarm that no longer matches the cadence is the
// specific failure this file exists to prevent.

/**
 * The cron cadence in .github/workflows/warm-index.yml. Keep the two in step.
 *
 * This is the DAYTIME cadence (20 min), not the overnight one (60 min), because these
 * thresholds exist to decide whether to alarm a person looking at the board — and nobody is
 * looking at 03:00. Using the night figure would push the alarm out past two hours for
 * everyone, which is the opposite of what the split is for.
 *
 * WHY IT IS 20 AND NOT 30. Measured over 20 consecutive runs on 26 Aug 2026, GitHub delivered a
 * two-per-hour schedule at a MEDIAN gap of 52 minutes and a mean of 48 — an effective 1.26 runs
 * per hour against a target of 2. Every run landed at an odd minute and never at :00 or :30,
 * which is queueing delay, and whole slots were being dropped. A scheduled cadence is a
 * request, not a promise, so the schedule now asks for three an hour during working hours to
 * receive roughly two.
 */
export const SWEEP_CADENCE_MS = 20 * 60 * 1000;
/** How long a full 158-page sweep takes end to end, measured 24 Aug 2026. */
export const SWEEP_DURATION_MS = 12 * 60 * 1000;

/**
 * Past this age, a partner opening the board kicks a background refresh (self-healing).
 *
 * 40 min, down from 60. This is the lever that actually keeps the board fresh, because it
 * fires exactly when someone cares — and it costs nothing when nobody is looking, which is
 * the opposite trade to paying a scheduler to run all night.
 *
 * It still cannot fire on healthy data: a healthy daytime cycle tops out at
 * SWEEP_CADENCE_MS + SWEEP_DURATION_MS = 32 min, so there is an 8-minute margin before this
 * can trip. tools/test_freshness.mjs asserts that ordering rather than trusting this comment.
 */
export const BOARD_REFRESH_TRIGGER_MS = 40 * 60 * 1000;
/** Pill stays green inside one normal cycle: 20m cadence + ~12m sweep + slack. */
export const BOARD_FRESH_MS = 50 * 60 * 1000;
/**
 * Amber→red + banner ONLY once scheduled sweeps are clearly being missed (~3 cycles).
 *
 * Came DOWN from 135 with the cadence, and that is the point of tying these together: a
 * faster cadence means a missed sweep is detectable sooner, so an alarm left at the old
 * number would have been three and a half missed cycles instead of two. The test asserts the
 * ordering against SWEEP_CADENCE_MS rather than against a remembered figure — which is how
 * the 4.5-hour alarm survived a cadence change once before.
 *
 * The overnight cadence is deliberately slower than this threshold implies, so a board first
 * opened in the morning can legitimately show the banner for the ~14 minutes it takes the
 * self-heal to finish. That is honest: it WAS stale.
 */
export const BOARD_STALE_MS = 120 * 60 * 1000;
/** While a snapshot has no build time yet, stay calm this long before warning. */
export const REBUILD_GRACE_MS = 15 * 60 * 1000;

// v27.55 fix 1: one BOARD_STALE_MS of 90min used to drive BOTH the refresh trigger and
// the visual alarm. With the sweep cadence of the time the data legitimately reached ~2h
// old every healthy cycle, so the board called itself stale for ~30min of every cycle. A
// warning that fires on healthy data teaches people to ignore warnings, so the numbers
// above are separate and the alarm sits above the cadence — which is why they all have to
// move together when the cadence does.

export type FreshnessLevel = 'fresh' | 'aging' | 'stale' | 'unknown';

export interface Freshness {
  /** Human phrase for the pill: "updated 12m ago". */
  txt: string;
  level: FreshnessLevel;
  ageMs: number;
  min: number;
}

/** `builtMs` is when the SWEEP built the snapshot — never when the browser fetched it. */
export function freshnessInfo(builtMs: number | null, now: number = Date.now()): Freshness {
  if (!builtMs) return { txt: "hasn't synced yet", level: 'unknown', ageMs: Infinity, min: Infinity };
  const ageMs = now - builtMs;
  const min = Math.round(ageMs / 60000);
  const txt = min < 1 ? 'updated just now'
    : min < 60 ? `updated ${min}m ago`
      : `updated ${Math.round(min / 60)}h ago`;
  const level: FreshnessLevel = ageMs < BOARD_FRESH_MS ? 'fresh'
    : ageMs < BOARD_STALE_MS ? 'aging' : 'stale';
  return { txt, level, ageMs, min };
}

export interface FreshnessDisplay {
  pillText: string;
  /** Class for the pill dot: '' (green), 'yellow', 'red'. */
  dot: '' | 'yellow' | 'red';
  banner: null | { kind: 'refreshing' | 'stale'; text: string };
}

/**
 * Everything the topbar and banner render, from one source.
 *
 * v27.55 fix 2 \u2014 one honest clock. The green "Synced HH:MM" pill used to show the
 * BROWSER's fetch time and turned green on every pull of a cached copy regardless of its
 * age, so it sat above a "hasn't synced yet" banner and flatly contradicted it. Both now
 * derive from the same build time and cannot disagree.
 *
 * `unknownSince` is when we first saw a snapshot with no build time \u2014 almost always a
 * rebuild in flight, so it reads as a calm "Refreshing\u2026" until REBUILD_GRACE_MS passes.
 * A sweep that never lands still has to surface, so it escalates after that.
 */
export function freshnessDisplay(
  builtMs: number | null,
  unknownSince: number | null,
  isFullAccess: boolean,
  now: number = Date.now(),
): FreshnessDisplay {
  const f = freshnessInfo(builtMs, now);

  if (f.level === 'unknown') {
    const refreshing = unknownSince !== null && (now - unknownSince) < REBUILD_GRACE_MS;
    return {
      pillText: refreshing ? 'Refreshing…' : 'sync may be stuck',
      dot: refreshing ? 'yellow' : 'red',
      banner: {
        kind: refreshing ? 'refreshing' : 'stale',
        text: refreshing
          ? 'Refreshing task data — showing the last saved copy meanwhile.'
          : "Task data hasn't finished syncing — the last refresh may not have completed.",
      },
    };
  }

  if (f.level === 'stale') {
    return {
      pillText: f.txt,
      dot: 'red',
      banner: {
        kind: 'stale',
        text: `Task data may be out of date — last synced ${f.txt.replace('updated ', '')}.`
          + (isFullAccess
            ? ' It refreshes when a partner opens the board or on the scheduled sync.'
            : ' It refreshes on the scheduled sync.'),
      },
    };
  }

  return { pillText: f.txt, dot: f.level === 'aging' ? 'yellow' : '', banner: null };
}
