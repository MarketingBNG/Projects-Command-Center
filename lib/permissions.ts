// Client-side edit checks. Port of canEditTask (index.html:2835).
//
// These are UI affordances, NOT the security boundary. The boundary is the role write
// guard in app/api/zoho/[...path]/route.ts, which runs on the server before anything
// reaches Zoho. Hiding a button is convenience; a stale tab, a cached page or a direct
// call would all bypass a UI-only guard, which is why v27.5 made the server fail
// closed rather than trusting the client's idea of its own role.

import { isFullAccess, isManager, matchMemberByName } from './roles.ts';
import type { CurrentUser, Task } from './types.ts';

export function canWriteTask(user: CurrentUser, task: Task): boolean {
  if (isFullAccess(user.role) || isManager(user.role)) return true;
  // A member may edit only their own tasks. The old version did a substring match on
  // the owner's first name, which would let "Manish Rajwani" pass as "Manish Thakur".
  // matchMemberByName already refuses ambiguous first names, so route through it.
  const owner = matchMemberByName(task.ownerName);
  return !!owner && owner.name === user.name;
}
