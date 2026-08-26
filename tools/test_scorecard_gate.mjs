// Who may read whose scorecard (v30 Phase C).
//
// This suite EXECUTES lib/scorecard-scope.ts rather than restating its logic. A test that
// re-implements an access rule passes while the real one is broken, which is the one failure
// an access-control test must not have.
//
// The rule being guarded: a scorecard is private to the person and their manager. `can_see` —
// the additive grant that lets someone cover a colleague's TASKS while they are on leave —
// must never hand over that colleague's performance record. Those are separate permissions.
import { canReadScorecard, SCORECARD_HONOURS_CAN_SEE } from '../lib/scorecard-scope.ts';
import { ALL_ROSTER } from '../lib/roles.ts';

let pass = 0, fail = 0;
const ok = (d, c) => { if (c) { pass++; console.log(`  PASS  ${d}`); } else { fail++; console.log(`  FAIL  ${d}`); } };

// Real roster identities, so the test cannot pass against a shape the app does not have.
const byRole = (role) => ALL_ROSTER.filter((r) => r.role === role);
const partner = byRole('partner')[0];
const controller = byRole('controller')[0];
const managers = byRole('manager');
const members = byRole('member');

ok('the roster has a partner, a controller, managers and members to test against',
  !!partner && !!controller && managers.length > 0 && members.length > 0);

const user = (entry, extra = {}) => ({
  name: entry.name, email: entry.email, role: entry.role, team: entry.team,
  can_see: entry.can_see, ...extra,
});

// Pick a manager who actually has members on their team, and a member from another team.
const mgr = managers.find((m) => members.some((x) => x.team === m.team)) || managers[0];
const myReport = members.find((x) => x.team === mgr.team);
const otherReport = members.find((x) => x.team && x.team !== mgr.team);

console.log('\n=== the switch is off, and it is a named constant ===');
ok('can_see does NOT grant a scorecard', SCORECARD_HONOURS_CAN_SEE === false);

console.log('\n=== default deny ===');
ok('no viewer -> denied', canReadScorecard(null, myReport.email) === false);
ok('undefined viewer -> denied', canReadScorecard(undefined, myReport.email) === false);
ok('no target -> denied', canReadScorecard(user(partner), '') === false);
ok('a viewer with no email -> denied', canReadScorecard({ role: 'manager', team: mgr.team }, myReport.email) === false);
ok('an unknown target email -> denied, not silently allowed',
  canReadScorecard(user(mgr), 'stranger@example.com') === false);

console.log('\n=== yourself, always ===');
for (const who of [partner, controller, mgr, myReport]) {
  ok(`${who.role} can read their own`, canReadScorecard(user(who), who.email) === true);
}
ok('and case-insensitively', canReadScorecard(user(myReport), myReport.email.toUpperCase()) === true);

console.log('\n=== partner and controller see the firm ===');
ok('a partner can read a member', canReadScorecard(user(partner), myReport.email) === true);
ok('a partner can read a manager', canReadScorecard(user(partner), mgr.email) === true);
ok('a controller can read a member', canReadScorecard(user(controller), myReport.email) === true);

console.log('\n=== a manager sees their own team, and only their own team ===');
ok('a manager can read their own report', canReadScorecard(user(mgr), myReport.email) === true);
if (otherReport) {
  ok("a manager CANNOT read another team's member",
    canReadScorecard(user(mgr), otherReport.email) === false);
}
{
  const peer = managers.find((m) => m.email !== mgr.email && m.team === mgr.team);
  if (peer) {
    // A peer on the same team is not a report. Sharing a team is not a reporting line.
    ok('a manager cannot read a PEER manager on the same team',
      canReadScorecard(user(mgr), peer.email) === false);
  } else {
    ok('(no same-team peer manager in the roster to test)', true);
  }
}

console.log('\n=== a member sees only themselves ===');
ok('a member cannot read a teammate',
  canReadScorecard(user(myReport), (members.find((x) => x.email !== myReport.email) || {}).email || 'x@y.z') === false);
ok('a member cannot read their own manager', canReadScorecard(user(myReport), mgr.email) === false);
ok('a member cannot read the partner', canReadScorecard(user(myReport), partner.email) === false);

console.log('\n=== can_see grants tasks, never a scorecard ===');
{
  // The exact case the rule exists for: someone covering a colleague on leave. They can see
  // the WORK — that is what can_see is for — and must not see the person's score.
  const covered = otherReport || members.find((x) => x.email !== myReport.email);
  const coverer = user(mgr, { can_see: [covered.name] });
  ok('a can_see grant does not unlock the scorecard',
    canReadScorecard(coverer, covered.email) === false);
  // And the grant does not leak sideways into the rest of that team either.
  const sameTeamAsCovered = members.find((x) => x.team === covered.team && x.email !== covered.email);
  if (sameTeamAsCovered) {
    ok("a can_see grant does not unlock the covered person's teammates",
      canReadScorecard(coverer, sameTeamAsCovered.email) === false);
  }
  // A member given a can_see grant still sees nobody but themselves.
  ok('a MEMBER with a can_see grant still cannot read a scorecard',
    canReadScorecard(user(myReport, { can_see: [covered.name] }), covered.email) === false);
}

console.log('\n=== a manager with no team cannot fall through to everyone ===');
ok('a teamless manager is denied', canReadScorecard(
  { name: 'X', email: 'x@usaindiacfo.com', role: 'manager', team: null }, myReport.email) === false);

console.log('\n=== an unrecognised role is denied, not defaulted ===');
ok('a nonsense role is denied', canReadScorecard(
  { name: 'X', email: mgr.email, role: 'admin', team: mgr.team }, myReport.email) === false);

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
