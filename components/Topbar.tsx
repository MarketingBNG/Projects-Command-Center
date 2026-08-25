'use client';

// Port of renderTopbar (public/index.html:2993-3020).
// The 🔑 service-token button is gone: the Zoho refresh token now lives server-side
// only and there is no browser OAuth flow left to drive from here.

import Clock from './Clock';
import { ActionButton } from '@/components/ui/action';
import { freshnessDisplay } from '@/lib/freshness';
import { useStore } from '@/lib/store';
import { getTabsForRole, isFullAccess } from '@/lib/roles';
import type { CurrentUser } from '@/lib/types';

export type SyncState = 'ok' | 'warn' | 'fail';

export default function Topbar({
  user, subtitle, alertCount, sync, syncText, unknownSince, onOpenSettings, onShowDebug, onSignOut,
}: {
  user: CurrentUser;
  subtitle: string;
  alertCount: number;
  sync: SyncState;
  syncText: string;
  /** When this tab first saw a snapshot with no build time — see lib/freshness.ts. */
  unknownSince: number | null;
  onOpenSettings: () => void;
  onShowDebug: () => void;
  onSignOut: () => void;
}) {
  const { state, dispatch } = useStore();
  const full = isFullAccess(user.role);

  // The title comes from getTabsForRole — the SAME list the sidebar builds its nav
  // from — rather than a hand-written map beside it. The map had no entry for `board`,
  // `active` or `stalled`, so all three fell through to the generic 'Tasks' fallback and
  // the Board's header read "Tasks" while the sidebar row beside it read "Board". A
  // second spelling of a list of tab names is the same mistake as a second spelling of a
  // status rule (see normStat in lib/format.ts); the fallback below now only fires for a
  // tab id that does not exist at all.
  //
  // getTabsForRole already applies the per-role label — Partner Alerts is "Partner
  // Alerts" for a partner and something else for a manager — which is what the
  // getDisplayLabel call here used to do for that one tab, and only that one.
  const tab = getTabsForRole(user.role, user.name).find((t) => t.id === state.activeTab);

  // v27.55 — one honest clock. While a sweep is running (`sync` is 'warn'/'fail') the
  // caller's own message wins, because it is reporting live progress. Otherwise the pill
  // reads the snapshot's real age, so it can never disagree with the stale banner.
  const fresh = freshnessDisplay(state.snapshotBuilt, unknownSince, full);
  const useOwn = sync !== 'ok' && !!syncText;
  const pillText = useOwn ? syncText : fresh.pillText;
  // The dot is 6px round and coloured by state. `fresh.dot` is '', 'yellow' or 'red',
  // which used to be appended as a class; here it maps to the token directly so the
  // colour lives with the markup rather than in a class name that has to be looked up.
  const DOT: Record<string, string> = {
    '': 'bg-[var(--green)]', yellow: 'bg-[var(--yellow)]', red: 'bg-[var(--red)]',
  };
  const dotColor = useOwn
    ? (sync === 'warn' ? DOT.yellow : DOT.red)
    : (DOT[fresh.dot || ''] ?? DOT['']);

  return (
    // id="topbar" is kept: it is a styling hook no longer, but #tb-sub, #sync-dot and
    // #sync-text are queried elsewhere and the harness hides .sync-pill by selector.
    <div id="topbar" className="flex min-h-[52px] flex-shrink-0 flex-wrap items-center gap-2.5
      border-b border-[var(--border)] bg-[var(--bg2)] px-5">
      <div>
        <div className="text-[15px] font-semibold text-[var(--text)]">{tab?.label || 'Tasks'}</div>
        <div className="text-[11px] text-[var(--text3)]" id="tb-sub">{subtitle}</div>
      </div>
      <div className="flex-1" />

      <Clock />
      <div className="sync-pill flex items-center gap-1.5 rounded-[20px] border
        border-[var(--border)] px-2.5 py-1 text-[12px] text-[var(--text2)]">
        <div className={`size-1.5 rounded-full ${dotColor}`} id="sync-dot" />
        <span id="sync-text">{pillText}</span>
      </div>

      {full && alertCount > 0 && (
        <div
          onClick={() => dispatch({ type: 'switchTab', tab: 'alerts' })}
          className="flex cursor-pointer items-center gap-1.5 rounded-[20px]
            border border-[rgba(239,68,68,.3)] bg-[rgba(239,68,68,.1)] px-3 py-1
            text-[12px] font-semibold text-[var(--red)] transition-colors duration-150
            hover:bg-[rgba(239,68,68,.2)]"
        >
          🔴 {alertCount} Alert{alertCount !== 1 ? 's' : ''}
        </div>
      )}
      {full && <ActionButton onClick={onOpenSettings}>⚙</ActionButton>}
      <ActionButton className="text-[11px]" title="Show fetch debug info" onClick={onShowDebug}>🐛</ActionButton>
      <ActionButton look="danger" onClick={onSignOut}>Sign Out</ActionButton>
    </div>
  );
}
