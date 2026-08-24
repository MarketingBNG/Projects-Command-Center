// The fifteen statuses this portal actually has, and what each must normalise to.
//
// normStat() had NO test coverage while its own doc-comment claimed the portal had
// eight statuses. It has fifteen (counted on the live swept index, 24 Aug 2026), and
// one of the seven it had never seen was mishandled: "UAT Done" is an OPEN status held
// by 9 live tasks, and the `done` rule matched it on the word "done" — so outstanding
// work rendered as finished on a board whose entire job is to show what is outstanding.
//
// Every case below carries the live task count, so a future edit can see what it moves.
import { normStat } from '../lib/format.ts';

let pass = 0, fail = 0;
const t = (d, got, want) => {
  const ok = got === want;
  if (ok) { pass++; console.log(`  PASS  ${d}`); }
  else { fail++; console.log(`  FAIL  ${d} -> got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

console.log('=== A. Every status in the portal, with its live task count ===');
const MEASURED = [
  // [Zoho status, expected slug, tasks holding it, is_closed_type]
  ['Open',               'open',       2025, false],
  ['In Progress',        'inprogress',  157, false],
  ['Testing',            'review',       22, false],
  ['On Hold',            'blocked',      16, false],
  ['Client Review',      'review',       12, false],
  ['In Review',          'review',       10, false],
  ['UAT Done',           'review',        9, false],  // the fixed case
  ['Working Draft',      'open',          2, false],
  ['Info Received',      'open',          2, false],
  ['Delayed',            'blocked',       1, false],
  ['Approved By Client', 'open',          1, false],
  ['Completed',          'done',       3644, true],
  ['Closed',             'done',        918, true],
  ['Cancelled',          'open',         30, true],   // see B
  ['Not To Be Done',     'done',          4, true],
];
for (const [zoho, want, n] of MEASURED) t(`${zoho} (${n} tasks) -> ${want}`, normStat(zoho), want);

console.log('\n=== B. is_closed_type is the authority on finished, not this function ===');
// "Cancelled" normalises to 'open' and that is FINE: AppShell only calls normStat for
// tasks Zoho already said are open (`s.closed ? "done" : normStat(s.st)`), and all 30
// Cancelled tasks are is_closed_type true. Asserted so nobody "fixes" it by adding a
// cancel rule here and then relies on this function to decide closedness.
const fromSweptStatus = (st, closed) => (closed ? 'done' : normStat(st));
for (const [zoho, , , closed] of MEASURED) {
  if (closed) t(`${zoho} is closed -> done regardless of name`, fromSweptStatus(zoho, true), 'done');
}

console.log('\n=== C. Nothing open may ever read as done ===');
// The class of bug, not just the instance: any open status containing a done-ish word.
for (const [zoho, , , closed] of MEASURED) {
  if (!closed) t(`${zoho} is open -> not done`, fromSweptStatus(zoho, false) !== 'done', true);
}
// Only REVIEW-STAGE names are claimed here. A hypothetical "Draft Completed" resolves
// to 'done' and that is left alone deliberately: this function picks the shade, and
// is_closed_type decides finished, so a wrong shade on a status nobody has created is
// cosmetic. Asserting a guess about it would be a test defending an invention.
for (const s of ['UAT Done', 'Review Complete', 'Testing Done', 'uat_done'])
  t(`unmeasured review-stage "${s}" -> not done`, normStat(s) !== 'done', true);

console.log('\n=== D. Absent and junk input ===');
for (const v of [null, undefined, '', '   ']) t(`${JSON.stringify(v)} -> open`, normStat(v), 'open');
t('unknown status -> open', normStat('Waiting On Bank'), 'open');
t('separators and case ignored', normStat('in_PROGRESS'), 'inprogress');

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
