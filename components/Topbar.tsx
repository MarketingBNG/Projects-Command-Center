'use client';

// The whole app chrome. This used to be a title bar beside a 220px left sidebar; the glass
// revamp deletes the sidebar and moves navigation up here as a centred pill group with a
// More dropdown (spec §6).
//
// Left → right: logo pill · spacer · nav pills · spacer · sync label · alerts bell · avatar.
//
// TWO HOOKS IN HERE ARE HARNESS CONTRACTS, NOT STYLING:
//   * `.nav-item` and `.active` moved onto the pills from the old sidebar rows.
//     tools/visual/shoot.mjs waits on '.nav-item' and names EVERY screenshot from
//     '.nav-item.active' innerText. Drop them and the entire baseline renames to
//     'unknown' and the diff is pure noise.
//   * `.sync-pill` is in that file's VOLATILE list and is hidden before each shot, because
//     "Synced 3m ago" changes between runs. The sync label keeps the class even though it
//     is no longer pill-shaped.

import { useMemo } from 'react';
import { Bell, ChevronDown, RefreshCw } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { FADE, when } from '@/lib/motion';
import Clock from './Clock';
import ProfileMenu from './ProfileMenu';
import { Menu, MenuContent, MenuCount, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { freshnessDisplay } from '@/lib/freshness';
import { useStore } from '@/lib/store';
import { findUserByEmail, getDisplayLabel, getOwnTasks, getTabsForRole, getTrackedTasks, isFullAccess, isManager } from '@/lib/roles';
import { VIEW_COUNT_HINT, viewCounts } from '@/lib/tasks';
import type { CurrentUser, Task } from '@/lib/types';

export type SyncState = 'ok' | 'warn' | 'fail';

// The six that get a pill. Everything else falls into More.
//
// FILTERED AGAINST THE ROLE'S ACTUAL TABS, never used as the list itself: getTabsForRole
// gives partners 12 tabs, managers 10 and members 8, and members have no 'alerts' at all.
// Hardcoding the six the way the prototype does would render a dead Alerts pill for every
// member in the roster.
const PRIMARY = ['mywork', 'board', 'today', 'week', 'insights', 'alerts'];

/**
 * The active pill's BACKGROUND, as one element that moves between buttons.
 *
 * This is the whole mechanism, and the reason it is a component rather than a class:
 * there is exactly one of these in the nav at a time, and every instance shares
 * `layoutId`, so when it unmounts inside the old button and mounts inside the new one in
 * the same render, motion measures both boxes and slides the survivor between them. A
 * per-button `background` cannot do that no matter how it is transitioned — two
 * different elements fading in and out is a crossfade, not a movement, and reads as the
 * highlight blinking across the bar rather than travelling.
 *
 * It is absolutely positioned and BEHIND the label (the label gets `relative z-[1]`),
 * because the thing that slides must not carry the text with it — the outgoing label has
 * to stay put and fade to its resting colour while the pill leaves.
 *
 * Reduced motion gets STILL via when(), which places the pill on the new tab in the same
 * frame. That is not a courtesy: shoot.mjs captures with reducedMotion 'reduce' and names
 * every shot from '.nav-item.active', so a pill still in flight would land mid-bar in the
 * baseline.
 */
function NavPill({ still }: { still: boolean | null }) {
  return (
    <motion.span
      layoutId="nav-pill"
      aria-hidden
      className="absolute inset-0 rounded-full bg-[var(--gl-pill-bg)]"
      // FADE, not MOVE: the pill travels the width of the nav, and 260ms of it is long
      // enough that the label it passes over sits in its resting grey against the
      // highlight and reads as muddy. Shorter is the whole fix — nothing about the
      // movement changes, there is just less time to look at the awkward frame.
      transition={when(still, FADE)}
    />
  );
}

/** Snapshot-age tones for the sync label, keyed by freshnessDisplay()'s `dot`. */
const FRESH_TONE = { yellow: 'var(--gl-amber)', red: 'var(--gl-red)' };

export default function Topbar({
  user, alertCount, canCreate, requestCount, sync, syncText, unknownSince,
  onRefresh, onAddTask, onRequestTask, onOpenRequests, onOpenSettings, onShowDebug, onSignOut,
}: {
  user: CurrentUser;
  alertCount: number;
  /** False for members, who cannot write to Zoho at all. */
  canCreate: boolean;
  /** Open task requests waiting for this leader. 0 for members. */
  requestCount: number;
  sync: SyncState;
  syncText: string;
  /** When this tab first saw a snapshot with no build time — see lib/freshness.ts. */
  unknownSince: number | null;
  onRefresh: () => void;
  onAddTask: () => void;
  onRequestTask: () => void;
  onOpenRequests: () => void;
  onOpenSettings: () => void;
  onShowDebug: () => void;
  onSignOut: () => void;
}) {
  const { state, dispatch } = useStore();
  const full = isFullAccess(user.role);
  const manager = isManager(user.role);

  const tabs = getTabsForRole(user.role, user.name);
  const primary = tabs.filter((t) => PRIMARY.includes(t.id));
  const overflow = tabs.filter((t) => !PRIMARY.includes(t.id));

  // The same counts the sidebar used to show, from the same function. Moved, not
  // reimplemented — a second spelling of a count is how two places start disagreeing.
  const tracked: Task[] = useMemo(() => getTrackedTasks(state.tasks, user), [state.tasks, user]);
  const badges = useMemo(
    () => viewCounts(tracked, getOwnTasks(tracked, user), { alertCount, boardFilter: state.boardFilter, user }),
    [tracked, user, alertCount, state.boardFilter],
  );

  // When a More item is the active view, the button wears that item's label instead of
  // "More" — otherwise the whole nav reads as if nothing is selected.
  const activeOverflow = overflow.find((t) => t.id === state.activeTab);

  const entry = findUserByEmail(user.email);
  const initials = entry?.initials
    || user.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const roleLabel = full
    ? (entry?.displayRole || getDisplayLabel(user.role, user.name, 'roleTitle'))
    : manager ? `${user.team} — Manager` : user.team;

  // v27.55 — one honest clock. While a sweep is running (`sync` is 'warn'/'fail') the
  // caller's own message wins, because it is reporting live progress. Otherwise the label
  // reads the snapshot's real age, so it can never disagree with the stale banner.
  const fresh = freshnessDisplay(state.snapshotBuilt, unknownSince, full);
  const useOwn = sync !== 'ok' && !!syncText;
  const syncLabel = useOwn ? syncText : fresh.pillText;
  const syncTone = useOwn
    ? (sync === 'warn' ? 'var(--gl-amber)' : 'var(--gl-red)')
    // fresh.dot is '' | 'yellow' | 'red'; the empty string is the healthy case, so the
    // lookup has to be able to miss and fall through to green rather than be indexed by
    // a key the map is required to have.
    : ((FRESH_TONE as Record<string, string>)[fresh.dot || ''] ?? 'var(--gl-green)');

  const go = (tab: string) => dispatch({ type: 'switchTab', tab });
  const still = useReducedMotion();

  return (
    <div
      id="topbar"
      // Not a card: the topbar sits ON the canvas, which is why the text tokens below are
      // --gl-on-canvas and --gl-sub rather than the card inks. Only the nav group and the
      // controls carry a surface.
      className="flex min-h-[64px] flex-shrink-0 flex-wrap items-center gap-3 px-5 py-2"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="sb-pulse" />
        <div className="min-w-0">
          <div className="truncate text-[12px] font-semibold uppercase tracking-[0.1em] text-[var(--gl-sub)]">
            BNG Advisors · USAIndiaCFO
          </div>
          <div className="truncate text-[14px] font-semibold text-[var(--gl-on-canvas)]">
            Command Center
          </div>
        </div>
      </div>

      <div className="flex-1" />

      {/* THE NAV GROUP. order-10/w-full is the mid-width behaviour from spec §6: below
          about 1100px the pills stop competing with the logo and the controls for the same
          row and take a full-width scrolling row of their own. */}
      <nav
        aria-label="Views"
        className="order-10 flex w-full items-center gap-1 overflow-x-auto rounded-full border
          border-[var(--gl-line)] bg-[var(--gl-nav-bg)] gl-blur p-1 shadow-[var(--gl-shadow)]
          xl:order-none xl:w-auto xl:overflow-visible"
      >
        {primary.map((t) => {
          const active = state.activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              id={`nav-${t.id}`}
              aria-current={active ? 'page' : undefined}
              onClick={() => go(t.id)}
              title={VIEW_COUNT_HINT[t.id] ? `${t.label}: ${badges[t.id] ?? 0} ${VIEW_COUNT_HINT[t.id]}` : t.label}
              // `relative` is load-bearing now — NavPill is inset-0 against this button.
              // The active branch no longer sets a background; the pill IS the background.
              className={`nav-item ${active ? 'active' : ''} relative flex min-h-11 shrink-0
                cursor-pointer appearance-none items-center gap-1.5 whitespace-nowrap rounded-full
                border-0 bg-transparent px-4 text-[13px] transition-colors ${
                active
                  ? 'font-semibold text-[var(--gl-pill-fg)]'
                  : 'font-medium text-[var(--gl-sub)] hover:bg-[var(--gl-soft)] hover:text-[var(--gl-ink)]'
              }`}
            >
              {active && <NavPill still={still} />}
              <span className="relative z-[1]">{t.label}</span>
              {/* Alerts is the one pill that carries a count. The others have one too, but
                  putting six numbers in the group turns a navigation bar into a dashboard
                  and none of them reads. The rest live in More, where there is room, and
                  in the title above. */}
              {t.id === 'alerts' && alertCount > 0 && (
                <span
                  className="relative z-[1] grid h-[18px] min-w-[18px] place-items-center
                    rounded-full px-1 text-[12px] font-bold"
                  style={{
                    background: active ? 'var(--gl-pill-fg)' : 'var(--gl-acc)',
                    color: active ? 'var(--gl-pill-bg)' : 'var(--gl-pill-fg)',
                  }}
                >
                  {alertCount}
                </span>
              )}
            </button>
          );
        })}

        {overflow.length > 0 && (
          <Menu>
            <MenuTrigger
              // The `.nav-item active` pair goes on the TRIGGER when a More item is
              // selected, not on the item inside the closed menu — the harness reads the
              // visible active label, and the menu content is not in the DOM until opened.
              className={`nav-item ${activeOverflow ? 'active' : ''} relative flex min-h-11 shrink-0
                cursor-pointer appearance-none items-center gap-1 whitespace-nowrap rounded-full
                border-0 bg-transparent px-4 text-[13px] transition-colors ${
                activeOverflow
                  ? 'font-semibold text-[var(--gl-pill-fg)]'
                  : 'font-medium text-[var(--gl-sub)] hover:bg-[var(--gl-soft)] hover:text-[var(--gl-ink)]'
              }`}
            >
              {/* The SAME layoutId as the primary pills, deliberately. Jumping to a More
                  view (or back out of one) is the same navigation as any other, and the
                  highlight travelling to the end of the bar is what says the selection
                  went into the dropdown rather than away. */}
              {activeOverflow && <NavPill still={still} />}
              <span className="relative z-[1]">{activeOverflow?.label ?? 'More'}</span>
              <ChevronDown size={14} aria-hidden className="relative z-[1]" />
            </MenuTrigger>
            <MenuContent align="center">
              {overflow.map((t) => (
                <MenuItem
                  key={t.id}
                  onSelect={() => go(t.id)}
                  className={state.activeTab === t.id ? 'bg-[var(--gl-soft)] font-semibold text-[var(--gl-ink)]' : ''}
                >
                  {t.label}
                  <MenuCount>{badges[t.id] ?? 0}</MenuCount>
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        )}
      </nav>

      <div className="flex-1" />

      {/* Kept from the old topbar, and not part of spec §6's layout — the prototype has no
          clock. It stays because it is a real feature people read, and because #clock is in
          the screenshot harness's VOLATILE list: a per-second value would make every shot
          differ from every other one, and the mask is keyed on that ID. */}
      <Clock />

      {/* The sync label. A button, because it refreshes — it was a static pill before and
          the only way to force a refresh was the settings drawer. Hidden below the mobile
          breakpoint, per spec §6: it is the first thing worth dropping when the row is
          tight, because the stale banner says the same thing louder when it matters. */}
      <button
        type="button"
        onClick={onRefresh}
        title="Read-only mirror of Zoho Projects — click to refresh"
        className="sync-pill hidden min-h-11 cursor-pointer appearance-none items-center gap-1.5
          rounded-full border-0 bg-transparent px-2 text-[12px] text-[var(--gl-on-canvas)]
          hover:bg-[var(--gl-soft)] sm:flex"
      >
        <RefreshCw size={13} aria-hidden style={{ color: syncTone }} />
        <span id="sync-text">{syncLabel}</span>
      </button>

      {full && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={() => go('alerts')}
              aria-label={`${alertCount} partner alert${alertCount !== 1 ? 's' : ''} — open the alerts view`}
              className="relative grid size-11 cursor-pointer appearance-none place-items-center
                rounded-full border-0 bg-transparent p-0 text-[var(--gl-on-canvas)]
                hover:bg-[var(--gl-soft)]"
            >
              <Bell size={17} aria-hidden />
              {alertCount > 0 && (
                <span
                  className="absolute right-1.5 top-1.5 size-2 rounded-full"
                  style={{ background: 'var(--gl-red)' }}
                />
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent>{alertCount} alert{alertCount !== 1 ? 's' : ''}</TooltipContent>
        </Tooltip>
      )}

      <ProfileMenu
        user={user}
        initials={initials}
        roleLabel={roleLabel}
        full={full}
        canCreate={canCreate}
        manager={manager}
        requestCount={requestCount}
        onAddTask={onAddTask}
        onRequestTask={onRequestTask}
        onOpenRequests={onOpenRequests}
        onOpenSettings={onOpenSettings}
        onShowDebug={onShowDebug}
        onSignOut={onSignOut}
      />
    </div>
  );
}
