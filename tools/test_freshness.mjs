// The board must never silently show frozen data — and must not cry wolf during a
// healthy cycle, or people learn to ignore it. Locks both halves of lib/freshness.ts.
// Time is injected, so the 4.5-hour threshold is asserted in milliseconds, not hours.
import {
  freshnessInfo, freshnessDisplay,
  BOARD_FRESH_MS, BOARD_STALE_MS, REBUILD_GRACE_MS,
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
// The bug v27.55 fixed: a 2h cadence made the old 90m threshold fire every cycle.
ok('130m (healthy cycle) -> still fresh, no false alarm',
   freshnessInfo(agoMin(130), NOW).level === 'fresh');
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

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
