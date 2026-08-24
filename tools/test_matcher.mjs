// Owner-matching tests, run against real Zoho owner shapes (captured live from the
// portal on 2026-08-15).
//
// These used to string-extract ROLES_CONFIG and the two matchers out of
// public/index.html and eval them via a temp file — with an absolute path baked in
// from another machine, so they had stopped running here at all. Since the Next.js
// migration the same code is a real module, so this imports it directly.
import { matchMemberByName, matchOwner, ALL_MEMBERS } from '../lib/roles.ts';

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
// This assertion used to expect 'Manish Thakur', with the comment "unique in roster" —
// while calling itself "ambiguous first name refuses". The name was right and the
// expectation was the bug. Manish IS unique on the roster and is NOT unique in the
// portal: Manish Thakur (roster, a team leader) and Manish Rajwani both own tasks, and
// uniqueness has to be measured against the people who can own a task, not against the
// 17 we happen to track. A bare "Manish" is Zoho declining to say which one.
t('a first name shared in the PORTAL refuses, though unique on the roster',
  matchOwner({ name:'Manish' }), null);
// The consequence, stated plainly: a task Zoho labels only "Manish" is now unattributed
// rather than placed on Manish Thakur's board. That is the intended trade — the same one
// this file's other 8 misattribution cases already make.
t('a first name unique in the whole portal still resolves',
  matchOwner({ name:'Dakshita' }), 'Dakshita Tanwar');
t('so does another', matchOwner({ name:'Khemchand' }), 'Khemchand');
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


console.log('\n=== F. Portal-level ambiguity, measured not assumed ===');
// AMBIGUOUS_FIRST_NAMES is a measurement (96 portal users, 24 Aug 2026), so it can go
// stale — the day a second Krishna joins, "Krishna" becomes a hazard with no code change.
// These assertions pin the five names that currently collide with a ROSTER member, which
// are the ones that cause a wrong attribution rather than merely no attribution.
for (const bare of ['manish', 'nidhi', 'shweta', 'shreya', 'tanisha']) {
  t(`bare "${bare}" is refused by matchOwner`, matchOwner({ name: bare }), null);
  const m = matchMemberByName(bare);
  if (m === null) { pass++; console.log(`  PASS  bare "${bare}" is refused by matchMemberByName`); }
  else { fail++; console.log(`  FAIL  bare "${bare}" resolved to ${m.name} in matchMemberByName`); }
}
// Every one of those five names DOES belong to a roster member, so the exact form must
// keep working — refusing the surname too would lose the attribution entirely.
t('the full roster name still resolves', matchOwner({ full_name: 'Manish Thakur' }), 'Manish Thakur');
t('and the other half of the collision is still nobody', matchOwner({ full_name: 'Manish Rajwani' }), null);
// Email always wins, ambiguous first name or not — it is the only exact identifier.
t('email beats an ambiguous name', matchOwner({ name: 'Manish', email: 'manish.singh@usaindiacfo.com' }), 'Manish Thakur');

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
