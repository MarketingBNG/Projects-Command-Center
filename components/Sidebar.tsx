'use client';

// Port of renderSidebar (public/index.html:2896-2953). Same elements, same class
// names, same badge colour rules — the class names are the visual contract.

import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CHROME, MOVE, when } from '@/lib/motion';
import { useStore } from '@/lib/store';
import { findUserByEmail, isFullAccess, isManager, getDisplayLabel, getOwnTasks, getTabsForRole, getTrackedTasks } from '@/lib/roles';
import { VIEW_COUNT_HINT, viewCounts } from '@/lib/tasks';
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

  // ── COLLAPSE ────────────────────────────────────────────────────────────────
  // 220px of the 1024px narrow viewport was permanently spent on a nav list nobody
  // reads twice — and the board, the one view that genuinely wants the width, was
  // dropping its last two columns off-screen because of it.
  //
  // Starts EXPANDED and only narrows when this browser has been told to. Two reasons
  // it is not the other way round: a first-time viewer should see the labels, and
  // tools/visual/shoot.mjs names every screenshot from '.nav-item.active' innerText —
  // a default-collapsed sidebar would rename the entire baseline to 'unknown'.
  //
  // localStorage, not the store: it is a per-browser preference, not shared state, and
  // the reducer is replayed from the server payload on every sweep. Wrapped because a
  // private window or blocked site data makes the accessor itself throw.
  // Read ONCE, in a lazy initialiser, not in a mount effect. The effect version rendered
  // the sidebar expanded and then collapsed it a render later, which is a visible jump on
  // every page load for anyone who prefers it collapsed — and it set state synchronously
  // inside an effect, which is what the rule flags.
  //
  // Safe as a lazy initialiser because this component never renders on the server: AppShell
  // mounts only once useSession() reports a session, so there is no server HTML for the
  // client to disagree with. Still wrapped, because the accessor itself throws in a private
  // window or with site data blocked.
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('sb-collapsed') === '1'; } catch { return false; }
  });
  const toggle = () => setCollapsed((v) => {
    try { localStorage.setItem('sb-collapsed', v ? '0' : '1'); } catch { /* preference is lost, nothing else */ }
    return !v;
  });
  // Ctrl/Cmd+B. A chord, so it belongs here and not in Shortcuts.tsx, which returns
  // early on every modifier so the browser keeps Ctrl+R and Cmd+1.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'b' || !(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Honoured, not decorative: the screenshot harness runs with reducedMotion 'reduce',
  // and a width tween caught mid-flight lands in the PNG and reads as a layout change.
  const still = useReducedMotion();

  const tracked: Task[] = getTrackedTasks(state.tasks, user);

  const own = getOwnTasks(tracked, user);
  // One definition, in lib/tasks.ts, shared with the topbar — see the note there.
  const badges = viewCounts(tracked, own, { alertCount, boardFilter: state.boardFilter, user });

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
  // The roster's own initials when it has them — matchMemberByName's fallback splits on
  // spaces, which is wrong for the single-word names on this roster ('Khemchand').
  const initials = entry?.initials
    || user.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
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
    <motion.div
      id="sidebar"
      data-collapsed={collapsed ? '1' : undefined}
      className="flex shrink-0 flex-col overflow-hidden
        border-r border-[var(--border)] bg-[var(--bg2)]"
      // WIDTH, not transform. A translated sidebar would still occupy 220px of the
      // layout and the board beside it would gain nothing — the whole point is to give
      // those pixels to the content.
      initial={false}
      animate={{ width: collapsed ? 60 : 220 }}
      transition={when(still, MOVE)}
    >
      <div className={`flex items-center gap-1.5 border-b border-[var(--border)] pb-3 pt-4
        ${collapsed ? 'justify-center px-0' : 'px-4'}`}>
        <div className={`min-w-0 overflow-hidden ${collapsed ? 'hidden' : 'flex-1'}`}>
          <AnimatePresence initial={false}>
            {!collapsed && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={when(still, CHROME)}
              >
                <div className="whitespace-nowrap text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text3)]">
                  BNG Advisors · USAIndiaCFO
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-[14px] font-bold text-[var(--text)]">
                  <span className="sb-pulse" />Command Center
                </div>
              </motion.div>
            )}
          </AnimatePresence>

        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={toggle}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
              // appearance-none / bg-transparent / border-0 are load-bearing, not tidying:
              // globals.css deliberately does NOT import Tailwind's preflight, so a bare
              // <button> keeps its user-agent chrome — this rendered as a pale grey
              // ButtonFace square in the first screenshot.
              className="grid size-7 shrink-0 cursor-pointer appearance-none place-items-center
                rounded-[var(--radius)] border-0 bg-transparent p-0 text-[var(--text3)]
                transition-colors hover:bg-[var(--bg3)] hover:text-[var(--text)]"
            >
              {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">
            {collapsed ? 'Expand' : 'Collapse'} sidebar · ⌘B
          </TooltipContent>
        </Tooltip>
      </div>
      {/* The nav list scrolls; the footer below does not. Previously the whole column
          was one non-scrolling flex stack with a `flex-1` spacer, so at a laptop height
          (900px, and worse at 800) the footer was pushed past the bottom of a container
          with overflow:hidden — Settings and Sign Out were sliced in half and Sign Out
          was unreachable. min-h-0 is what lets a flex child actually shrink and scroll. */}
      <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="px-4 pb-1 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text3)]">
        {collapsed ? ' ' : 'Views'}
      </div>

      {tabs.map((t) => {
        const row = (
        <div
          key={t.id}
          id={`nav-${t.id}`}
          // Only the ACTIVE row gets a border, exactly as .nav-item.active did. The
          // obvious tidy-up — a transparent border on every row so heights match — was
          // tried and reverted: the extra 2px of horizontal border eats into the 220px
          // sidebar and tips "Pending / Overdue" onto a second line. The original
          // accepts the active row being 2px taller; so does this.
          className={`nav-item relative mx-2 my-px flex cursor-pointer items-center gap-[9px]
            rounded-[var(--radius)] py-[7px] text-[13px] font-medium
            transition-colors duration-150 ${collapsed ? 'justify-center px-0' : 'px-3'} ${
            state.activeTab === t.id
              ? 'active border border-[rgba(79,142,247,.2)] bg-[rgba(79,142,247,.15)] text-[var(--accent)]'
              : 'text-[var(--text2)] hover:bg-[var(--bg3)] hover:text-[var(--text)]'
          }`}
          onClick={() => dispatch({ type: 'switchTab', tab: t.id })}
          // A bare integer beside a tab name cannot say whether it counts something
          // narrower than the tab — My Work shows 3 against a view listing 23. This is
          // the sentence that says so, from the same map the numbers come from.
          title={VIEW_COUNT_HINT[t.id] ? `${t.label}: ${badges[t.id] ?? 0} ${VIEW_COUNT_HINT[t.id]}` : t.label}
        >
          <span className="shrink-0 text-[15px]">{t.icon}</span>
          {/* Removed from the DOM when collapsed rather than hidden with CSS: the
              screenshot harness reads '.nav-item.active' innerText to name its files,
              and clipped-but-present text would keep naming them while nothing on
              screen said it. Collapsed runs are opt-in (see the note on `collapsed`). */}
          {!collapsed && <span>{t.label}</span>}
          {!collapsed && (badges[t.id]
            ? <Badge tone={badgeClass(t.id)}>{badges[t.id]}</Badge>
            : <Badge tone="gray">0</Badge>)}
          {/* Collapsed, the count has nowhere to sit — so an unread-style dot carries
              the one fact that still matters at 60px: there is something in there. */}
          {collapsed && !!badges[t.id] && (
            <span className={`absolute right-1.5 top-1.5 size-1.5 rounded-full ${
              DOT_TONE[badgeClass(t.id)] ?? DOT_TONE.blue}`} />
          )}
        </div>
        );
        return collapsed ? (
          <Tooltip key={t.id}>
            <TooltipTrigger asChild>{row}</TooltipTrigger>
            <TooltipContent side="right">
              {t.label}
              {VIEW_COUNT_HINT[t.id] && (
                <span className="text-[var(--text3)]"> · {badges[t.id] ?? 0} {VIEW_COUNT_HINT[t.id]}</span>
              )}
            </TooltipContent>
          </Tooltip>
        ) : row;
      })}

      </div>

      <div className="shrink-0 border-t border-[var(--border)] p-2">
        {collapsed ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="mb-1 grid place-items-center py-2">
                <div className="grid size-7 place-items-center rounded-full bg-[var(--bg4)]
                  text-[10px] font-bold text-[var(--text2)]">
                  {initials}
                </div>
              </div>
            </TooltipTrigger>
            <TooltipContent side="right">{user.name} · {roleLabel}</TooltipContent>
          </Tooltip>
        ) : (
          <div className="mb-1 px-3 py-2">
            <div className="truncate text-[13px] font-semibold text-[var(--text)]">{user.name}</div>
            <div className="mt-px truncate text-[11px] text-[var(--text3)]">{roleLabel}</div>
          </div>
        )}
        {/* This used to open the real Add-Task form for members, whose save could only
            ever 403 — they are read-only in Zoho. v27.69 replaced it with a request that
            reaches a leader, so the affordance can now succeed. */}
        {canCreate ? (
          <SbAction collapsed={collapsed} icon="➕" label={manager ? 'Add Task for My Team' : 'Add Task'} onClick={onAddTask} />
        ) : (
          <SbAction collapsed={collapsed} icon="📝" label="Request a Task" onClick={onRequestTask} />
        )}
        {canCreate && (
          <SbAction collapsed={collapsed} icon="📥" label="Requests" onClick={onOpenRequests}>
            {requestCount > 0 && <Badge tone="blue">{requestCount}</Badge>}
          </SbAction>
        )}
        {full && <SbAction collapsed={collapsed} icon="⚙️" label="Settings" onClick={onOpenSettings} />}
        <SbAction collapsed={collapsed} icon="🚪" label="Sign Out" onClick={onSignOut} />
      </div>
    </motion.div>
  );
}

/** The collapsed-state dot, in the same tones as the badge it replaces. */
const DOT_TONE: Record<string, string> = {
  blue: 'bg-[var(--accent)]',
  red: 'bg-[var(--red)]',
  yellow: 'bg-[var(--yellow)]',
  gray: 'bg-[var(--bg4)]',
  orange: 'bg-[var(--orange)]',
};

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

/** A row in the footer block: Add Task, Requests, Settings, Sign Out.
 *
 *  `icon` and `label` are separate props rather than one children string because the
 *  collapsed rail renders the icon alone and puts the label in a tooltip — which is
 *  impossible when the two arrive pre-joined as "➕ Add Task". */
function SbAction({
  onClick, icon, label, collapsed, children,
}: {
  onClick: () => void;
  icon: string;
  label: string;
  collapsed: boolean;
  children?: React.ReactNode;
}) {
  const row = (
    <div
      onClick={onClick}
      title={collapsed ? undefined : label}
      className={`flex cursor-pointer items-center gap-2 rounded-[var(--radius)] py-1.5
        text-[12px] text-[var(--text2)] transition-colors duration-150
        hover:bg-[var(--bg3)] hover:text-[var(--text)]
        ${collapsed ? 'justify-center px-0' : 'px-3'}`}
    >
      <span className="shrink-0">{icon}</span>
      {!collapsed && <span className="truncate">{label}</span>}
      {!collapsed && children}
    </div>
  );
  return collapsed ? (
    <Tooltip>
      <TooltipTrigger asChild>{row}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  ) : row;
}
