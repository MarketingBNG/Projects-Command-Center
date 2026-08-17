'use client';

// Port of openSettings / closeSettings (index.html:4359-4435).
//
// Three sections from the old panel are gone, and each for a reason rather than an
// omission:
//   * "Zoho Connection → Fetch Projects" — the browser no longer discovers projects.
//     /api/roster-tasks sweeps the whole portal server-side; that was the entire point
//     of it (the old 99-project client scan is what hit the rate limit).
//   * "Team Email Verification" — it wrote corrected emails back into an in-memory
//     copy of ROLES_CONFIG that vanished on reload. The roster is now one file and one
//     source; verifying it belongs in a script, not a button that appears to persist.
//   * The 🔑 service-token reconnect — the refresh token is server-side only now.

import { signOut } from 'next-auth/react';
import { useEffect, useState } from 'react';
import { avatarProps } from '@/lib/format';
import { ALL_MEMBERS, getDisplayLabel, isFullAccess } from '@/lib/roles';
import { loadSettings, saveSetting, TASK_CACHE_VERSION } from '@/lib/client-cache';
import type { CurrentUser } from '@/lib/types';

export default function SettingsPanel({
  user, open, onClose, onRefresh,
}: {
  user: CurrentUser; open: boolean; onClose: () => void; onRefresh: () => void;
}) {
  const [cfg, setCfg] = useState<Record<string, unknown>>({});

  // localStorage read lives in an effect, never in render.
  useEffect(() => { if (open) setCfg(loadSettings()); }, [open]);

  if (!isFullAccess(user.role)) return null;

  const set = (k: string, v: unknown) => { saveSetting(k, v); setCfg((c) => ({ ...c, [k]: v })); };
  const pollMinutes = Number(cfg.pollMinutes ?? 15);

  const clearData = () => {
    // Wipe the local caches, then let NextAuth clear the session cookie.
    ['task_cache', 'task_cache_version', 'zoho_project_meta', 'zoho_active_project_ids', 'cc_settings']
      .forEach((k) => localStorage.removeItem(k));
    signOut({ callbackUrl: '/' });
  };

  return (
    <div id="settings-panel" className={open ? 'open' : ''}>
      <div className="set-hdr">
        <h3 id="set-hdr-title">{getDisplayLabel(user.role, user.name, 'settingsTitle') || 'Settings'}</h3>
        <div className="dp-close" onClick={onClose}>✕</div>
      </div>

      <div className="set-body" id="settings-body">
        {/* "Show Completed Tasks" lived here and is gone. It wrote `showDone` to
            localStorage and no view ever read it — a switch that flipped, persisted,
            and changed nothing.
            It was a leftover from the architecture before the sweep, when the browser
            fetched every task and filtered locally. The client now asks for
            /api/roster-tasks?open=1 and the SERVER strips closed tasks on the wire,
            deliberately: ~24% of swept tasks are closed, and shipping them to be hidden
            in the browser invites a counting bug the first time someone sums the wrong
            array (see the note at app/api/roster-tasks/route.ts).
            So this was not a broken toggle to reconnect — reconnecting it would have
            inflated every count in the app by about a quarter. If "what did we actually
            finish?" is wanted, it belongs as its own view over the swept `closed` flag,
            not as a flag that contaminates the open-work numbers. */}
        <div className="set-sec">
          <h4>Display</h4>
          <div className="set-row">
            <div><div className="set-label">EOD Reminder (6 PM)</div></div>
            <div className={`toggle ${cfg.eod !== false ? 'on' : ''}`} id="tog-eod" onClick={() => set('eod', cfg.eod === false)} />
          </div>
        </div>

        <div className="sep" />

        <div className="set-sec">
          <h4>Auto-Refresh</h4>
          <div className="set-row">
            <div><div className="set-label">Refresh interval</div></div>
            <select
              value={pollMinutes}
              onChange={(e) => set('pollMinutes', Number(e.target.value))}
              style={{ background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: '4px 8px', color: 'var(--text)', fontSize: 12 }}
            >
              <option value={5}>5 min</option>
              <option value={15}>15 min (recommended)</option>
              <option value={30}>30 min</option>
            </select>
          </div>
          <div style={{ fontSize: 10, color: 'var(--text3)', marginTop: 4 }}>
            Zoho API limit: 100 calls/2 min. The server cache is 14 min, so anything
            faster than that just re-reads the same cached response.
          </div>
          <div className="set-row" style={{ marginTop: 8 }}>
            <div><div className="set-label" style={{ color: 'var(--text2)', fontSize: 11 }}>Force refresh now</div></div>
            <button
              className="btn" style={{ fontSize: 11, padding: '3px 10px' }}
              onClick={() => {
                ['task_cache', 'task_cache_version'].forEach((k) => localStorage.removeItem(k));
                onRefresh();
                onClose();
              }}
            >↻ Refresh</button>
          </div>
        </div>

        <div className="sep" />

        <div className="set-sec">
          <h4>Team Configuration</h4>
          <div style={{ fontSize: 12, color: 'var(--text2)', lineHeight: 1.6 }}>
            {ALL_MEMBERS.map((m) => {
              const { initials, style } = avatarProps(m.name, 20);
              return (
                <div key={m.name} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0' }}>
                  <div className="avatar" style={style}>{initials}</div>
                  <span>{m.name}</span>
                  <span style={{ fontSize: 10, color: 'var(--text3)', marginLeft: 'auto' }}>{m.role} · {m.team || ''}</span>
                </div>
              );
            })}
          </div>
          <div style={{ fontSize: 10, color: 'var(--text3)', marginTop: 8, lineHeight: 1.5 }}>
            This list is also the sign-in allow-list. Removing someone from
            <code style={{ fontFamily: 'var(--mono)', fontSize: 10 }}> lib/roles.ts </code>
            revokes their access at the next request.
          </div>
        </div>

        <div className="sep" />

        <div className="set-sec">
          <h4>Diagnostics</h4>
          <div className="set-row">
            <div><div className="set-label" style={{ fontSize: 11 }}>Task cache version</div></div>
            <div style={{ fontSize: 12, color: 'var(--text2)', fontFamily: 'var(--mono)' }}>{TASK_CACHE_VERSION}</div>
          </div>
          <a className="btn" href="/api/health" target="_blank" rel="noopener noreferrer" style={{ width: '100%', marginTop: 10, justifyContent: 'center' }}>
            🩺 Open health check
          </a>
        </div>

        <div className="sep" />

        <button className="btn danger" style={{ width: '100%' }} onClick={clearData}>
          Clear Local Data &amp; Sign Out
        </button>
      </div>
    </div>
  );
}
