// The ISO ↔ Zoho date boundary.
//
// This is the only conversion in the app that can silently write a WRONG date rather
// than fail: "2026-08-09" and "09-08-2026" are both valid-looking, and a day/month
// swap moves a task three months without erroring. Due date drives the board columns,
// Today, Tomorrow, This Week, Overdue and the alert list, so a swap here is visible
// everywhere and attributable to nothing.
//
// The rule is asymmetric on purpose: anything malformed converts to null, and the
// caller must read null as "do not send this field" — never as "clear the date".

import { toZohoDate, toIsoDate } from '../lib/zoho-date.ts';

let pass = 0, fail = 0;
const eq = (d, got, want) => {
  if (got === want) { pass++; console.log(`  PASS  ${d}`); }
  else { fail++; console.log(`  FAIL  ${d} -> got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

console.log('=== A. ISO -> Zoho, month and day must not swap ===');
// An unambiguous date: the 9th of August. If these two ever swap, the assertion that
// month comes FIRST in the output is what catches it.
eq('2026-08-09 -> 08-09-2026', toZohoDate('2026-08-09'), '08-09-2026');
eq('2026-12-31 -> 12-31-2026', toZohoDate('2026-12-31'), '12-31-2026');
eq('2026-01-01 -> 01-01-2026', toZohoDate('2026-01-01'), '01-01-2026');
eq('leap day survives',        toZohoDate('2028-02-29'), '02-29-2028');

console.log('\n=== B. Anything not a well-formed ISO day is null, never a guess ===');
for (const bad of ['', null, undefined, '2026-8-9', '09-08-2026', 'tomorrow', '2026-08-09T10:00:00Z', '2026/08/09']) {
  eq(`${JSON.stringify(bad)} -> null`, toZohoDate(bad), null);
}
// Out-of-range parts look well-formed and must still be refused — Zoho answers a bad
// date with a generic 400 that tells the user nothing.
eq('month 13 refused', toZohoDate('2026-13-01'), null);
eq('day 32 refused',   toZohoDate('2026-01-32'), null);
eq('month 00 refused', toZohoDate('2026-00-10'), null);

console.log('\n=== C. Zoho -> ISO, for pre-filling the date input ===');
eq('08-09-2026 -> 2026-08-09', toIsoDate('08-09-2026'), '2026-08-09');
eq('ISO passes through',      toIsoDate('2026-08-09'), '2026-08-09');
eq('empty stays empty',       toIsoDate(''), '');
eq('null stays empty',        toIsoDate(null), '');
// A shape the picker cannot represent renders as empty rather than as a wrong date.
eq('unparseable -> empty',    toIsoDate('31-Aug-2026'), '');

// v3's full instant. This is what the board actually holds now — the sweep stores Zoho
// v3's end_date verbatim — and until 24 Aug 2026 it matched no branch and returned '',
// so the detail panel showed an empty date input and printed "No due date" for tasks
// that plainly had one.
eq('v3 instant -> IST day',    toIsoDate('2025-07-09T12:30:00.000Z'), '2025-07-09');
eq('v3 instant, midday',       toIsoDate('2026-08-26T06:30:00.000Z'), '2026-08-26');
// 19:00 UTC is 00:30 IST the NEXT day. Slicing the first ten characters would answer
// the 26th; the team works in IST and the board counts the 27th, so this must too.
eq('after 18:30 UTC rolls over', toIsoDate('2026-08-26T19:00:00.000Z'), '2026-08-27');
// Exactly 18:30 UTC is midnight IST — the first instant of the next IST day.
eq('18:30 UTC is the boundary',  toIsoDate('2026-08-26T18:30:00.000Z'), '2026-08-27');
eq('one ms before the boundary', toIsoDate('2026-08-26T18:29:59.999Z'), '2026-08-26');
// Still refused: a timestamp prefix that is not a real instant must not be half-parsed.
eq('bad instant -> empty',     toIsoDate('2026-13-45T99:99:99Z'), '');

console.log('\n=== D. Round trip is lossless for every day of a year ===');
// The real protection against a swap: if month/day were transposed anywhere, a date
// like 08-09 would come back as 09-08 and this would fail on the ~342 days where the
// two parts differ.
let bad = 0;
for (let m = 1; m <= 12; m++) {
  for (let d = 1; d <= 28; d++) {
    const iso = `2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (toIsoDate(toZohoDate(iso)) !== iso) bad++;
  }
}
eq('336 round trips all lossless', bad, 0);

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
