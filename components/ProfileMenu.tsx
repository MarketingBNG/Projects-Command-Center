'use client';

// The avatar menu in the topbar. Spec §6 fixes the order: Theme → Ambience → the live
// "Now: …" line → Legibility → account items.
//
// THIS IS WHERE THE DISPLAY CONTROLS LIVE, and the only place. The spec says to move Theme
// and Ambience OUT of Settings; in this codebase they were never in Settings, so the rule
// that matters is the second half of it — do not add a duplicate set there. SettingsPanel
// keeps Legibility as a mirror of the one toggle below, because that one is an
// accessibility control and someone looking for it will look in Settings first.
//
// The account items at the bottom are what is left of components/Sidebar.tsx, which this
// revamp deletes: Add Task / Request a Task, Requests, Settings, Sign Out.

import { ACCENTS } from '@/lib/ambience';
import { Menu, MenuContent, MenuCount, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { useTheme } from './ThemeProvider';
import type { CurrentUser } from '@/lib/types';

export default function ProfileMenu({
  user, initials, roleLabel, full, canCreate, manager, requestCount,
  onAddTask, onRequestTask, onOpenRequests, onOpenSettings, onShowDebug, onSignOut,
}: {
  user: CurrentUser;
  initials: string;
  roleLabel: string;
  full: boolean;
  canCreate: boolean;
  manager: boolean;
  requestCount: number;
  onAddTask: () => void;
  onRequestTask: () => void;
  onOpenRequests: () => void;
  onOpenSettings: () => void;
  onShowDebug: () => void;
  onSignOut: () => void;
}) {
  const t = useTheme();

  return (
    <Menu>
      <MenuTrigger
        aria-label={`Account and display settings — ${user.name}, ${roleLabel}`}
        // appearance-none / border-0 / bg-transparent are load-bearing: globals.css does
        // not import Tailwind's Preflight, so a bare <button> keeps its user-agent chrome
        // and renders as a grey ButtonFace square. Same trap the old sidebar documented.
        className="grid size-11 shrink-0 cursor-pointer appearance-none place-items-center
          rounded-full border-0 bg-transparent p-0"
      >
        <span
          className="grid size-9 place-items-center rounded-full text-[12px] font-semibold
            tracking-[0.02em] text-[var(--gl-pill-fg)]"
          style={{ background: 'var(--gl-acc)' }}
        >
          {initials}
        </span>
      </MenuTrigger>

      <MenuContent className="min-w-[276px]">
        <div className="px-3 pb-2 pt-2.5">
          <div className="truncate text-[13px] font-semibold text-[var(--gl-ink)]">{user.name}</div>
          <div className="mt-0.5 truncate text-[12px] text-[var(--gl-sub)]">{roleLabel}</div>
        </div>

        <MenuSeparator />

        <MenuLabel>Theme</MenuLabel>
        <Segmented
          label="Theme"
          value={t.theme}
          onChange={(v) => t.setTheme(v as 'glass' | 'glassdark')}
          options={[{ value: 'glass', label: 'Glass' }, { value: 'glassdark', label: 'Glass dark' }]}
        />

        <MenuLabel>Accent</MenuLabel>
        {/* A radiogroup, not five buttons. Without the grouping a screen reader announces
            five unlabelled swatches with no sense that they are one choice, and the
            colour alone carries no name — hence the aria-label on each. */}
        <div role="radiogroup" aria-label="Accent colour" className="flex gap-1.5 px-2 pb-1">
          {ACCENTS.map((hex) => (
            <button
              key={hex}
              type="button"
              role="radio"
              aria-checked={t.accent === hex}
              aria-label={`Accent ${hex}`}
              onClick={() => t.setAccent(hex)}
              className="grid size-11 cursor-pointer appearance-none place-items-center
                rounded-full border-0 bg-transparent p-0"
            >
              <span
                className="block size-6 rounded-full"
                style={{
                  background: hex,
                  // The ring is the selected state, and it is drawn in ink rather than in
                  // the swatch's own colour: all five are pale by design, so a same-hue
                  // ring on a pale disc is invisible at this size.
                  boxShadow: t.accent === hex
                    ? '0 0 0 2px var(--gl-nav-bg), 0 0 0 4px var(--gl-ink)'
                    : '0 0 0 1px var(--gl-line2)',
                }}
              />
            </button>
          ))}
        </div>

        <MenuLabel>Ambience</MenuLabel>
        <Segmented
          label="Ambience"
          value={t.ambience}
          onChange={(v) => t.setAmbience(v as 'off' | 'time' | 'work')}
          options={[
            { value: 'off', label: 'Off' },
            { value: 'time', label: 'Time of day' },
            { value: 'work', label: 'Workload' },
          ]}
        />
        {/* The live label. Without it the two non-off modes are indistinguishable from each
            other and from a slightly odd background — the veil is capped at 18% precisely
            so it cannot shout, which means something has to say what it is doing. */}
        {t.veil && (
          <div className="px-3 pb-1 pt-2 text-[12px] text-[var(--gl-sub)]">
            Now: <span className="text-[var(--gl-ink)]">{t.veil.label}</span>
          </div>
        )}

        <MenuLabel>Legibility</MenuLabel>
        <Toggle
          label="Reduce transparency"
          on={t.solidSurfaces}
          onClick={() => t.setSolidSurfaces(!t.solidSurfaces)}
        />

        <MenuSeparator />

        {canCreate
          ? <MenuItem onSelect={onAddTask}>{manager ? 'Add task for my team' : 'Add task'}</MenuItem>
          : <MenuItem onSelect={onRequestTask}>Request a task</MenuItem>}
        {canCreate && (
          <MenuItem onSelect={onOpenRequests}>
            Requests
            {requestCount > 0 && <MenuCount>{requestCount}</MenuCount>}
          </MenuItem>
        )}
        {full && <MenuItem onSelect={onOpenSettings}>Settings</MenuItem>}
        {/* The bug button from the old topbar. It is available to every role, as it was —
            it writes counts to the console and is how a "why is this empty" report gets
            answered without a screen share. */}
        <MenuItem onSelect={onShowDebug}>Fetch debug info</MenuItem>
        <MenuItem onSelect={onSignOut} className="text-[var(--gl-red)]">Sign out</MenuItem>
      </MenuContent>
    </Menu>
  );
}

/** The Theme and Ambience pill groups. One component because spec §6 requires them to
 *  carry the SAME treatment — `flex:1`, a 999px radius and an accent border when on —
 *  and two copies would drift the first time one of them was adjusted. */
function Segmented({
  label, value, onChange, options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div role="group" aria-label={label} className="flex gap-1.5 px-2 pb-1">
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.value)}
            className={`min-h-11 flex-1 cursor-pointer appearance-none rounded-full border
              px-2 text-[12px] transition-colors ${
              on
                ? 'border-[var(--gl-pill-bg)] bg-[var(--gl-acc-soft)] font-semibold text-[var(--gl-ink)]'
                : 'border-[var(--gl-line2)] bg-transparent text-[var(--gl-sub)] hover:bg-[var(--gl-soft)] hover:text-[var(--gl-ink)]'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** The reduce-transparency switch. role="switch" + aria-checked, per spec §7. */
function Toggle({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onClick}
      className="flex min-h-11 w-full cursor-pointer appearance-none items-center justify-between
        gap-4 rounded-xl border-0 bg-transparent px-3 text-[13px] text-[var(--gl-ink)]
        hover:bg-[var(--gl-soft)]"
    >
      {label}
      <span
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
          on ? 'bg-[var(--gl-pill-bg)]' : 'bg-[var(--gl-line2)]'}`}
      >
        <span
          className={`absolute top-0.5 size-5 rounded-full transition-[left] ${
            on ? 'left-[22px] bg-[var(--gl-pill-fg)]' : 'left-0.5 bg-[var(--gl-nav-bg)] gl-blur'}`}
        />
      </span>
    </button>
  );
}
