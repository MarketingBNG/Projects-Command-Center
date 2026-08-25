// Asserts the access model confirmed by Akshay (Aug 2026):
//   Akshay (partner) + Nidhi Jain (controller) -> every team member
//   Team leader                                -> everyone on their own team
//   Team member                                -> only themselves
// Imports ROLES_CONFIG and canSeeMatch from lib/roles.ts so this tests the shipped
// config, not a copy of it. (Before the Next.js migration these were string-extracted
// from public/index.html.)
import { ALL_MEMBERS, ALL_ROSTER, canSeeMatch, findUserByEmail, getOwnTasks, getTrackedTasks, taskOwnerMembers } from '../lib/roles.ts';

// Mirrors getTrackedTasks()/renderTodayManager(): own team UNION can_see.
function scopeFor(user) {
  if (user.role === 'partner' || user.role === 'controller') {
    return ALL_MEMBERS.filter(m => m.role === 'member' || m.role === 'manager').map(m => m.name);
  }
  if (user.role === 'manager') {
    const cs = user.can_see || [];
    return ALL_MEMBERS
      .filter(m => m.team === user.team || canSeeMatch(m.name, cs))
      .map(m => m.name);
  }
  return [user.name];
}
const by = n => ALL_MEMBERS.find(m => m.name === n);

let pass = 0, fail = 0;
function eq(desc, got, want) {
  const g = [...got].sort().join(', '), w = [...want].sort().join(', ');
  if (g === w) { pass++; console.log(`  PASS  ${desc}`); }
  else { fail++; console.log(`  FAIL  ${desc}\n          got:  ${g}\n          want: ${w}`); }
}

console.log('=== Full access: Akshay + Nidhi see every team member ===');
const everyone = ALL_MEMBERS.filter(m => m.role === 'member' || m.role === 'manager').map(m => m.name);
eq('Akshay Nahar sees all 15', scopeFor(by('Akshay Nahar')), everyone);
eq('Nidhi Jain sees all 15 (same as Akshay)', scopeFor(by('Nidhi Jain')), everyone);

console.log('\n=== Team leaders see their own whole team (incl. themselves) ===');
eq('Simran   -> her team',    scopeFor(by('Simran Teckchandani')),
   ['Simran Teckchandani', 'Darshan Surana', 'Dimple Rajola']);
eq('Khemchand-> his team',    scopeFor(by('Khemchand')),
   ['Khemchand', 'Megha Jain', 'Shreya Jain']);
eq('Manish   -> his team',    scopeFor(by('Manish Thakur')),
   ['Manish Thakur', 'Purvi Gandhi', 'Aman Sharma', 'Krishna Hasnani']);
eq('Shweta   -> DM + Automation', scopeFor(by('Shweta Ramani')),
   ['Shweta Ramani', 'Dakshita Tanwar', 'Tanisha Murkya', 'Karan', 'Lakshya Dadhich']);

console.log('\n=== Leaders CANNOT see other teams ===');
for (const [leader, forbidden] of [
  ['Simran Teckchandani', ['Megha Jain','Shreya Jain','Purvi Gandhi','Krishna Hasnani','Dakshita Tanwar']],
  ['Khemchand',           ['Darshan Surana','Dimple Rajola','Purvi Gandhi','Aman Sharma','Tanisha Murkya']],
  ['Manish Thakur',       ['Darshan Surana','Megha Jain','Shreya Jain','Dakshita Tanwar']],
  ['Shweta Ramani',       ['Darshan Surana','Megha Jain','Purvi Gandhi','Krishna Hasnani']],
]) {
  const scope = scopeFor(by(leader));
  const leaks = forbidden.filter(f => scope.includes(f));
  if (!leaks.length) { pass++; console.log(`  PASS  ${leader} cannot see other teams`); }
  else { fail++; console.log(`  FAIL  ${leader} LEAKS: ${leaks.join(', ')}`); }
}

console.log('\n=== Members see only themselves ===');
for (const m of ALL_MEMBERS.filter(x => x.role === 'member')) {
  eq(`${m.name}`, scopeFor(m), [m.name]);
}

console.log('\n=== Co-owned tasks reach EVERY owner, not just the first ===');
// 44% of tasks in this portal are co-owned. The client used to map a swept task to its
// FIRST owner only, so a shared task showed on one board and vanished from the other
// owner's entirely: measured against the live index, one member owned 2,229 tasks and
// the dashboard showed 13. These lock the owner-set behaviour in.
function ok(desc, cond) {
  if (cond) { pass++; console.log(`  PASS  ${desc}`); }
  else { fail++; console.log(`  FAIL  ${desc}`); }
}
const krishna  = by('Krishna Hasnani');
const purvi    = by('Purvi Gandhi');
const dakshita = by('Dakshita Tanwar');
const asUser = m => ({ email: m.email, name: m.name, role: m.role, team: m.team || '', can_see: m.can_see || [] });

// First owner Purvi, second owner Krishna — the case that used to disappear.
const shared = {
  id: 's1', zohoTaskId: 's1', name: 'Shared task', status: 'open', progress: 0, dueDate: '',
  ownerName: purvi.name,
  owners: [{ email: purvi.email, name: purvi.name }, { email: krishna.email, name: krishna.name }],
};
eq('both owners resolve', taskOwnerMembers(shared).map(m => m.name), [krishna.name, purvi.name]);
ok('second owner sees it as their own',   getOwnTasks([shared], asUser(krishna)).length === 1);
ok('first owner still sees it as own',    getOwnTasks([shared], asUser(purvi)).length === 1);
ok('second owner has it in scope',        getTrackedTasks([shared], asUser(krishna)).length === 1);
ok('a non-owner does not see it',         getOwnTasks([shared], asUser(dakshita)).length === 0);

// No owners[] (older cache, and every other suite here) must still attribute by name.
const legacy = { id: 'l1', zohoTaskId: 'l1', name: 'Legacy', status: 'open', progress: 0, dueDate: '', ownerName: krishna.name };
ok('legacy task without owners[] still attributes',
   taskOwnerMembers(legacy).map(m => m.name).join() === krishna.name);

console.log('\n=== Nidhi Kalani is not on the roster at all ===');
const kalani = ALL_MEMBERS.find(m => /kalani/i.test(m.name) || /^nidhi@/i.test(m.email || ''));
if (!kalani) { pass++; console.log('  PASS  no Nidhi Kalani / nidhi@ entry present'); }
else { fail++; console.log('  FAIL  found:', kalani.name, kalani.email); }

console.log('\n=== THE SIGN-IN GATE: findUserByEmail must not guess at identity ===');
// findUserByEmail is the roster check in lib/auth.ts's signIn callback AND the source of
// `role` on every token refresh, so a wrong match here is not a display bug — it hands one
// person another person's identity, role and client visibility.
//
// It used to match on a local-part prefix ("nidhi@" ~ "nidhi.jain@"). Every address below
// is a REAL portal account that logged time in the week of 24 Aug 2026, none on the
// roster, all on an allowed domain — so each cleared the domain gate and received a roster
// member's session. The same collisions were already asserted for matchOwner() in
// tools/test_matcher.mjs; the auth path disagreed with it.
const okk = (d, c) => { if (c) { pass++; console.log(`  PASS  ${d}`); } else { fail++; console.log(`  FAIL  ${d}`); } };
for (const [email, who] of [
  ['nidhi@usaindiacfo.com',         'Nidhi Kalani (roster has Nidhi Jain, CONTROLLER)'],
  ['shweta.gupta@usaindiacfo.com',  'Shweta Gupta (roster has Shweta Ramani, MANAGER)'],
  ['tanisha@usaindiacfo.com',       'Tanisha Khandelwal (roster has Tanisha Murkya)'],
  ['shreya.sharma@usaindiacfo.com', 'Shreya Sharma (roster has Shreya Jain)'],
  ['simran.s@usaindiacfo.com',      'Simran Sadnani (roster has Simran Teckchandani)'],
]) {
  const m = findUserByEmail(email);
  okk(`${email} refused — ${who}`, m === null);
}

// The legitimate paths must still work, or this locks the firm out instead of letting
// strangers in.
const ex = ALL_ROSTER[0];
okk('an exact roster address still resolves', findUserByEmail(ex.email)?.email === ex.email);
okk('exact match ignores case and surrounding space',
    findUserByEmail(`  ${ex.email.toUpperCase()}  `)?.email === ex.email);
// bngadvisors.com <-> usaindiacfo.com is the same human on two company domains — a stated
// fact about this org, not a guess about a name.
okk('the domain alias still resolves',
    findUserByEmail(ex.email.replace('@usaindiacfo.com', '@bngadvisors.com'))?.email === ex.email);
okk('an unknown address is refused', findUserByEmail('someone.random@usaindiacfo.com') === null);
okk('an empty address is refused', findUserByEmail('') === null);

// ── canSeeMatch: exact name, or an unambiguous bare first name ────────────────
// canSeeMatch WIDENS scope, and allowedOwnerEmails feeds taskIsInScope — a write guard.
// It used to accept a prefix in EITHER direction, which is the same guessing removed
// from findUserByEmail for being a privilege escalation. These pin the boundary.
console.log('\n=== canSeeMatch is exact, not a prefix ===');
okk('exact full name matches',            canSeeMatch('Lakshya Dadhich', ['Lakshya Dadhich']) === true);
okk('case and spacing are ignored',       canSeeMatch('lakshya   dadhich', ['Lakshya Dadhich']) === true);
okk('a bare first name still matches',    canSeeMatch('Karan', ['Karan']) === true);
okk('unrelated name does not match',      canSeeMatch('Megha Jain', ['Karan']) === false);
// The regressions the prefix rule allowed, each a silent grant with no code change:
okk('entry is NOT a prefix of a member',  canSeeMatch('Karanveer Singh', ['Karan']) === false);
okk('member is NOT a prefix of an entry', canSeeMatch('Karan', ['Karanveer Singh']) === false);
okk('a surname mismatch is a different person',
    canSeeMatch('Lakshya Sharma', ['Lakshya Dadhich']) === false);
// Shared first names resolve to nobody, exactly as in the two name matchers.
okk('an ambiguous first name is refused', canSeeMatch('Shweta Ramani', ['Shweta']) === false);
okk('...and so is Manish',                canSeeMatch('Manish Thakur', ['Manish']) === false);
okk('an empty list matches nothing',      canSeeMatch('Karan', []) === false);
okk('an empty member name matches nothing', canSeeMatch('', ['Karan']) === false);

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
