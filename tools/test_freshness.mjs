// The board must never silently show frozen data — and must not cry wolf during a
// healthy cycle, or people learn to ignore it. Locks both halves of lib/freshness.ts.
// Time is injected, so the 4.5-hour threshold is asserted in milliseconds, not hours.
import {
  freshnessInfo, freshnessDisplay,
  BOARD_FRESH_MS, BOARD_STALE_MS, REBUILD_GRACE_MS, BOARD_REFRESH_TRIGGER_MS,
  SWEEP_CADENCE_MS, SWEEP_DURATION_MS,
} from '../lib/freshness.ts';

let pass = 0, fail = 0;
function ok(desc, cond) {
  if (cond) { pass++; console.log(`  PASS  ${desc}`); }
  else { fail++; console.log(`  FAIL  ${desc}`); }
}
const NOW = 1_700_000_000_000;
const agoMin = m => NOW - m * 60_000;

console.log('=== Levels by age ===');
ok('just built -> fresh',              freshnessInfo(agoMin(0), NOW).level === 'fresh');
ok('30m -> fresh',                     freshnessInfo(agoMin(30), NOW).level === 'fresh');
// The bug v27.55 fixed: a threshold below the sweep cadence fires every healthy cycle.
// Stated against the cadence, not a literal — this assertion used to say "130m is a
// healthy cycle", which was true at a 2-hour cadence and quietly became false at 30
// minutes. A test that hard-codes a number the system derives cannot notice the system
// moved.
ok('a full healthy cycle -> still fresh, no false alarm',
   freshnessInfo(NOW - (SWEEP_CADENCE_MS + SWEEP_DURATION_MS), NOW).level === 'fresh');
// Well past healthy, but not yet alarming: amber with no banner is the honest middle.
ok('twice a healthy cycle -> aging, still no banner',
   freshnessDisplay(NOW - 2 * (SWEEP_CADENCE_MS + SWEEP_DURATION_MS), null, true, NOW).banner === null);
ok('just under BOARD_FRESH_MS -> fresh',
   freshnessInfo(NOW - (BOARD_FRESH_MS - 1), NOW).level === 'fresh');
ok('just over BOARD_FRESH_MS -> aging',
   freshnessInfo(NOW - (BOARD_FRESH_MS + 1), NOW).level === 'aging');
ok('just under BOARD_STALE_MS -> aging',
   freshnessInfo(NOW - (BOARD_STALE_MS - 1), NOW).level === 'aging');
ok('just over BOARD_STALE_MS -> stale',
   freshnessInfo(NOW - (BOARD_STALE_MS + 1), NOW).level === 'stale');
ok('no build time -> unknown',         freshnessInfo(null, NOW).level === 'unknown');
ok('thresholds are ordered above the sweep cadence', BOARD_FRESH_MS < BOARD_STALE_MS);

// THE CADENCE COUPLING. These four assertions are the reason SWEEP_CADENCE_MS exists as
// a constant instead of a number in a comment. The thresholds were tuned for a 2-hour
// cron; when the cron moved to 30 minutes nothing here failed, and the stale alarm sat at
// 4.5 hours — nine missed sweeps before the board admitted anything was wrong. Relative
// assertions could not catch it because every one of them was relative to the very
// constants that were wrong.
const healthyMax = SWEEP_CADENCE_MS + SWEEP_DURATION_MS;   // oldest a healthy board gets
ok('green covers a full healthy cycle', BOARD_FRESH_MS > healthyMax);
ok('self-heal cannot fire on healthy data', BOARD_REFRESH_TRIGGER_MS > healthyMax);
// Two missed sweeps must be enough to raise the alarm. The old 270min against a 42min
// healthy cycle needed six.
ok('the alarm fires within ~3 missed cycles', BOARD_STALE_MS < 4 * healthyMax);
ok('but never on one late cycle', BOARD_STALE_MS > 2 * healthyMax);

console.log('\n=== Self-heal trigger (AppShell kicks a background sweep) ===');
// The trigger must sit BELOW the alarm, not with it. That ordering is the whole point of
// the v27.55 split: fix the staleness quietly while the board still reads green, and let
// the banner speak only once a scheduled sweep has clearly been missed. If someone raises
// the trigger above BOARD_FRESH_MS, the board starts warning before it self-heals — the
// cry-wolf bug, back again from the other direction.
ok('self-heal fires before the pill even turns amber',
   BOARD_REFRESH_TRIGGER_MS < BOARD_FRESH_MS);
ok('a board past the trigger still reads fresh, so the refresh is silent',
   freshnessInfo(NOW - (BOARD_REFRESH_TRIGGER_MS + 1), NOW).level === 'fresh');
ok('and it raises no banner to interrupt anyone',
   freshnessDisplay(NOW - (BOARD_REFRESH_TRIGGER_MS + 1), null, true, NOW).banner === null);
// The banner promises a partner-triggered refresh; the trigger is what keeps that true.
// Both halves are asserted here so removing either one fails a test rather than quietly
// turning the sentence into a lie. See docs/BLOCKAGE_REGISTER.md B12.
ok('a stale board is past the trigger, so the promised refresh is reachable',
   BOARD_STALE_MS > BOARD_REFRESH_TRIGGER_MS);

console.log('\n=== Phrasing ===');
ok('under a minute reads "just now"',  freshnessInfo(agoMin(0), NOW).txt === 'updated just now');
ok('minutes',                          freshnessInfo(agoMin(12), NOW).txt === 'updated 12m ago');
ok('hours',                            freshnessInfo(agoMin(180), NOW).txt === 'updated 3h ago');

console.log('\n=== Pill and banner agree (the v27.55 contradiction) ===');
const freshD = freshnessDisplay(agoMin(10), null, true, NOW);
ok('fresh: green dot, no banner',      freshD.dot === '' && freshD.banner === null);
const agingD = freshnessDisplay(NOW - (BOARD_FRESH_MS + 1000), null, true, NOW);
ok('aging: amber dot, still no banner', agingD.dot === 'yellow' && agingD.banner === null);
const staleD = freshnessDisplay(NOW - (BOARD_STALE_MS + 1000), null, true, NOW);
ok('stale: red dot AND a banner',      staleD.dot === 'red' && staleD.banner?.kind === 'stale');
ok('stale pill never claims freshness', !/just now/.test(staleD.pillText));

console.log('\n=== Rebuild grace: calm first, then escalate ===');
const during = freshnessDisplay(null, NOW - (REBUILD_GRACE_MS - 1000), false, NOW);
ok('inside grace -> calm "Refreshing…"', during.pillText === 'Refreshing…' && during.banner?.kind === 'refreshing');
const after = freshnessDisplay(null, NOW - (REBUILD_GRACE_MS + 1000), false, NOW);
ok('past grace -> escalates',            after.pillText === 'sync may be stuck' && after.dot === 'red');
ok('a never-landing sweep is never silent', after.banner !== null);

console.log('\n=== Wording by role ===');
ok('partner is told they can refresh',
   /partner opens the board/.test(freshnessDisplay(NOW - (BOARD_STALE_MS + 1000), null, true, NOW).banner.text));
ok('a member is not told to do something they cannot',
   !/partner opens the board/.test(freshnessDisplay(NOW - (BOARD_STALE_MS + 1000), null, false, NOW).banner.text));

// -- /api/health must judge the SNAPSHOT, not only Zoho reachability ----------
//
// The gap this guards, observed live on 26 Aug 2026: health reported "STALE ... 141 minutes",
// climbing, while a sweep was reading 158 pages and 6,816 tasks perfectly -- because
// last_data_ok was written only by the per-request board reads and never by the sweep. The
// mirror-image failure is the one that matters more: the sweep chain died, the board sat two
// hours stale, and health said nothing at all.
//
// A grep, because the two facts must stay two facts. The threshold is asserted against
// BOARD_STALE_MS so health and the banner can never disagree about what "stale" means.
console.log('\n=== /api/health watches the snapshot too ===');
{
  const { readFileSync } = await import('node:fs');
  const health = readFileSync('app/api/health/route.ts', 'utf8');
  const sweep = readFileSync('app/api/roster-tasks/route.ts', 'utf8');
  const cache = readFileSync('lib/cache.ts', 'utf8');

  ok('the keys are shared, not re-declared per route',
     /ROSTER_BUILT_KEY/.test(cache) && /LAST_DATA_OK_KEY/.test(cache));
  ok('the SWEEP stamps last_data_ok -- it is the main Zoho reader',
     /kvPut\(LAST_DATA_OK_KEY/.test(sweep));
  ok('and only when it actually read rows, never on an empty chunk',
     /scanned > 0\) await kvPut\(LAST_DATA_OK_KEY/.test(sweep));
  ok('health reads the snapshot build time', /ROSTER_BUILT_KEY/.test(health));
  ok('the snapshot threshold comes from BOARD_STALE_MS, so it cannot drift from the banner',
     /BOARD_STALE_MS \/ 60000/.test(health));
  ok('a stale snapshot fails the endpoint, not just the copy', /!snapshotStale/.test(health));
  ok('the two conditions have DIFFERENT verdicts -- the fix is in a different place',
     /STALE BOARD/.test(health) && /Warm task index workflow/.test(health));
  ok('a never-built snapshot is not called stale (first deploy, or a shape change)',
     /snapshotAgeMin !== null && snapshotAgeMin > SNAPSHOT_STALE_AFTER_MIN/.test(health));
  ok('the age is reported, not just the boolean', /snapshot_age_minutes/.test(health));
}

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
