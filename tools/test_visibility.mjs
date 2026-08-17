// Asserts the access model confirmed by Akshay (Aug 2026):
//   Akshay (partner) + Nidhi Jain (controller) -> every team member
//   Team leader                                -> everyone on their own team
//   Team member                                -> only themselves
// Imports ROLES_CONFIG and canSeeMatch from lib/roles.ts so this tests the shipped
// config, not a copy of it. (Before the Next.js migration these were string-extracted
// from public/index.html.)
import { ALL_MEMBERS, canSeeMatch } from '../lib/roles.ts';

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

console.log('\n=== Nidhi Kalani is not on the roster at all ===');
const kalani = ALL_MEMBERS.find(m => /kalani/i.test(m.name) || /^nidhi@/i.test(m.email || ''));
if (!kalani) { pass++; console.log('  PASS  no Nidhi Kalani / nidhi@ entry present'); }
else { fail++; console.log('  FAIL  found:', kalani.name, kalani.email); }

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
