// Guards the "[object Object]" class of bug.
//
// v27.13 rendered `${t.logHours} logged` where log_hours was an object, producing
// "[object Object] logged" on 100% of rows. The same value was truthiness-tested, so
// "has logged time" reported 100% when real coverage was 10-64%. One defect, one
// visible symptom and one invisible false metric — the invisible one was worse.
//
// Imports the real helpers from lib/tasks.ts so this fails if anyone reintroduces it.
// (Before the Next.js migration these were string-extracted from public/index.html.)
import { logHoursText, hasLoggedTime } from '../lib/tasks.ts';

let pass = 0, fail = 0;
const t = (d, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  PASS  ${d}`); }
  else { fail++; console.log(`  FAIL  ${d} -> got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

// Section A tested safeText(), a guard for a string-assembly renderer this app no
// longer has — it had no caller, so the test proved only that an unused function still
// worked. The bug it was written for is now covered where it can actually happen:
// logHoursText() below, which IS the value that reaches the DOM.
console.log('=== A. An object must never be rendered as a duration ===');
for (const v of [{}, { a: 1 }, [], [1, 2], new Date(0)]) {
  t(`logHoursText(${JSON.stringify(v)}) is empty`, logHoursText(v), '');
}

console.log('\n=== B0. THE REAL SHAPE, probed from the live endpoint ===');
// {"non_billable_hours":"0.0","billable_hours":"0.0"} — this is what Zoho actually
// sends here. Guessing at total_hours/hours/value produced a false 0% for every task.
t('zero billable + zero non-billable -> empty',
  logHoursText({ non_billable_hours: '0.0', billable_hours: '0.0' }), '');
t('2 billable -> "2h"',
  logHoursText({ non_billable_hours: '0.0', billable_hours: '2.0' }), '2h');
t('1.5 + 1.0 -> "2.5h"',
  logHoursText({ non_billable_hours: '1.0', billable_hours: '1.5' }), '2.5h');
t('non-billable only -> counted',
  logHoursText({ non_billable_hours: '3.0', billable_hours: '0.0' }), '3h');
t('real zero row is NOT "logged"',
  hasLoggedTime({ logHours: { non_billable_hours: '0.0', billable_hours: '0.0' } }), false);
t('real worked row IS "logged"',
  hasLoggedTime({ logHours: { non_billable_hours: '0.0', billable_hours: '2.0' } }), true);

console.log('\n=== B. logHoursText copes with every observed shape ===');
t('string passthrough',        logHoursText('02:30'), '02:30');
t('number',                    logHoursText(2), '2');
t('object .log_hours',         logHoursText({ log_hours: '03:15' }), '03:15');
// Updated in v27.28: total_hours is now PARSED rather than passed through raw.
// 01:45 is 1.75h, so "1.8h" is the correct render — the old expectation asserted
// the passthrough behaviour that predated HH:MM support.
t('object .total_hours parsed', logHoursText({ total_hours: '01:45' }), '1.8h');
t('object .hours',             logHoursText({ hours: '00:30' }), '00:30');
t('unknown object -> empty',   logHoursText({ nope: 1 }), '');
t('null -> empty',             logHoursText(null), '');
t('NEVER "[object Object]"',   /object Object/.test(logHoursText({ x: {} })), false);

console.log('\n=== C. hasLoggedTime is a real test, not truthiness ===');
t('object with no duration -> false', hasLoggedTime({ logHours: {} }), false);
t('"00:00" -> false',                 hasLoggedTime({ logHours: '00:00' }), false);
t('"0:00" -> false',                  hasLoggedTime({ logHours: '0:00' }), false);
t('"0" -> false',                     hasLoggedTime({ logHours: '0' }), false);
t('"" -> false',                      hasLoggedTime({ logHours: '' }), false);
t('null -> false',                    hasLoggedTime({ logHours: null }), false);
t('"02:30" -> true',                  hasLoggedTime({ logHours: '02:30' }), true);
t('{log_hours:"01:00"} -> true',      hasLoggedTime({ logHours: { log_hours: '01:00' } }), true);
t('{log_hours:"00:00"} -> false',     hasLoggedTime({ logHours: { log_hours: '00:00' } }), false);

// The regression itself: an object used to be truthy, so EVERY task counted.
const sample = [{ logHours: {} }, { logHours: '00:00' }, { logHours: '01:30' }, { logHours: null }];
const rate = Math.round(sample.filter(hasLoggedTime).length / sample.length * 100);
t('mixed sample gives 25%, not 100%', rate, 25);

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
