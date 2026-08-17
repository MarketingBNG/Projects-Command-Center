// Server-side scoping for the weekly timelog payload. Port of _worker.js:412-447.
//
// Scope on the way OUT, not on the way in. One cache key serves every viewer, so
// scoping before storage would let the first requester's permissions decide what
// everyone else sees.

import type { Role } from './types.ts';

export interface ScopedViewer { email: string; role: Role | null }

export function scopeTimelogPayload(raw: string, user: ScopedViewer | null | undefined): string {
  let d: Record<string, unknown>;
  try { d = JSON.parse(raw); } catch { return raw; }
  const all = (Array.isArray(d.roster) ? d.roster : []) as { email: string; name: string; logged: boolean }[];

  let visible: typeof all, scope: string;
  if (!user) { visible = []; scope = 'unidentified'; }
  else if (user.role === 'partner' || user.role === 'controller') { visible = all; scope = 'all'; }
  else {
    // Deliberately SELF for a manager too, not team — for TIME LOGS only.
    //
    // A leader sees their team's TASKS, and that is the board's whole purpose. Hours
    // are different: nothing in the UI draws a team-hours view for a leader, so
    // sending it would put their reports' timesheet totals on the wire for a screen
    // that never renders them. Data that no view consumes should not leave the server.
    // If you later want leaders to chase their own team's logging, widen this AND
    // build the view in the same change — never ship the payload ahead of the screen.
    visible = all.filter((r) => r.email.toLowerCase() === String(user.email).toLowerCase());
    scope = 'self';
  }

  const notAssessed = (d.notAssessed || []) as { name: string; reason: string }[];
  return JSON.stringify({
    ...d,
    scope,
    roster: visible,
    // Recomputed like notLogged — a member has no business receiving the list of
    // colleagues who were exempted any more than the list who were named.
    notAssessed: notAssessed.filter((n) => visible.some((v) => v.name === n.name)),
    // Recomputed from the VISIBLE set — deriving it from the full roster would leak
    // by omission: a member could count names they were never sent.
    notLogged: visible.filter((r) => !r.logged).map((r) => r.name),
  });
}
