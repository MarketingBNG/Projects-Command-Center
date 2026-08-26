// Who may read whose scorecard. Port of canReadScorecard / SCORECARD_HONOURS_CAN_SEE
// (public/_worker.js:1609-1634, v30).
//
// DEFAULT DENY. A scorecard is the most personal thing this app holds — someone's own
// integrity score, their flags, the marks against them — so this returns false unless a
// rule says otherwise, and the route calls this rather than re-deriving the rule.
//
// THE DECISION THAT MATTERS (Akshay, 22 Aug 2026): `can_see` grants TASK visibility only,
// never a scorecard. Covering a colleague's work while they are on leave must not hand over
// their performance record. Only a real reporting line — their own manager — or a
// partner/controller sees someone else's score. Task visibility via can_see is unchanged.
//
// THIS IS NOT A LITERAL PORT, and the difference is deliberate. The worker computed
// allowedOwnerEmails() and then SUBTRACTED the can_see grants back out. That works there
// because its can_see holds email addresses; ours holds NAMES, matched through
// canSeeMatch() (see lib/roles.ts), so the same subtraction would compare names against
// emails, never match, and quietly grant every can_see colleague a scorecard they must not
// see. So the reporting line is asserted directly instead: same rule, expressed against the
// roster shape this repo actually has.

import { ALL_ROSTER, isFullAccess, isManager } from './roles.ts';
import type { CurrentUser } from './types.ts';

/**
 * Does can_see also grant the private scorecard? No — see above. Kept as one named switch
 * so the rule stays legible and is reversible in a line.
 */
export const SCORECARD_HONOURS_CAN_SEE = false;

/** The team someone belongs to, from the session or the roster. */
function teamOf(email: string, fallback: string | null): string | null {
  const entry = ALL_ROSTER.find((r) => (r.email || '').toLowerCase() === email);
  return entry?.team ?? fallback;
}

export function canReadScorecard(
  viewer: CurrentUser | null | undefined, targetEmail: string,
): boolean {
  if (!viewer) return false;
  const target = String(targetEmail || '').toLowerCase();
  if (!target) return false;

  // A partner or controller sees the firm. This is the same access they already have to
  // every task and every timelog.
  if (isFullAccess(viewer.role)) return true;

  const me = String(viewer.email || '').toLowerCase();
  if (!me) return false;

  // Always yourself. Someone must be able to see what is being said about them — a score
  // you cannot read is a score you cannot dispute.
  if (target === me) return true;

  // A manager sees their OWN TEAM, and only by the reporting line. Not can_see.
  if (!isManager(viewer.role)) return false;
  const myTeam = teamOf(me, viewer.team ?? null);
  if (!myTeam) return false;

  const targetEntry = ALL_ROSTER.find((r) => (r.email || '').toLowerCase() === target);
  if (!targetEntry) return false;                    // unknown target: fail closed
  if (targetEntry.team !== myTeam) return false;

  // A manager does not read another manager's scorecard just for sharing a team; that is a
  // peer, not a report. Partners are already handled above.
  if (targetEntry.role !== 'member') return false;

  return true;
}
