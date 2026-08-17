'use client';

// Port of renderAlerts (index.html:3587-3606). Full-access only; the tab is not even
// offered to a manager or member (getTabsForRole), and this re-checks anyway rather
// than trusting the nav to be the boundary.

import { fmtDate } from '@/lib/format';
import { getAlertTasks } from '@/lib/tasks';
import { getDisplayLabel, isFullAccess } from '@/lib/roles';
import type { CurrentUser, Task } from '@/lib/types';

export default function Alerts({
  user, tracked, onOpen,
}: {
  user: CurrentUser; tracked: Task[]; onOpen: (id: string) => void;
}) {
  if (!isFullAccess(user.role)) {
    return (
      <div className="tab-panel active">
        <div className="access-denied"><div style={{ fontSize: 32 }}>🔒</div><div>Full-access only</div></div>
      </div>
    );
  }

  const alerts = getAlertTasks(tracked);
  const tabLabel = getDisplayLabel(user.role, user.name, 'alertsTab') || 'Alerts';

  return (
    <div className="tab-panel active">
      <div className="sec-hdr"><h2>{tabLabel}</h2><span className="cnt">{alerts.length}</span></div>
      {alerts.length ? alerts.map((a, i) => (
        <div key={`${a.type}-${a.task.zohoTaskId}-${i}`} className={`alert-card ${a.type}`} onClick={() => onOpen(a.task.zohoTaskId)}>
          <div className="ac-icon">{a.icon}</div>
          <div className="ac-body">
            <div className="ac-title">{a.title}</div>
            <div className="ac-desc">{a.desc}</div>
            <div className="ac-meta">{fmtDate(a.task.dueDate)} · {a.task.account || ''}</div>
          </div>
        </div>
      )) : (
        <div className="empty">
          <div className="empty-icon">✅</div>
          <div className="empty-title">All clear</div>
          <div>No alerts right now.</div>
        </div>
      )}
    </div>
  );
}
