// Is a Zoho task one the viewer is entitled to see? Port of taskIsInScope() /
// taskOwnerEmails() from public/_worker.js:585-640 (v27.60 QA M1, v27.62 QA M2b).
//
// The proxy's write guard asks "may this role write at all"; this asks the narrower
// question "does this specific task belong to someone this viewer may see". Without it
// a signed-in member could read any task in the portal by id through /api/zoho, which
// the board itself would never show them.
//
// FAIL-CLOSED on every uncertainty — missing index, unparseable index, task not found.
// The one false deny is a task created since the last sweep; that resolves itself on the
// next sweep, whereas a false ALLOW hands one team another team's client work.

import { allowedOwnerEmails, isFullAccess } from './roles.ts';
import { ROSTER_TASKS_KEY } from './cache.ts';
import { kvGet } from './redis.ts';
import type { CurrentUser } from './types.ts';

const ROSTER_KEY = ROSTER_TASKS_KEY;

interface SweptTask {
  id?: string;
  pid?: string;
  oe?: string;
  owners?: { e?: string }[];
}

/** Every roster-owner email on a swept task. Unions `owners[].e` with the legacy
 *  single-owner `oe`, so a task matches whichever field a consumer leans on. */
export function taskOwnerEmails(t: SweptTask): string[] {
  const out: string[] = [];
  for (const o of t.owners || []) if (o?.e) out.push(String(o.e).toLowerCase());
  if (t.oe) out.push(String(t.oe).toLowerCase());
  return out;
}

async function readIndex(): Promise<SweptTask[] | null> {
  try {
    const raw = await kvGet(ROSTER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { tasks?: SweptTask[] };
    return Array.isArray(parsed.tasks) ? parsed.tasks : null;
  } catch {
    return null;
  }
}

/** True when `taskId` is owned by someone `user` may see. Fail-closed. */
export async function taskIsInScope(taskId: string, user: CurrentUser): Promise<boolean> {
  const tasks = await readIndex();
  if (!tasks) return false;
  const t = tasks.find((x) => String(x.id) === String(taskId));
  if (!t) return false;
  const allowed = allowedOwnerEmails(user);
  return taskOwnerEmails(t).some((e) => allowed.has(e));
}

/** The Zoho project ids a viewer's own work touches. Fail-closed: an unreadable index
 *  yields an empty set, so callers scope to nothing rather than to everything. */
export async function scopedProjectIds(user: CurrentUser): Promise<Set<string>> {
  const out = new Set<string>();
  const tasks = await readIndex();
  if (!tasks) return out;
  const allowed = allowedOwnerEmails(user);
  for (const t of tasks) {
    if (!t.pid) continue;
    if (taskOwnerEmails(t).some((e) => allowed.has(e))) out.add(String(t.pid));
  }
  return out;
}

/**
 * Trim the project→client map to what the viewer may see. Port of scopeProjectMeta()
 * from public/_worker.js (v27.66).
 *
 * The FULL map stays cached; only the wire is trimmed. Partner/controller get
 * everything. Everyone else gets just the projects their own work touches — client
 * names still render for their own tasks, but a member can no longer pull down the
 * firm's entire client list (7,000+ projects) from a dashboard that shows them a dozen.
 *
 * Takes and returns the raw JSON string so the caller's cache path is unchanged.
 */
export async function scopeProjectMeta(payload: string, user: CurrentUser): Promise<string> {
  if (isFullAccess(user.role)) return payload;

  let obj: { meta?: Record<string, unknown>; count?: number } ;
  try {
    obj = JSON.parse(payload);
  } catch {
    // Unparseable cache: hand back an empty map rather than the raw string, which would
    // ship the whole unscoped payload on exactly the path that is supposed to trim it.
    return JSON.stringify({ count: 0, meta: {}, scope: user.role });
  }

  const allowed = await scopedProjectIds(user);
  const filtered: Record<string, unknown> = {};
  for (const [pid, v] of Object.entries(obj.meta || {})) {
    if (allowed.has(String(pid))) filtered[pid] = v;
  }
  return JSON.stringify({ ...obj, meta: filtered, count: Object.keys(filtered).length, scope: user.role });
}
