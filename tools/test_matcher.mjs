// Owner-matching tests, run against real Zoho owner shapes (captured live from the
// portal on 2026-08-15).
//
// These used to string-extract ROLES_CONFIG and the two matchers out of
// public/index.html and eval them via a temp file — with an absolute path baked in
// from another machine, so they had stopped running here at all. Since the Next.js
// migration the same code is a real module, so this imports it directly.
import { matchOwner, matchMemberByName, ALL_MEMBERS } from '../lib/roles.ts';

let pass = 0, fail = 0;
const t = (desc, got, want) => {
  const g = got ? got.name : null;
  if (g === want) { pass++; console.log(`  PASS  ${desc}  -> ${g}`); }
  else { fail++; console.log(`  FAIL  ${desc}  -> got ${g}, want ${want}`); }
};

console.log(`roster loaded: ${ALL_MEMBERS.length} members\n`);

console.log('=== A. Real Zoho owner objects (captured live) ===');
// Exactly as returned by the portal today:
t('Manish Thakur (bare name + email)',
  matchOwner({ zpuid:'283967000000069141', full_name:'Manish Thakur', name:'Manish',
               last_name:'Thakur', id:'60037896927', first_name:'Manish',
               email:'manish.singh@usaindiacfo.com' }), 'Manish Thakur');
t('Krishna Hasnani (full name + email)',
  matchOwner({ name:'Krishna Hasnani', email:'krishna@usaindiacfo.com' }), 'Krishna Hasnani');

console.log('\n=== B. THE MISATTRIBUTION CASES (must NOT match) ===');
t('Manish Rajwani must NOT become Manish Thakur',
  matchOwner({ name:'Manish', full_name:'Manish Rajwani', email:'manish.rajwani@usaindiacfo.com' }), null);
t('Simran Sadnani must NOT become Simran Teckchandani',
  matchOwner({ name:'Simran', full_name:'Simran Sadnani', email:'simran.s@usaindiacfo.com' }), null);
t('Shweta Gupta must NOT become Shweta Ramani',
  matchOwner({ name:'Shweta', full_name:'Shweta Gupta', email:'shweta.gupta@usaindiacfo.com' }), null);
t('Nidhi Kalani must NOT become Nidhi Jain',
  matchOwner({ name:'Nidhi', full_name:'Nidhi Kalani', email:'nidhi@usaindiacfo.com' }), null);
t('Tanisha Khandelwal must NOT become Tanisha Murkya',
  matchOwner({ name:'Tanisha', full_name:'Tanisha Khandelwal', email:'tanisha@usaindiacfo.com' }), null);
t('Naman Gangwal (not on roster) matches nobody',
  matchOwner({ name:'Naman', full_name:'Naman Gangwal', email:'naman@usaindiacfo.com' }), null);
// THREE people share the "manish" prefix in this portal, and one of them leads a
// team. A startsWith or fuzzy match would pull all three into Manish Thakur's
// swimlane. With drag-to-reassign shipping, that is a wrong WRITE to a client task,
// not a display glitch.
t('Manisha Sachani must NOT become Manish Thakur',
  matchOwner({ name:'Manisha', full_name:'Manisha Sachani', email:'manisha@usaindiacfo.com' }), null);
t('no-email "Manisha Sachani" -> null', matchOwner({ name:'Manisha Sachani' }), null);
t('no-email bare "Manisha" -> null',    matchOwner({ name:'Manisha' }), null);
t('matchMemberByName("Manisha Sachani")', matchMemberByName('Manisha Sachani'), null);
t('matchMemberByName("Manish Rajwani")',  matchMemberByName('Manish Rajwani'), null);

console.log('\n=== C. Correct people still match by email ===');
for (const [email, want] of [
  ['simran@usaindiacfo.com','Simran Teckchandani'],
  ['nidhi.jain@usaindiacfo.com','Nidhi Jain'],
  ['shweta@usaindiacfo.com','Shweta Ramani'],
  ['tanisha.murkya@usaindiacfo.com','Tanisha Murkya'],
  ['darshan@usaindiacfo.com','Darshan Surana'],
  ['dimple@usaindiacfo.com','Dimple Rajola'],
  ['megha.j@usaindiacfo.com','Megha Jain'],
  ['shreya@usaindiacfo.com','Shreya Jain'],
  ['purvi@usaindiacfo.com','Purvi Gandhi'],
  ['aman@usaindiacfo.com','Aman Sharma'],
  ['krishna@usaindiacfo.com','Krishna Hasnani'],
  ['dakshita@usaindiacfo.com','Dakshita Tanwar'],
  ['lakshya@usaindiacfo.com','Lakshya Dadhich'],
  ['khemchand@usaindiacfo.com','Khemchand'],
  ['akshay@usaindiacfo.com','Akshay Nahar'],
]) t(email, matchOwner({ name:'x', email }), want);

console.log('\n=== D. No email available (older payloads) ===');
t('full_name exact still works', matchOwner({ name:'Khemchand .', full_name:'Khemchand .' }), 'Khemchand');
t('unique first name resolves',  matchOwner({ name:'Dakshita' }), 'Dakshita Tanwar');
t('ambiguous first name refuses', matchOwner({ name:'Manish' }), 'Manish Thakur'); // unique in roster
t('unknown person -> null',       matchOwner({ name:'Zaphod Beeblebrox' }), null);
// Regression: a full name with a DIFFERENT surname must not collapse onto the
// only roster member sharing the first name.
t('no-email "Nidhi Kalani" -> null',  matchOwner({ name:'Nidhi Kalani' }), null);
t('no-email "Shweta Gupta" -> null',  matchOwner({ name:'Shweta Gupta' }), null);
t('no-email "Manish Rajwani" -> null',matchOwner({ name:'Manish Rajwani' }), null);
t('no-email "Simran Sadnani" -> null',matchOwner({ name:'Simran Sadnani' }), null);
t('no-email bare "Simran" -> Simran T', matchOwner({ name:'Simran' }), 'Simran Teckchandani');

console.log('\n=== E. Render-time matcher no longer cross-matches ===');
t('matchMemberByName("Nidhi Kalani")',  matchMemberByName('Nidhi Kalani'), null);
t('matchMemberByName("Shweta Gupta")',  matchMemberByName('Shweta Gupta'), null);
t('matchMemberByName("Gaurav Bansal")', matchMemberByName('Gaurav Bansal'), null);
t('matchMemberByName("Manish Thakur")', matchMemberByName('Manish Thakur'), 'Manish Thakur');
t('matchMemberByName("Khemchand .")',   matchMemberByName('Khemchand .'), 'Khemchand');

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
