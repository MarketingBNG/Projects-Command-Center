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
  /**
   * Additional email addresses that are genuinely THIS person, for sign-in.
   *
   * Exact strings only, added deliberately. This replaced a local-part prefix
   * heuristic in findUserByEmail that let four real non-roster accounts sign in as
   * roster members — see the note there. If someone cannot sign in, add their actual
   * address here after confirming it is them; do not reintroduce pattern matching.
   */
  emailAliases?: string[];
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
  /**
   * EVERY roster owner of this task, not just the one Zoho happened to list first.
   *
   * 44% of tasks in this portal are co-owned (3,005 of 6,831; mean 2.33 owners, up to
   * 6). `ownerName` above is the primary owner only, and while the sweep always stored
   * the full list, the client dropped it — so a co-owned task rendered under one person
   * and was invisible to everyone else who owned it. Measured on the live index, one
   * person owned 2,229 tasks and the dashboard showed 13 of them, 1,731 of the missing
   * ones still open.
   *
   * Optional because a task cached by an older build, or built in a test, has only
   * `ownerName`; the owner helpers in lib/roles.ts fall back to it.
   */
  owners?: {
    email: string;
    name: string;
    /** Zoho user id. The capacity strip keys on this, never on name — this portal has
     *  several people who share a first name. */
    zpuid?: string;
    /** This owner's own estimate for the task, Zoho "HH:MM". Empty when Zoho
     *  auto-derived it (v28: see the sweep's copy_task_duration gate). */
    work?: string;
  }[];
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
  /**
   * The task's start date. Never treat it as a deadline — the overdue predicates in
   * lib/format.ts read `dueDate` and must keep doing so, because a started task is not
   * a late one.
   *
   * It does not fill the gap left by missing due dates: measured 24 Aug 2026, Zoho sets
   * start and end together or not at all, so the 89% of open roster tasks with no
   * `dueDate` have no `startDate` either. `createdTime` is what those tasks have.
   */
  startDate?: string;
  /**
   * When Zoho created the task — present on every row. For the 89% of open roster tasks
   * carrying no date of any other kind, this is the only signal of how long the work
   * has been outstanding.
   */
  createdTime?: string;
  /** Subtask depth (0 = top level) and the parent's task id. The swept set stores
   *  subtasks — it always did — but without these they were indistinguishable from
   *  top-level work. */
  depth?: number;
  parentTaskId?: string;
  /** Zoho milestone and tasklist names. Empty when the task sits in neither. */
  milestone?: string;
  tasklist?: string;
  /** Hours actually booked to the task INCLUDING its subtasks, "H:MM". `logHours`
   *  counts only the task itself, so the two legitimately differ and neither is a
   *  substitute for the other. */
  actualHours?: string;
  /** 'billable' | 'non_billable' as Zoho spells it. */
  billingType?: string;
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
