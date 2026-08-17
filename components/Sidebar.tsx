'use client';

// Port of renderSidebar (public/index.html:2896-2953). Same elements, same class
// names, same badge colour rules — the class names are the visual contract.

import { useStore } from '@/lib/store';
import { isFullAccess, isManager, getDisplayLabel, getTabsForRole, getTrackedTasks } from '@/lib/roles';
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
  user, alertCount, canCreate, onAddTask, onOpenSettings, onSignOut,
}: {
  user: CurrentUser;
  alertCount: number;
  /** False for members, who cannot write to Zoho at all. */
  canCreate: boolean;
  onAddTask: () => void;
  onOpenSettings: () => void;
  onSignOut: () => void;
}) {
  const { state, dispatch } = useStore();
  const tabs = getTabsForRole(user.role, user.name);
  const tracked: Task[] = getTrackedTasks(state.tasks, user);

  const badges: Record<string, number> = {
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
  const roleLabel = full
    ? getDisplayLabel(user.role, user.name, 'roleTitle')
    : manager ? `${user.team} — Manager` : user.team;

  return (
    <div id="sidebar">
      <div className="sb-logo">
        <div className="org">BNG Advisors · USAIndiaCFO</div>
        <div className="app"><span className="sb-pulse" />Command Center</div>
      </div>
      <div className="sb-section">Views</div>

      {tabs.map((t) => (
        <div
          key={t.id}
          id={`nav-${t.id}`}
          className={`nav-item${state.activeTab === t.id ? ' active' : ''}`}
          onClick={() => dispatch({ type: 'switchTab', tab: t.id })}
        >
          <span className="n-icon">{t.icon}</span><span>{t.label}</span>
          {badges[t.id]
            ? <span className={`n-badge ${badgeClass(t.id)}`}>{badges[t.id]}</span>
            : <span className="n-badge gray">0</span>}
        </div>
      ))}

      <div style={{ flex: 1 }} />

      <div style={{ padding: 8, borderTop: '1px solid var(--border)' }}>
        <div className="sb-user">
          <div className="u-name">{user.name}</div>
          <div className="u-role">{roleLabel}</div>
        </div>
        {/* "📝 Request a Task" used to sit here for members. It opened a form whose
            save could only ever 403 — members are read-only in Zoho (WRITE_ROLES).
            An action that cannot succeed is worse than an absent one. */}
        {canCreate && (
          <div className="sb-action" onClick={onAddTask}>
            ➕ {manager ? 'Add Task for My Team' : 'Add Task'}
          </div>
        )}
        {full && <div className="sb-action" onClick={onOpenSettings}>⚙️ Settings</div>}
        <div className="sb-action" onClick={onSignOut}>🚪 Sign Out</div>
      </div>
    </div>
  );
}
