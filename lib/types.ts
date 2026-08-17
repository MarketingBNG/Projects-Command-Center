// Shared task/roster shapes. These mirror what normalizeZohoTask produced in the
// old public/index.html — field names are unchanged so the localStorage task_cache
// and the /api/zoho responses stay compatible.

export type Role = 'partner' | 'controller' | 'manager' | 'member';

export interface RosterEntry {
  name: string;
  initials: string;
  email: string;
  role: Role;
  displayRole?: string;
  team: string | null;
  reportsTo?: string;
  zohoAlias?: string;
  /** Additive cross-team visibility. Never subtractive. */
  can_see?: string[];
  canLogTime?: boolean;
  noLogReason?: string;
  zpuid?: string;
}

/** RosterEntry with the derived avatar colour attached (see ALL_MEMBERS). */
export interface Member extends RosterEntry {
  color: string;
}

export type TaskStatus = 'open' | 'inprogress' | 'review' | 'done' | 'blocked';

export interface Task {
  id: string;
  zohoTaskId: string;
  name: string;
  status: TaskStatus | string;
  zohoStatus?: string;
  progress: number;
  dueDate: string;
  ownerName: string;
  ownerId?: string;
  ownerZpuid?: string;
  priority?: string;
  description?: string;
  /** CRM account name, filled by the /api/projects/meta join in AppShell. Falls back
   *  to the project title when the map has no row for this project. */
  account?: string;
  /** The Zoho project title. Distinct from `account` — the two were the same value
   *  until the project join landed. */
  project?: string;
  /** Service line and engagement partner, also from the project join. Optional because
   *  they are absent until that fetch resolves; they used to be read through an inline
   *  `as Task & { service?: string }` cast in two components instead. */
  service?: string;
  engPartner?: string;
  zohoProjectId?: string;
  zohoUrl?: string;
  /** Zoho's log_hours, whose shape varies by API version — always read it through
   *  logHoursText()/hasLoggedTime(), never String() it. See lib/tasks.ts. */
  logHours?: unknown;
  dirty?: boolean;
  pendingCreate?: boolean;
  lastUpdated?: string;
}

/** The signed-in identity. Replaces currentUser()'s localStorage read. */
export interface CurrentUser {
  email: string;
  role: Role | null;
  name: string;
  team: string;
  can_see?: string[];
}

export interface Tab {
  id: string;
  label: string;
  icon: string;
}

/** One row of /api/projects/meta, keyed by Zoho project id. The single-letter keys are
 *  the wire format — the map covers ~4,672 projects, so the names stay short. */
export interface ProjectMetaRow {
  /** project name */    n: string;
  /** CRM account */     c: string;
  /** CRM account url */ u: string;
  /** service line */    s: string;
  /** engagement partner */ p: string;
  /** department */      d: string;
  /** 1 when archived */ a: number;
}
