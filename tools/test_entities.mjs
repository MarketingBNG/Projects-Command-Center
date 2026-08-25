// Zoho returns HTML-ENCODED names, and for a long time nothing decoded them: real live
// task titles rendered as "Workers&#39; Compensation Coverage Check", "Draft &amp; File
// Q1" and "Research &amp; tracking" on the board, in All Tasks and in the detail panel.
//
// decodeEntities() is applied at ONE boundary (fromSwept in components/AppShell.tsx),
// which is where the encoded record becomes something a person reads. These assertions
// pin the two properties that make that placement safe: it must not be lossy, and it
// must not decode twice.
import { decodeEntities } from '../lib/format.ts';

let pass = 0, fail = 0;
const t = (d, got, want) => {
  const ok = got === want;
  if (ok) { pass++; console.log(`  PASS  ${d}`); }
  else { fail++; console.log(`  FAIL  ${d} -> got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

console.log('=== A. The entities actually seen on live task names ===');
t('numeric apostrophe', decodeEntities('Workers&#39; Compensation Coverage Check'),
  "Workers' Compensation Coverage Check");
t('named ampersand', decodeEntities('Draft &amp; File Q1'), 'Draft & File Q1');
t('both in one name', decodeEntities('Samay&#39;s Tasks &amp; Notes'), "Samay's Tasks & Notes");
t('hex form', decodeEntities('Fee &#x26; charges'), 'Fee & charges');
t('named apos and quot', decodeEntities('&apos;A&quot;B&apos;'), '\'A"B\'');
t('lt / gt', decodeEntities('&lt;draft&gt;'), '<draft>');

console.log('\n=== B. Nothing else is touched ===');
t('a plain name is returned as-is', decodeEntities('Review Tax Return'), 'Review Tax Return');
t('null', decodeEntities(null), '');
t('undefined', decodeEntities(undefined), '');
t('empty', decodeEntities(''), '');
t('a bare ampersand survives', decodeEntities('R&D work'), 'R&D work');
t('an unknown entity stays visible', decodeEntities('a &foo; b'), 'a &foo; b');
t('an out-of-range code point is left alone', decodeEntities('x &#1114112; y'), 'x &#1114112; y');
t('a lone surrogate is left alone', decodeEntities('x &#xD800; y'), 'x &#xD800; y');

console.log('\n=== C. SINGLE pass — a correctly-encoded entity must stay one ===');
// "&amp;#39;" is how a task genuinely called "&#39;" is stored. Decoding twice would
// turn the client's own text into an apostrophe it never wrote.
t('&amp;#39; decodes to the literal &#39;', decodeEntities('&amp;#39;'), '&#39;');
t('&amp;amp; decodes to the literal &amp;', decodeEntities('&amp;amp;'), '&amp;');

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
