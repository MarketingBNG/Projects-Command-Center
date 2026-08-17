'use client';

// Port of renderTopbar (public/index.html:2993-3020).
// The 🔑 service-token button is gone: the Zoho refresh token now lives server-side
// only and there is no browser OAuth flow left to drive from here.

import Clock from './Clock';
import { useStore } from '@/lib/store';
import { getDisplayLabel, isFullAccess } from '@/lib/roles';
import type { CurrentUser } from '@/lib/types';

export type SyncState = 'ok' | 'warn' | 'fail';

export default function Topbar({
  user, subtitle, alertCount, sync, syncText, onOpenSettings, onShowDebug, onSignOut,
}: {
  user: CurrentUser;
  subtitle: string;
  alertCount: number;
  sync: SyncState;
  syncText: string;
  onOpenSettings: () => void;
  onShowDebug: () => void;
  onSignOut: () => void;
}) {
  const { state, dispatch } = useStore();
  const full = isFullAccess(user.role);

  const tabLabels: Record<string, string> = {
    today: 'Today', tomorrow: 'Tomorrow', week: 'This Week',
    overdue: 'Pending & Overdue',
    alerts: getDisplayLabel(user.role, user.name, 'alertsTab') || 'Alerts',
    all: 'All Tasks', undated: 'No Due Date',
  };

  const dotClass = sync === 'ok' ? 'sync-dot' : `sync-dot ${sync === 'warn' ? 'yellow' : 'red'}`;

  return (
    <div id="topbar">
      <div>
        <div className="tb-title">{tabLabels[state.activeTab] || 'Tasks'}</div>
        <div className="tb-sub" id="tb-sub">{subtitle}</div>
      </div>
      <div style={{ flex: 1 }} />

      <Clock />
      <div className="sync-pill">
        <div className={dotClass} id="sync-dot" />
        <span id="sync-text">{syncText}</span>
      </div>

      {full && alertCount > 0 && (
        <div className="tb-alert-chip" onClick={() => dispatch({ type: 'switchTab', tab: 'alerts' })}>
          🔴 {alertCount} Alert{alertCount !== 1 ? 's' : ''}
        </div>
      )}
      {full && <button className="btn" onClick={onOpenSettings}>⚙</button>}
      <button className="btn" style={{ fontSize: 11 }} title="Show fetch debug info" onClick={onShowDebug}>🐛</button>
      <button className="btn danger" onClick={onSignOut}>Sign Out</button>
    </div>
  );
}
