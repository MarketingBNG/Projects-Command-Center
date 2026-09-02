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
import { cn } from '@/lib/utils';
import { ActionButton } from '@/components/ui/action';
import { Listbox } from '@/components/ui/listbox';
import { Avatar } from '@/components/ui/layout';
import { useState } from 'react';
import { avatarProps } from '@/lib/format';
import { useTheme } from './ThemeProvider';
import { ALL_MEMBERS, getDisplayLabel, isFullAccess } from '@/lib/roles';
import { loadSettings, saveSetting, TASK_CACHE_VERSION } from '@/lib/client-cache';
import type { CurrentUser } from '@/lib/types';

export default function SettingsPanel({
  user, open, onClose, onRefresh,
}: {
  user: CurrentUser; open: boolean; onClose: () => void; onRefresh: () => void;
}) {
  // Re-read on OPEN, adjusted during render. This was
  //   useEffect(() => { if (open) setCfg(loadSettings()); }, [open]);
  // so the first render of an opened panel showed the settings as they were when it last
  // closed — stale toggles, for one frame, on the screen whose entire job is telling you
  // the current configuration.
  //
  // loadSettings() reads localStorage, which is fine here: this panel only ever renders on
  // the client (AppShell mounts behind a session, so it is never in the server HTML), and
  // the reader is wrapped against a private window or blocked site data.
  const theme = useTheme();
  const [cfg, setCfg] = useState<Record<string, unknown>>(() => (open ? loadSettings() : {}));
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setCfg(loadSettings());
  }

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
    // z-[100] is load-bearing and must stay below the modals: components/modals/
    // Overlay.tsx pins dialogs at z-[200] precisely so they open in FRONT of this
    // drawer. Raising it here would put the drawer over every modal.
    // The slide is a transform toggle, not a mount — closing unmounts nothing, so the
    // 250ms transition still plays on the way out.
    //
    // --gl-pop, NOT --gl-card. This drawer floats OVER the views, and --gl-card is 55%
    // white in the light theme — the right value for a card, which has nothing behind it
    // but the canvas, and the wrong one for anything with the page under it: the team
    // list and the Today panel read straight through the settings labels. Blur softens
    // what shows through; it does not stop it being there. Same defect and same fix as
    // the menus and dialogs in ed9f798 — this drawer was the one surface it missed.
    <div
      id="settings-panel"
      className={`fixed inset-y-0 right-0 z-[100] flex w-[360px] flex-col
        border-l border-[var(--gl-line)] bg-[var(--gl-pop)] gl-blur shadow-[var(--gl-shadow)]
        transition-transform duration-[250ms] ${open ? 'translate-x-0' : 'translate-x-full'}`}
    >
      <div className="flex items-center gap-2.5 border-b border-[var(--gl-line)] px-5 py-4">
        <h3 id="set-hdr-title" className="flex-1 text-[15px] font-semibold">
          {getDisplayLabel(user.role, user.name, 'settingsTitle') || 'Settings'}
        </h3>
        <CloseX onClick={onClose} />
      </div>

      <div className="flex-1 overflow-y-auto px-[18px] py-[14px]" id="settings-body">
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
        <div className="mb-[22px]">
          <SetH4>Display</SetH4>
          <SetRow>
            <div><div className="flex-1 text-[13px] text-[var(--gl-ink)]">EOD Reminder (6 PM)</div></div>
            <Toggle on={cfg.eod !== false} id="tog-eod" label="EOD reminder at 6 PM" onClick={() => set('eod', cfg.eod === false)} />
          </SetRow>
        </div>

        <div className="my-2.5 h-px bg-[var(--gl-line)]" />

        {/* LEGIBILITY, and only legibility. Theme, accent and ambience live in the profile
            menu (components/ProfileMenu.tsx) and must NOT be duplicated here — spec §6 is
            explicit that two sets of the same display controls is the failure mode.
            This one is the exception because it is an accessibility control, and the first
            place someone looks for "make this readable" is Settings. It is the same state
            as the profile menu's switch, through the same provider, so the two cannot
            disagree. */}
        <div className="mb-[22px]">
          <SetH4>Legibility</SetH4>
          <SetRow>
            <div>
              <div className="flex-1 text-[13px] text-[var(--gl-ink)]">Reduce transparency</div>
              <div className="mt-0.5 text-[12px] text-[var(--gl-sub)]">
                Removes the blur and makes panels opaque.
              </div>
            </div>
            <Toggle
              on={theme.solidSurfaces}
              id="tog-solid"
              label="Reduce transparency"
              onClick={() => theme.setSolidSurfaces(!theme.solidSurfaces)}
            />
          </SetRow>
        </div>

        <div className="my-2.5 h-px bg-[var(--gl-line)]" />

        <div className="mb-[22px]">
          <SetH4>Auto-Refresh</SetH4>
          <SetRow>
            <div><div className="flex-1 text-[13px] text-[var(--gl-ink)]">Refresh interval</div></div>
            {/* The value is a NUMBER in settings and a string in the listbox, so it is
                converted at this boundary rather than the store being loosened. */}
            <Listbox
              value={String(pollMinutes)}
              onChange={(v) => set('pollMinutes', Number(v))}
              ariaLabel="Auto-refresh interval"
              options={[
                { value: '5', label: '5 min' },
                { value: '15', label: '15 min (recommended)' },
                { value: '30', label: '30 min' },
              ]}
            />
          </SetRow>
          <div style={{ fontSize: 10, color: 'var(--gl-sub)', marginTop: 4 }}>
            Zoho API limit: 100 calls/2 min. The server cache is 14 min, so anything
            faster than that just re-reads the same cached response.
          </div>
          <SetRow className="mt-2">
            <div><div className="flex-1 text-[11px] text-[var(--gl-sub)]">Force refresh now</div></div>
            <ActionButton
              className="px-2.5 py-[3px] text-[11px]"
              onClick={() => {
                ['task_cache', 'task_cache_version'].forEach((k) => localStorage.removeItem(k));
                onRefresh();
                onClose();
              }}
            >↻ Refresh</ActionButton>
          </SetRow>
        </div>

        <div className="my-2.5 h-px bg-[var(--gl-line)]" />

        <div className="mb-[22px]">
          <SetH4>Team Configuration</SetH4>
          <div style={{ fontSize: 12, color: 'var(--gl-sub)', lineHeight: 1.6 }}>
            {ALL_MEMBERS.map((m) => {
              const { initials, style } = avatarProps(m.name, 20);
              return (
                <div key={m.name} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0' }}>
                  <Avatar initials={initials} style={style} />
                  <span>{m.name}</span>
                  <span style={{ fontSize: 10, color: 'var(--gl-sub)', marginLeft: 'auto' }}>{m.role} · {m.team || ''}</span>
                </div>
              );
            })}
          </div>
          <div style={{ fontSize: 10, color: 'var(--gl-sub)', marginTop: 8, lineHeight: 1.5 }}>
            This list is also the sign-in allow-list. Removing someone from
            <code style={{ fontFamily: 'var(--mono)', fontSize: 10 }}> lib/roles.ts </code>
            revokes their access at the next request.
          </div>
        </div>

        <div className="my-2.5 h-px bg-[var(--gl-line)]" />

        <div className="mb-[22px]">
          <SetH4>Diagnostics</SetH4>
          <SetRow>
            <div><div className="flex-1 text-[11px] text-[var(--gl-ink)]">Task cache version</div></div>
            <div style={{ fontSize: 12, color: 'var(--gl-sub)', fontFamily: 'var(--mono)' }}>{TASK_CACHE_VERSION}</div>
          </SetRow>
          {/* asChild keeps this an <a> — it must stay a real link so "open in new tab"
              and middle-click work; a button with an onClick would break both. */}
          <ActionButton asChild className="mt-2.5 w-full justify-center">
            <a href="/api/health" target="_blank" rel="noopener noreferrer">🩺 Open health check</a>
          </ActionButton>
        </div>

        <div className="my-2.5 h-px bg-[var(--gl-line)]" />

        <ActionButton look="danger" className="w-full" onClick={clearData}>
          Clear Local Data &amp; Sign Out
        </ActionButton>
      </div>
    </div>
  );
}

// ── Local primitives for this panel ──────────────────────────────────────────
// These were .set-row / .set-sec h4 / .toggle / .dp-close. They stay local rather than
// moving to components/ui/layout.tsx because only this drawer and the detail flyout use
// them, and a shared module should hold things that are actually shared.

/** .set-sec h4 — the small uppercase section heading. */
function SetH4({ children }: { children: React.ReactNode }) {
  return (
    <h4 className="mb-2.5 text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--gl-sub)]">
      {children}
    </h4>
  );
}

/** .set-row — a label/control pair on a hairline. Last row in a section has none. */
function SetRow({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className={cn(
      'flex items-center gap-2.5 border-b border-[var(--gl-line)] py-2 last:border-b-0',
      className,
    )}>
      {children}
    </div>
  );
}

/**
 * .toggle — the 36x19 switch.
 *
 * The knob was a ::after pseudo-element sliding from left:2px to left:19px, which ports
 * directly to after:* utilities. Keeping it a pseudo-element rather than a real span
 * matters: this element is clickable, and an extra child would become a click target
 * that swallows the toggle's own handler on its edges.
 */
/**
 * A BUTTON with role="switch", not the `<div onClick>` this was.
 *
 * The old element had no role, no tabIndex and no key handler, so every toggle in this
 * drawer was unreachable by keyboard and announced as nothing by a screen reader — in an
 * app that is deliberately keyboard-first and ships a shortcuts modal. Spec §7 requires
 * aria-checked on toggles and a 44px hit target; the visible track stays 36x19 and the
 * button pads out around it, so nothing moves on screen.
 *
 * `label` is required rather than optional. A switch with no accessible name is the same
 * defect in a different place, and the visible text beside it lives in the caller.
 */
function Toggle({ on, id, label, onClick }: { on: boolean; id?: string; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      id={id}
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      className="grid h-11 shrink-0 cursor-pointer appearance-none place-items-center
        border-0 bg-transparent p-0 px-1"
    >
      <span
        className={cn(
          'relative block h-[19px] w-9 rounded-[10px] border transition-all duration-200',
          "after:absolute after:top-0.5 after:size-[13px] after:rounded-full after:transition-all after:duration-200 after:content-['']",
          on
            ? 'border-[var(--gl-acc-press)] bg-[var(--gl-pill-bg)] after:left-[19px] after:bg-[var(--gl-pill-fg)]'
            : 'border-[var(--gl-line2)] bg-[var(--gl-soft)] after:left-0.5 after:bg-[var(--gl-mut)]',
        )}
      />
    </button>
  );
}

/** .dp-close — the ✕ in a panel header. Shared with DetailPanel's header. */
export function CloseX({ onClick }: { onClick: () => void }) {
  return (
    <div
      onClick={onClick}
      className="shrink-0 cursor-pointer text-[20px] text-[var(--gl-sub)]
        transition-colors duration-150 hover:text-[var(--gl-ink)]"
    >
      ✕
    </div>
  );
}
