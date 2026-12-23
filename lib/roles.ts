// Ported verbatim from public/index.html sections 1, 3B, 4 and 7.
// Everything here is pure: no localStorage, no DOM. The identity that used to be
// read from localStorage inside each function is now passed in as `user`, which is
// what makes this file directly testable by tools/test_*.mjs.

import type { CurrentUser, Member, Role, RosterEntry, Tab, Task } from './types.ts';

// ═══════════════════════════════════════════════════════════
// SECTION 1 — ROLES CONFIG
// Roles: "partner" = Akshay, plus Samay and Karan for full access | "controller" = Nidhi only
// (full access, never labelled "partner") | "manager" | "member"
// EXCLUDED firm partners (not on this dashboard):
//   Naman Gangwal, Mandang Bal, Amit, Harish
// ═══════════════════════════════════════════════════════════
export const ROLES_CONFIG: {
  partners: RosterEntry[];
  controllers: RosterEntry[];
  managers: RosterEntry[];
  members: RosterEntry[];
} = {
  partners: [
    { name: 'Akshay Nahar', initials: 'AN', email: 'akshay@usaindiacfo.com', role: 'partner', displayRole: 'Partner', team: null },
    // Samay holds full access via the partner role; 'Admin' is only the label (same split
    // as Karan's entry below). canLogTime is false so the timesheet alert does not name
    // an access-only account as having logged nothing.
    { name: 'Samay Sharma', initials: 'SS', email: 'samay@usaindiacfo.com', role: 'partner', displayRole: 'Admin', team: null, canLogTime: false, noLogReason: 'dashboard admin, not expected to log time' },
  ],
  controllers: [
    // Controllers see ALL team members (full access, same as partner)
    { name: 'Nidhi Jain', initials: 'NJ', email: 'nidhi.jain@usaindiacfo.com', role: 'controller', displayRole: 'Strategic Associate & Controller', team: null },
  ],
  // ── v27 org restructure (Aug 2026) ────────────────────────────────────────
  // Every `name` and `zohoAlias` below was verified against the live Zoho
  // Projects portal user list (94 users) on 2026-08-15 — not assumed.
  //
  // zohoAlias MUST be the exact Zoho display name. The owner matcher falls back
  // to first-name matching, and this portal contains several people who share a
  // first name (two Manishes, two Tanishas, two Nidhis, two Shwetas, two Gauravs,
  // two Simrans). Exact aliases are what stop one person's client work appearing
  // on another person's card.
  managers: [
    // ── CFO: three team leaders ──────────────────────────────────────────────
    // Visibility model (confirmed by Akshay, Aug 2026):
    //   Akshay (partner) + Nidhi Jain (controller) → every team member.
    //   Team leader                                → everyone on their own team.
    //   Team member                                → only themselves.
    // Team membership alone drives a leader's scope, so these leaders need no
    // can_see list. can_see is now purely ADDITIVE, for visibility that reaches
    // outside a leader's own team (see Shweta below).
    { name: 'Simran Teckchandani', initials: 'ST', email: 'simran@usaindiacfo.com', role: 'manager', displayRole: 'Team Leader — CFO', team: 'CFO 3 · Simran', reportsTo: 'Akshay Nahar', zohoAlias: 'Simran Teckchandani' },
    { name: 'Khemchand', initials: 'KC', email: 'khemchand@usaindiacfo.com', role: 'manager', displayRole: 'Team Leader — CFO', team: 'CFO 3 · Khemchand', reportsTo: 'Akshay Nahar', zohoAlias: 'Khemchand .' },
    { name: 'Manish Thakur', initials: 'MT', email: 'manish.singh@usaindiacfo.com', role: 'manager', displayRole: 'Team Leader — CFO', team: 'CFO 3 · Manish', reportsTo: 'Akshay Nahar', zohoAlias: 'Manish Thakur' },
    // ── Digital Marketing ────────────────────────────────────────────────────
    // Shweta heads Digital Marketing AND the Automation pair, who sit in their own
    // team for display. can_see adds those two on top of her own team.
    { name: 'Shweta Ramani', initials: 'SR', email: 'shweta@usaindiacfo.com', role: 'manager', displayRole: 'Head — Digital Marketing', team: 'Digital Marketing', reportsTo: 'Akshay Nahar', zohoAlias: 'Shweta Ramani', can_see: ['Karan', 'Lakshya Dadhich'] },
  ],
  members: [
    // ── CFO 3 · Simran ───────────────────────────────────────────────────────
    { name: 'Darshan Surana', initials: 'DS', email: 'darshan@usaindiacfo.com', role: 'member', team: 'CFO 3 · Simran', reportsTo: 'Simran Teckchandani', zohoAlias: 'Darshan Surana' },
    { name: 'Dimple Rajola', initials: 'DR', email: 'dimple@usaindiacfo.com', role: 'member', team: 'CFO 3 · Simran', reportsTo: 'Simran Teckchandani', zohoAlias: 'Dimple Rajola' },
    // ── CFO 3 · Khemchand ────────────────────────────────────────────────────
    { name: 'Megha Jain', initials: 'MJ', email: 'megha.j@usaindiacfo.com', role: 'member', team: 'CFO 3 · Khemchand', reportsTo: 'Khemchand', zohoAlias: 'Megha Jain' },
    { name: 'Shreya Jain', initials: 'SJ', email: 'shreya@usaindiacfo.com', role: 'member', team: 'CFO 3 · Khemchand', reportsTo: 'Khemchand', zohoAlias: 'Shreya Jain' },
    // ── CFO 3 · Manish ───────────────────────────────────────────────────────
    { name: 'Purvi Gandhi', initials: 'PG', email: 'purvi@usaindiacfo.com', role: 'member', team: 'CFO 3 · Manish', reportsTo: 'Manish Thakur', zohoAlias: 'Purvi Gandhi' },
    { name: 'Aman Sharma', initials: 'AS', email: 'aman@usaindiacfo.com', role: 'member', team: 'CFO 3 · Manish', reportsTo: 'Manish Thakur', zohoAlias: 'Aman Sharma' },
    { name: 'Krishna Hasnani', initials: 'KH', email: 'krishna@usaindiacfo.com', role: 'member', team: 'CFO 3 · Manish', reportsTo: 'Manish Thakur', zohoAlias: 'Krishna Hasnani' },
    // ── Digital Marketing ────────────────────────────────────────────────────
    { name: 'Dakshita Tanwar', initials: 'DT', email: 'dakshita@usaindiacfo.com', role: 'member', team: 'Digital Marketing', reportsTo: 'Shweta Ramani', zohoAlias: 'Dakshita Tanwar' },
    // Akshay confirmed 15 Aug 2026 that tanisha.murkya@ IS her Zoho login — assessed
    // normally now (a zero is a real signal, not a matching gap).
    { name: 'Tanisha Murkya', initials: 'TM', email: 'tanisha.murkya@usaindiacfo.com', role: 'member', team: 'Digital Marketing', reportsTo: 'Shweta Ramani', zohoAlias: 'Tanisha Murkya' },
    // ── Automation ───────────────────────────────────────────────────────────
    // Karan signs in with marketing@usaindiacfo.com. NOTE: that address is NOT a
    // member of the Zoho Projects portal (checked against all 94 users on
    // 2026-08-15), so no Zoho task can be assigned to him and his card will read
    // "No tasks" until someone adds him as a portal user. Login works regardless.
    // Karan holds the 'partner' ROLE and the 'Developer' LABEL. The two are separate on
    // purpose, and the distinction is the whole point of this entry:
    //
    //   role: 'partner'         → the access. isFullAccess() and canWrite() both return
    //                             true, so this address sees every team member's tasks,
    //                             the audit log, the leave list and the whole roster's
    //                             hours, and may write to Zoho. Enforced server-side from
    //                             the session role in app/api/zoho/[...path]/route.ts, so
    //                             it is real access and not a UI affordance.
    //   displayRole: 'Developer' → what the UI calls him. Nothing reads this to decide
    //                             permission; changing it can never widen or narrow what
    //                             he can do.
    //
    // Raised to partner on 21 Aug to exercise the full-access UI and made PERMANENT on
    // 22 Aug at his request — he builds this dashboard and needs every surface reachable.
    // The old note saying "put this back to 'member' once the walkthrough is done" is
    // gone: a standing instruction to revoke access that nobody intends to follow is
    // worse than no note, because the next reader cannot tell which it is.
    //
    // Why the label and not a fifth 'developer' role, which would have been more honest
    // still: five call sites spell out ['partner','controller'] by hand instead of asking
    // isFullAccess(), so a new role would have reached the board and passed the write
    // guard while getting no audit log, no leave list and only its own timelogs — access
    // that looks whole and is not. A label costs none of that. See isFullAccess below,
    // which now names those five.
    //
    // What the label does NOT fix, so nobody assumes it did: getDisplayLabel() is keyed
    // on ROLE, so partner-worded strings — 'Partner Alerts', 'Escalated to Partner',
    // '[Partner Alert]' — still render for him. Anything flagged from this account reads
    // to the team as though Akshay flagged it. Only a real role separates those.
    { name: 'Karan', initials: 'KR', email: 'marketing@usaindiacfo.com', role: 'partner', displayRole: 'Developer', team: 'Automation', reportsTo: 'Shweta Ramani', zohoAlias: 'Karan', canLogTime: false, noLogReason: 'not a Zoho Projects user (shared mailbox)' },
    { name: 'Lakshya Dadhich', initials: 'LD', email: 'lakshya@usaindiacfo.com', role: 'member', team: 'Automation', reportsTo: 'Shweta Ramani', zohoAlias: 'Lakshya Dadhich' },
  ],
};

export function teamColor(t: string | null | undefined): string {
  if (!t) return '#22C55E';                       // partners / controllers
  if (t === 'Digital Marketing') return '#F59E0B'; // amber
  if (t === 'Automation') return '#EC4899';        // pink
  if (t === 'CFO 3 · Simran') return '#4F6EF7';    // blue
  if (t === 'CFO 3 · Khemchand') return '#8B5CF6'; // violet
  if (t === 'CFO 3 · Manish') return '#06B6D4';    // cyan
  return '#4F6EF7';
}

/** All team members, flat, with avatar colour — used for matching tasks to people. */
export const ALL_MEMBERS: Member[] = [
  ...ROLES_CONFIG.partners.map((m) => ({ ...m, color: '#22C55E' })),
  ...ROLES_CONFIG.controllers.map((m) => ({ ...m, color: '#22C55E' })),
  ...ROLES_CONFIG.managers.map((m) => ({ ...m, color: teamColor(m.team) })),
  ...ROLES_CONFIG.members.map((m) => ({ ...m, color: teamColor(m.team) })),
];

export const ALL_ROSTER: RosterEntry[] = [
  ...ROLES_CONFIG.partners,
  ...ROLES_CONFIG.controllers,
  ...ROLES_CONFIG.managers,
  ...ROLES_CONFIG.members,
];

export function initials2(n: string | null | undefined): string {
  return (n || '?').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
}

// ═══════════════════════════════════════════════════════════
// SECTION 3B — PERMISSIONS
// ═══════════════════════════════════════════════════════════
/**
 * Roles permitted to mutate Zoho. **Members are read-only.** Was the WRITE_ROLES list
 * at _worker.js:796, then lib/auth.ts.
 *
 * It lives HERE, in the pure roster module, because both sides need the same answer and
 * they must not each derive their own. They did before, and they disagreed: the server
 * refused every member write while the client's canWriteTask() returned true for a
 * member on their own task. A member therefore saw enabled inputs and a Sync button on
 * their own task, typed into them, pressed save, and got a 403 — the client granting
 * what the boundary forbids.
 *
 * The direction of that disagreement is worth naming. A client that is STRICTER than
 * the server is a cosmetic bug; a client that is LOOSER is a broken promise to the
 * user, because the affordance is the promise. lib/auth.ts is not importable from a
 * client component (it pulls in next-auth), which is what pushed the client into
 * re-deriving the rule in the first place. This module is pure, so there is now one
 * definition and no second opinion.
 *
 * This is still not the security boundary. The boundary is the guard in
 * app/api/zoho/[...path]/route.ts, which runs on the server and fails closed — a stale
 * tab or a direct curl bypasses anything the UI decides. This is what the UI shows.
 */
export const WRITE_ROLES: Role[] = ['partner', 'controller', 'manager'];

export function canWrite(role: Role | null | undefined): boolean {
  return !!role && WRITE_ROLES.includes(role);
}

// The old PERMISSIONS matrix (a 4×9 table behind a can(role, action) lookup) is gone:
// nothing ever called can(). Every gate in the app asks the question directly —
// isFullAccess / isManager here, canWriteTask (now deleted) and canWrite on
// the server. A permission table that no call site consults is not a policy, it is a
// second opinion waiting to disagree with the code that actually decides.
export const isManager = (r: Role | null) => r === 'manager';
// isMember() was here. Its last two call sites were the member-only "Request a Task"
// and "Flag for Review" affordances, both of which could only 403. Ask canWrite()
// what someone may do, not which role they are — the question is capability.
/**
 * True for both partner AND controller (Akshay, Nidhi — and Samay and Karan, who hold
 * the partner role; see their roster entries).
 *
 * THIS IS THE ONLY PLACE THAT SHOULD DECIDE WHAT FULL ACCESS MEANS, and five call sites
 * do not ask it — api/audit, api/timelogs/leave, lib/timelog-scope, TimelogAlert and
 * Today's leadership grouping each spell out `['partner', 'controller']` by hand. That is
 * fine while there are exactly two full-access roles and a trap the moment there are
 * three: a new role would reach the board and pass the write guard, but get no audit log,
 * no leave list, only its own timelogs and no place in the leadership section — access
 * that looks whole and is not. If you ever add one, change it here and fix those five in
 * the same commit.
 */
export const isFullAccess = (r: Role | null) => r === 'partner' || r === 'controller';

// ═══════════════════════════════════════════════════════════
// SECTION 4 — IDENTITY LOOKUP
// ═══════════════════════════════════════════════════════════
export function getDisplayLabel(role: Role | null, name: string, key: string): string {
  const first = (name || '').split(' ')[0];
  const map: Record<string, Record<string, string>> = {
    partner: {
      roleTitle: 'Partner', alertsTab: 'Partner Alerts', flagButton: 'Flag for Partner Review',
      escalatedTo: 'Escalated to Partner', alertTag: '[Partner Alert]',
      bypassTitle: 'Partner Emergency Access', settingsTitle: 'Partner Settings',
      greeting: 'Good morning, ' + first,
    },
    controller: {
      roleTitle: 'Strategic Associate & Controller', alertsTab: 'Alerts Inbox',
      flagButton: 'Flag for Review', escalatedTo: 'Escalated to Controller',
      alertTag: '[Controller Alert]', bypassTitle: 'Controller Emergency Access',
      settingsTitle: 'Settings', greeting: 'Good morning, ' + first,
    },
  };
  return (map[role ?? ''] || map.partner)[key] || '';
}

/** Finds a user by email across all role arrays, with cross-domain fallback. */
export function findUserByEmail(inputEmail: string): RosterEntry | null {
  const email = (inputEmail || '').toLowerCase().trim();
  const all = ALL_ROSTER;
  // Exact match first
  let match = all.find((u) => (u.email || '').toLowerCase() === email);
  if (match) return match;
  // Domain alias fallback (bngadvisors ↔ usaindiacfo)
  match = all.find((u) => {
    const ue = (u.email || '').toLowerCase();
    return ue.replace('@bngadvisors.com', '@usaindiacfo.com') === email ||
           ue.replace('@usaindiacfo.com', '@bngadvisors.com') === email;
  });
  if (match) return match;
  // Explicit aliases only. NO local-part prefix matching — see below.
  match = all.find((u) => (u.emailAliases || []).some((a) => a.toLowerCase() === email));
  return match || null;
}

// ── Why there is no prefix fallback here ─────────────────────────────────────
// There used to be one: "nidhi@ ↔ nidhi.jain@ (same domain)", matching when either
// local-part was a dotted extension of the other. It was a privilege escalation, and
// the accounts it hands out are real — every one of these logged time in the portal
// this week, and all are @usaindiacfo.com, so all clear the domain gate in lib/auth.ts:
//
//   nidhi@         is Nidhi Kalani        -> signed in as Nidhi Jain, role CONTROLLER
//   shweta.gupta@  is Shweta Gupta        -> signed in as Shweta Ramani, role MANAGER
//   tanisha@       is Tanisha Khandelwal  -> signed in as Tanisha Murkya
//   shreya.sharma@ is Shreya Sharma       -> signed in as Shreya Jain
//
// None of those four is on the roster. Each would have received another person's
// identity, role, team and visibility — a controller sees every client in the firm and
// may write. findUserByEmail is the roster gate for the signIn callback AND the source
// of role on every token refresh, so this was the whole authorisation model resting on
// a string heuristic.
//
// The same four collisions are already tested as "must NOT match" in
// tools/test_matcher.mjs, for matchOwner(). This portal has two Nidhis, two Shwetas, two
// Tanishas, two Shreyas, two Vidhis, two Ishikas and three people whose local-part
// starts with "manish". The owner matcher knew that; the auth path contradicted it. One
// rule, two spellings, and the permissive spelling guarded the front door.
//
// A genuine second address for a roster member goes in `emailAliases` — written down,
// one person at a time. Guessing at identity is not available here.

// ═══════════════════════════════════════════════════════════
// AMBIGUOUS FIRST NAMES — measured against the PORTAL, not the roster
// ═══════════════════════════════════════════════════════════
// Both name matchers below allow a bare first name ("Manish", with no surname — Zoho
// really does send that) to resolve to a person, but ONLY when it is unambiguous. The
// bug was in the population that word was measured against: uniqueness was checked
// among the 17 roster members, while the people who can own a task number 96. A first
// name unique on the roster is not unique in the firm.
//
// Counted from the live portal user list on 24 Aug 2026 (96 users,
// GET /api/v3/portal/{id}/users?per_page=200 — re-run that to refresh this).
//
// Shared with a ROSTER member, so these are the live misattribution hazards:
//   manish   Manish Thakur (roster)   / Manish Rajwani
//   nidhi    Nidhi Jain (roster)      / Nidhi Kalani
//   shweta   Shweta Ramani (roster)   / Shweta Gupta
//   shreya   Shreya Jain (roster)     / Shreya Sharma
//   tanisha  Tanisha Murkya (roster)  / Tanisha Khandelwal
//
// Shared between two non-roster users. Listed because the roster is not fixed — the day
// someone named Vidhi or Ishika joins it, the hazard appears with no code change:
//   naman · swapnil · ishika (x3) · harsh · vidhi · abhishek · gaurav
//
// A bare first name in this set resolves to NOBODY. An unattributed task is recoverable;
// a task shown against — or made writable by — the wrong person is not.
export const AMBIGUOUS_FIRST_NAMES = new Set([
  'manish', 'nidhi', 'shweta', 'shreya', 'tanisha',
  'naman', 'swapnil', 'ishika', 'harsh', 'vidhi', 'abhishek', 'gaurav',
]);

/** A bare first name we are allowed to resolve: present, long enough, not shared. */
function firstNameIsUsable(bare: string): boolean {
  if (!bare || bare.includes(' ') || bare.length <= 3) return false;
  if (AMBIGUOUS_FIRST_NAMES.has(bare)) {
    console.warn('[roles] first name is shared by more than one person in the portal, refusing to guess:', bare);
    return false;
  }
  return true;
}

// v27.3: tightened. The old last-resort rule matched if ANY name part of a roster
// member appeared anywhere in the owner string, so a task owned by "Nidhi Kalani"
// (not on the roster) matched roster member "Nidhi Jain", and "Shweta Gupta"
// matched "Shweta Ramani" — attributing one person's work to another.
//
// normalizeZohoTask already resolves ownerName to the roster display name whenever
// it identifies the owner (now by email), so the exact branch below is the normal
// path. Anything reaching the looser branches is an owner we could not identify;
// for those we match only an UNAMBIGUOUS first name, otherwise return null so the
// task stays unattributed rather than being shown against the wrong person.
export function matchMemberByName(nameStr: string | null | undefined): Member | null {
  if (!nameStr) return null;
  const n = nameStr.toLowerCase().trim();

  const exact = ALL_MEMBERS.find((x) => x.name.toLowerCase() === n ||
                                        (x.zohoAlias && x.zohoAlias.toLowerCase() === n));
  if (exact) return exact;

  // Same rule as _matchOwner: only a BARE first name may fall back. A two-part name
  // that failed the exact check is a different person — "Shweta Gupta" must not
  // resolve to roster member "Shweta Ramani". And a bare first name shared by two
  // people in the PORTAL is refused even when only one of them is on the roster — see
  // AMBIGUOUS_FIRST_NAMES. This path feeds taskOwnerMembers(), which decides who sees
  // a task, so guessing here is a visibility decision, not a cosmetic one.
  if (!firstNameIsUsable(n)) return null;

  {
    const hits = ALL_MEMBERS.filter((x) => {
      const xF = x.name.toLowerCase().split(' ')[0];
      const aF = x.zohoAlias ? x.zohoAlias.toLowerCase().split(' ')[0] : '';
      return xF === n || aF === n;
    });
    if (hits.length === 1) return hits[0];
  }
  return null;
}

// ═══════════════════════════════════════════════════════════
// OWNER RESOLUTION (was _matchOwner, nested inside normalizeZohoTask)
// ═══════════════════════════════════════════════════════════
// Why this is shaped the way it is: Zoho's owner objects carry an inconsistent
// `name` — verified live on 2026-08-15, the same portal returns "Manish" (bare
// first name) on one task and "Krishna Hasnani" (full name) on another. A naive
// first-name fallback MISATTRIBUTES whenever two people share a first name, and
// this portal has several such pairs:
//   Manish Thakur / Manish Rajwani · Simran Teckchandani / Simran Sadnani
//   Nidhi Jain / Nidhi Kalani · Shweta Ramani / Shweta Gupta
//   Tanisha Murkya / Tanisha Khandelwal · Gaurav Daiya / Gaurav Bansal
// A task owned by Manish Rajwani would land on Manish Thakur's card — one person's
// client work shown against another's name. Exact zohoAlias values do NOT prevent
// this alone, because the alias never matches a bare "Manish".
//
// Zoho does supply owner.email, which is exact and unique. Order of preference:
//   1. email          (authoritative)
//   2. full_name/name exactly equal to a roster name or zohoAlias
//   3. first name ONLY when it resolves to exactly one roster member
// If a first name is ambiguous we return null rather than guess — an unattributed
// task is recoverable; a task shown against the wrong person is not.
export interface ZohoOwner {
  email?: string;
  name?: string;
  full_name?: string;
  zpuid?: string;
  id?: string;
}

export function matchOwner(ownerObj: ZohoOwner | string | null | undefined): Member | null {
  const users = ALL_MEMBERS;
  const o = (typeof ownerObj === 'string' ? { name: ownerObj } : ownerObj) || {};

  const oEmail = String(o.email || '').trim().toLowerCase();
  if (oEmail) {
    const byEmail = users.find((u) => (u.email || '').toLowerCase() === oEmail);
    if (byEmail) return byEmail;
    // An owner with an email we don't hold is someone outside the roster.
    // Do NOT fall through to name matching — that is exactly how Manish Rajwani
    // ends up on Manish Thakur's card.
    return null;
  }

  const full = String(o.full_name || '').trim().toLowerCase();
  const nm = String(o.name || '').trim().toLowerCase();
  const cands = [full, nm].filter(Boolean);
  if (!cands.length) return null;

  for (const c of cands) {
    const exact = users.find((u) => u.name.toLowerCase() === c ||
                                    (u.zohoAlias && u.zohoAlias.toLowerCase() === c));
    if (exact) return exact;
  }

  // First-name fallback is ONLY safe when Zoho gave us a bare first name with no
  // surname (it really does send just "Manish"). If a surname IS present and the
  // exact check above already failed, this is a DIFFERENT person: "Nidhi Kalani"
  // must not collapse onto roster member "Nidhi Jain" merely because she is the
  // only "Nidhi" on the roster. Requiring a single token is what separates
  // "Zoho abbreviated the name" from "this is somebody else".
  const best = full || nm;
  // One token, long enough, and not a first name two people in the portal share. The
  // portal-level check is the fix for a real gap: "Nidhi" was unique on the roster and
  // therefore accepted, while the portal holds both Nidhi Jain and Nidhi Kalani.
  if (!firstNameIsUsable(best)) return null;

  {
    const hits = users.filter((u) => {
      const uF = u.name.toLowerCase().split(' ')[0];
      const aF = u.zohoAlias ? u.zohoAlias.toLowerCase().split(' ')[0] : '';
      return uF === best || aF === best;
    });
    if (hits.length === 1) return hits[0];  // unambiguous
    if (hits.length > 1) {
      console.warn('[matchOwner] ambiguous first name, refusing to guess:', best, hits.map((h) => h.name));
    }
  }
  return null;
}

// ═══════════════════════════════════════════════════════════
// SECTION 7 — TASK FILTERING BY ROLE
// ═══════════════════════════════════════════════════════════
/**
 * Check if a member name matches any entry in a can_see list.
 *
 * EXACT NAME, or an unambiguous bare first name. Nothing else.
 *
 * This used to accept a PREFIX in either direction —
 * `mL.startsWith(nL.split(' ')[0]) || nL.startsWith(mL.split(' ')[0])` — which is the
 * same guessing that findUserByEmail had removed from the front door for being a
 * privilege escalation, and it survived here on the visibility path. The direction of
 * the risk is the same: canSeeMatch WIDENS scope. It is read by getTrackedTasks,
 * visibleBoardMembers, allowedOwnerEmails and Today's grouping, so a spurious match
 * hands one person another person's client work — and allowedOwnerEmails feeds
 * taskIsInScope, which is a WRITE guard, so it would also hand them the right to edit it.
 *
 * Nothing on today's roster relied on the prefix rule: the only can_see list is
 * ['Karan', 'Lakshya Dadhich'] and both are exact roster names, so this changes no
 * current answer. It changes the answer the day someone is added whose name starts with
 * the same letters as an entry — 'Karan' matching a future 'Karanveer', 'Aman' matching
 * 'Amanda' — which under the old rule was a silent grant with no code change and no
 * review. A can_see entry is written by hand, one person at a time; requiring it to name
 * the person costs nothing and is the whole difference between a list and a heuristic.
 *
 * The bare-first-name branch is kept because can_see legitimately holds one ('Karan' is
 * a complete roster name), and it is gated on firstNameIsUsable — the same
 * portal-measured ambiguity check both name matchers use, so 'Manish', 'Nidhi' and
 * 'Shweta' resolve to nobody here exactly as they do there.
 */
export function canSeeMatch(memberName: string, canSeeList: string[] | undefined): boolean {
  if (!canSeeList || !canSeeList.length) return false;
  const norm = (v: string) => (v || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const mL = norm(memberName);
  if (!mL) return false;
  const mFirst = mL.split(' ')[0];
  return canSeeList.some((n) => {
    const nL = norm(n);
    if (!nL) return false;
    if (mL === nL) return true;
    // A single token on the can_see side may match the member's first name, but only
    // when that first name is not shared by two people in the portal.
    return !nL.includes(' ') && nL === mFirst && firstNameIsUsable(nL);
  });
}

/**
 * Every roster member who owns this task.
 *
 * Ask this, never `matchMemberByName(t.ownerName)`, when deciding whose task it is.
 * `ownerName` is the FIRST owner only, and 44% of tasks here have more than one — so
 * name-matching alone answered "whose task is this" with one arbitrary owner and hid it
 * from the rest. See Task.owners in lib/types.ts for the measured damage.
 *
 * Prefers `owners` (emails, exact). Falls back to name-matching when it is absent, which
 * covers a task cached by an older build and every task constructed in a test.
 */
export function taskOwnerMembers(t: Task): Member[] {
  if (t.owners?.length) {
    const out: Member[] = [];
    for (const o of t.owners) {
      const byEmail = o.email
        ? ALL_MEMBERS.find((m) => (m.email || '').toLowerCase() === o.email)
        : null;
      const m = byEmail || matchMemberByName(o.name);
      if (m && !out.some((x) => x.name === m.name)) out.push(m);
    }
    if (out.length) return out;
  }
  const single = matchMemberByName(t.ownerName);
  return single ? [single] : [];
}

/** Is `memberName` one of this task's roster owners? */
export function taskIsOwnedBy(t: Task, memberName: string): boolean {
  return taskOwnerMembers(t).some((m) => m.name === memberName);
}

export function getTrackedTasks(tasks: Task[], user: CurrentUser): Task[] {
  // Every branch below asks about ALL owners, not just the first. A task co-owned by
  // someone on your team and someone outside it is still your team's task.
  // Partners + Controllers: see all tracked team members
  if (isFullAccess(user.role)) {
    return tasks.filter((t) => taskOwnerMembers(t).length > 0);
  }
  if (isManager(user.role)) {
    const canSee = user.can_see || [];
    return tasks.filter((t) => taskOwnerMembers(t).some(
      (m) => m.team === user.team || canSeeMatch(m.name, canSee),
    ));
  }
  // Member: own tasks + anyone in can_see list
  const canSee = user.can_see || [];
  return tasks.filter((t) => taskOwnerMembers(t).some(
    (m) => m.name === user.name || canSeeMatch(m.name, canSee),
  ));
}

export function getOwnTasks(tasks: Task[], user: CurrentUser): Task[] {
  return tasks.filter((t) => taskIsOwnedBy(t, user.name));
}

/**
 * Board rows the viewer may see, grouped by team, in roster order.
 * Mirrors the timelog/visibility model: partner+controller → everyone;
 * manager → own team (+ can_see); member → self. Was visibleBoardMembers
 * at index.html:3783.
 */
/**
 * The roster email addresses a viewer is entitled to act on, lower-cased.
 *
 * Ported from allowedOwnerEmails() in the Cloudflare worker (v27.60), with one
 * correction for this codebase: over there `can_see` held EMAIL addresses and was added
 * verbatim. Here it holds NAMES ('Karan', 'Lakshya Dadhich' — see Shweta's entry), so
 * adding the raw strings would have produced a set containing names that match no email
 * and silently granted nothing. It is resolved through canSeeMatch() against the roster
 * instead, which is the same rule the visibility helpers below already use.
 *
 * Always contains the viewer's own address, so a member gets exactly themselves.
 */
export function allowedOwnerEmails(user: CurrentUser): Set<string> {
  const me = (user.email || '').toLowerCase();
  const allowed = new Set<string>();
  if (me) allowed.add(me);

  const team = user.team || ALL_ROSTER.find((r) => (r.email || '').toLowerCase() === me)?.team || null;
  if (isManager(user.role) && team) {
    for (const r of ALL_ROSTER) if (r.team === team && r.email) allowed.add(r.email.toLowerCase());
  }

  const canSee = user.can_see || [];
  if (canSee.length) {
    for (const r of ALL_ROSTER) {
      if (r.email && canSeeMatch(r.name, canSee)) allowed.add(r.email.toLowerCase());
    }
  }
  return allowed;
}

export function visibleBoardMembers(user: CurrentUser): Record<string, Member[]> {
  const roster = ALL_MEMBERS.filter((m) => m.role === 'manager' || m.role === 'member');
  let vis: Member[];
  if (isFullAccess(user.role)) vis = roster;
  else if (isManager(user.role)) {
    vis = roster.filter((m) => m.team === user.team ||
                               canSeeMatch(m.name, user.can_see || []) ||
                               m.name === user.name);
  } else {
    vis = roster.filter((m) => m.name === user.name);
  }
  const byTeam: Record<string, Member[]> = {};
  vis.forEach((m) => { (byTeam[m.team || 'Other'] ||= []).push(m); });
  return byTeam;
}

// ═══════════════════════════════════════════════════════════
// TAB SET BY ROLE (was getTabsForRole)
// ═══════════════════════════════════════════════════════════
export function getTabsForRole(role: Role | null, name: string): Tab[] {
  // 'My Work' is first for every role (v27.52): the question people open this with is
  // "what is on MY plate", and every other tab answers a wider one.
  if (isFullAccess(role)) return [
    { id: 'mywork',   label: 'My Work',                                icon: '🙋' },
    { id: 'board',    label: 'Board',                                  icon: '🗂️' },
    { id: 'active',   label: 'Active Now',                             icon: '⚡' },
    { id: 'today',    label: 'Today',                                  icon: '☀️' },
    { id: 'tomorrow', label: 'Tomorrow',                               icon: '🌅' },
    { id: 'week',     label: 'This Week',                              icon: '📅' },
    // v30 (glass revamp): read-only aggregate over the SAME tracked set every other tab
    // uses. Leaders and managers only — it reports completion by person and open work by
    // client, which is a view of the team rather than of your own plate, and members do
    // not see the team.
    { id: 'insights', label: 'Insights',                               icon: '📈' },
    { id: 'overdue',  label: 'Pending / Overdue',                      icon: '🔴' },
    { id: 'stalled',  label: 'Gone Quiet (14d+)',                      icon: '🕸️' },
    { id: 'alerts',   label: getDisplayLabel(role, name, 'alertsTab'), icon: '🔔' },
    { id: 'all',      label: 'All Tasks',                              icon: '📋' },
    { id: 'undated',  label: 'No Due Date',                            icon: '📌' },
  ];
  if (isManager(role)) return [
    { id: 'mywork',   label: 'My Work',          icon: '🙋' },
    { id: 'board',    label: 'Board',            icon: '🗂️' },
    { id: 'active',   label: 'Active Now',       icon: '⚡' },
    { id: 'today',    label: 'Today',            icon: '☀️' },
    { id: 'tomorrow', label: 'Tomorrow',         icon: '🌅' },
    { id: 'week',     label: 'This Week',        icon: '📅' },
    { id: 'insights', label: 'Insights',         icon: '📈' },
    { id: 'overdue',  label: 'Pending / Overdue', icon: '🔴' },
    { id: 'stalled',  label: 'Gone Quiet (14d+)', icon: '🕸️' },
    { id: 'all',      label: 'All Tasks',        icon: '📋' },
    { id: 'undated',  label: 'No Due Date',      icon: '📌' },
  ];
  return [
    { id: 'mywork',   label: 'My Work',        icon: '🙋' },
    { id: 'board',    label: 'My Board',       icon: '🗂️' },
    { id: 'active',   label: 'My Active Work', icon: '⚡' },
    { id: 'today',    label: 'My Tasks Today', icon: '☀️' },
    { id: 'week',     label: 'My Week',        icon: '📅' },
    { id: 'overdue',  label: 'My Pending',     icon: '🔴' },
    { id: 'all',      label: 'All My Tasks',   icon: '📋' },
    { id: 'undated',  label: 'No Due Date',    icon: '📌' },
  ];
}
