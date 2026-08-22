'use client';

// Port of renderSidebar (public/index.html:2896-2953). Same elements, same class
// names, same badge colour rules — the class names are the visual contract.

import { useStore } from '@/lib/store';
import { findUserByEmail, isFullAccess, isManager, getDisplayLabel, getOwnTasks, getTabsForRole, getTrackedTasks } from '@/lib/roles';
import { activeNowTasks, stalledTasks } from '@/lib/tasks';
import { isOverdue, isThisWeek, isToday, isTomorrow } from '@/lib/format';
import type { CurrentUser, Task } from '@/lib/types';

function badgeClass(id: string): string {
  if (id === 'overdue') return 'red';
  if (id === 'alerts') return 'yellow';
  if (id === 'undated') return 'orange';
  return 'blue';
}

export default function Sidebar({
  user, alertCount, canCreate, requestCount, onAddTask, onRequestTask, onOpenRequests,
  onOpenSettings, onSignOut,
}: {
  user: CurrentUser;
  alertCount: number;
  /** False for members, who cannot write to Zoho at all. */
  canCreate: boolean;
  /** Open task requests waiting for this leader. 0 for members. */
  requestCount: number;
  onAddTask: () => void;
  onRequestTask: () => void;
  onOpenRequests: () => void;
  onOpenSettings: () => void;
  onSignOut: () => void;
}) {
  const { state, dispatch } = useStore();
  const tabs = getTabsForRole(user.role, user.name);
  const tracked: Task[] = getTrackedTasks(state.tasks, user);

  // v27.52: the My Work badge counts only what is actually pressing on YOUR plate —
  // overdue or due today — not every task you own, or it reads as a backlog and stops
  // meaning anything.
  const own = getOwnTasks(tracked, user);

  const badges: Record<string, number> = {
    mywork:   own.filter((t) => isOverdue(t.dueDate, t.progress) || isToday(t.dueDate)).length,
    today:    tracked.filter((t) => isToday(t.dueDate) || (t.progress > 0 && t.progress < 100 && !isOverdue(t.dueDate, t.progress))).length,
    tomorrow: tracked.filter((t) => isTomorrow(t.dueDate)).length,
    week:     tracked.filter((t) => isThisWeek(t.dueDate)).length,
    overdue:  tracked.filter((t) => isOverdue(t.dueDate, t.progress)).length,
    alerts:   alertCount,
    all:      tracked.length,
    undated:  tracked.filter((t) => !t.dueDate || t.dueDate === '').length,
    // v27.23: these were missing entirely, so the lookup was undefined and both tabs
    // rendered a hardcoded grey 0 while their views listed hundreds of tasks. Derived
    // from the SAME functions the views call — one source, or the two drift apart
    // again the moment either definition changes.
    active:   activeNowTasks(tracked).length,
    stalled:  stalledTasks(tracked, 14).length,
  };

  const full = isFullAccess(user.role);
  const manager = isManager(user.role);
  // The roster's own displayRole wins when it has one.
  //
  // getDisplayLabel() is keyed on ROLE, so every full-access account with role 'partner'
  // read "Partner" here regardless of who it belonged to. That is wrong for Karan, whose
  // entry says 'Developer': he holds the partner role for the ACCESS, and the label is
  // the part that should not follow it around. Akshay's entry says 'Partner' and Nidhi's
  // 'Strategic Associate & Controller', which is what getDisplayLabel returned for them
  // anyway, so nothing else on screen changes.
  //
  // Read from the roster rather than added to CurrentUser on purpose: this is a label, and
  // putting it in the session would make it look like something the server vouches for.
  // Permission is decided by user.role above; this line cannot affect it.
  const entry = findUserByEmail(user.email);
  const roleLabel = full
    ? (entry?.displayRole || getDisplayLabel(user.role, user.name, 'roleTitle'))
    : manager ? `${user.team} — Manager` : user.team;

  return (
    // .sb-pulse and the marker classes below are deliberate carve-outs, not misses:
    //   * .sb-pulse drives `animation: pulse 2s ...` against @keyframes pulse in the
    //     legacy layer. Tailwind ships its OWN --animate-pulse, so animate-[pulse_...]
    //     would silently bind to the wrong keyframes. IndexBuilding.tsx uses it too.
    //   * .nav-item / .active carry no styling any more but are kept as hooks:
    //     tools/visual/shoot.mjs waits on '.nav-item' and reads '.nav-item.active' to
    //     name every screenshot, so removing them blinds the whole harness.
    <div id="sidebar" className="flex w-[220px] min-w-[220px] flex-col overflow-hidden
      border-r border-[var(--border)] bg-[var(--bg2)]">
      <div className="border-b border-[var(--border)] px-4 pb-3 pt-4">
        <div className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text3)]">
          BNG Advisors · USAIndiaCFO
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[14px] font-bold text-[var(--text)]">
          <span className="sb-pulse" />Command Center
        </div>
      </div>
      <div className="px-4 pb-1 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text3)]">
        Views
      </div>

      {tabs.map((t) => (
        <div
          key={t.id}
          id={`nav-${t.id}`}
          // Only the ACTIVE row gets a border, exactly as .nav-item.active did. The
          // obvious tidy-up — a transparent border on every row so heights match — was
          // tried and reverted: the extra 2px of horizontal border eats into the 220px
          // sidebar and tips "Pending / Overdue" onto a second line. The original
          // accepts the active row being 2px taller; so does this.
          className={`nav-item mx-2 my-px flex cursor-pointer items-center gap-[9px]
            rounded-[var(--radius)] px-3 py-[7px] text-[13px] font-medium
            transition-colors duration-150 ${
            state.activeTab === t.id
              ? 'active border border-[rgba(79,142,247,.2)] bg-[rgba(79,142,247,.15)] text-[var(--accent)]'
              : 'text-[var(--text2)] hover:bg-[var(--bg3)] hover:text-[var(--text)]'
          }`}
          onClick={() => dispatch({ type: 'switchTab', tab: t.id })}
        >
          <span className="shrink-0 text-[15px]">{t.icon}</span><span>{t.label}</span>
          {badges[t.id]
            ? <Badge tone={badgeClass(t.id)}>{badges[t.id]}</Badge>
            : <Badge tone="gray">0</Badge>}
        </div>
      ))}

      <div className="flex-1" />

      <div className="border-t border-[var(--border)] p-2">
        <div className="mb-1 px-3 py-2">
          <div className="text-[13px] font-semibold text-[var(--text)]">{user.name}</div>
          <div className="mt-px text-[11px] text-[var(--text3)]">{roleLabel}</div>
        </div>
        {/* This used to open the real Add-Task form for members, whose save could only
            ever 403 — they are read-only in Zoho. v27.69 replaced it with a request that
            reaches a leader, so the affordance can now succeed. */}
        {canCreate ? (
          <SbAction onClick={onAddTask}>➕ {manager ? 'Add Task for My Team' : 'Add Task'}</SbAction>
        ) : (
          <SbAction onClick={onRequestTask}>📝 Request a Task</SbAction>
        )}
        {canCreate && (
          <SbAction onClick={onOpenRequests}>
            📥 Requests{requestCount > 0 && <Badge tone="blue">{requestCount}</Badge>}
          </SbAction>
        )}
        {full && <SbAction onClick={onOpenSettings}>⚙️ Settings</SbAction>}
        <SbAction onClick={onSignOut}>🚪 Sign Out</SbAction>
      </div>
    </div>
  );
}

/** The count pill. `margin-left:auto` is what pushes it to the right of a nav row. */
const BADGE_TONE: Record<string, string> = {
  blue: 'bg-[var(--accent)] text-white',
  red: 'bg-[var(--red)] text-white',
  yellow: 'bg-[var(--yellow)] text-black',
  gray: 'bg-[var(--bg4)] text-[var(--text2)]',
  orange: 'bg-[var(--orange)] text-white',
};

function Badge({ tone, children }: { tone: string; children: React.ReactNode }) {
  return (
    <span className={`ml-auto min-w-[18px] rounded-[10px] px-1.5 py-px text-center
      text-[10px] font-bold ${BADGE_TONE[tone] ?? BADGE_TONE.gray}`}>
      {children}
    </span>
  );
}

/** A row in the footer block: Add Task, Requests, Settings, Sign Out. */
function SbAction({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <div
      onClick={onClick}
      className="flex cursor-pointer items-center gap-2 rounded-[var(--radius)] px-3 py-1.5
        text-[12px] text-[var(--text2)] transition-colors duration-150
        hover:bg-[var(--bg3)] hover:text-[var(--text)]"
    >
      {children}
    </div>
  );
}
