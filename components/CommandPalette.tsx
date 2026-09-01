'use client';

// ⌘K / Ctrl+K — jump to a view, or find one task among 2,266.
//
// The gap this closes: every one of the eleven views was reachable only by clicking the
// sidebar or walking it with [ and ], and task search existed only INSIDE Board and All
// Tasks, over the rows that view had already filtered. So "where is the Nakoda Apparel
// task" had no answer short of guessing which tab it lived on. This searches the whole
// tracked set, whatever view is open, and opens the task's detail panel directly.
//
// Scope is `tracked`, never state.tasks: that is the same set every view is built from,
// so a member cannot reach a colleague's task through the palette that the board would
// not have shown them. The palette is a faster route to what someone can already see,
// not a second visibility model.
//
// ⌘K is handled here rather than in Shortcuts.tsx, which returns early on any modifier
// (deliberately — Ctrl+R and Cmd+1 belong to the browser). A chord is not a single-key
// shortcut and does not want that rule.

import { useEffect, useMemo, useState } from 'react';
import {
  CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem,
  CommandList, CommandSeparator,
} from '@/components/ui/command';
import { useStore } from '@/lib/store';
import { getTabsForRole } from '@/lib/roles';
import { daysLate, isOverdue, statLabel } from '@/lib/format';
import type { CurrentUser, Task } from '@/lib/types';

/** How many task matches to render. The full tracked set is ~2,270 rows and cmdk
 *  filters in the DOM, so handing it everything makes each keystroke re-layout
 *  thousands of nodes. Ranked and capped here instead. */
const MAX_TASKS = 40;

export default function CommandPalette({
  user, tracked, onOpenTask, onNewTask, onOpenRequests, onOpenSettings, onRefresh,
  canCreate, disabled,
}: {
  user: CurrentUser;
  tracked: Task[];
  onOpenTask: (zohoTaskId: string) => void;
  onNewTask: () => void;
  onOpenRequests: () => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
  canCreate: boolean;
  /** A modal is already open. The palette stays shut rather than stacking on it. */
  disabled: boolean;
}) {
  const { state, dispatch } = useStore();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'k' || !(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      setOpen((v) => !v);   // `showing` below is what gates it on `disabled`
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // DERIVED, not synced. This was `useEffect(() => { if (disabled) setOpen(false) })`,
  // which stores in state something already knowable from a prop — and React's
  // set-state-in-effect rule is right that it costs an extra render pass to reach a
  // conclusion the render could have drawn itself. The dialog is shut whenever a modal is
  // already open, whatever `open` happens to hold; `open` keeps meaning only "the user
  // asked for the palette".
  const showing = open && !disabled;

  const tabs = useMemo(() => getTabsForRole(user.role, user.name), [user.role, user.name]);

  // Ranked, not merely filtered. Someone typing a client name wants that client's
  // overdue work first — a match sorted alphabetically buries the thing they were
  // worried about under twelve rows of the same client's completed admin.
  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (needle.length < 2) return [];
    const scored: { t: Task; score: number }[] = [];
    for (const t of tracked) {
      const name = (t.name || '').toLowerCase();
      const acct = (t.account || t.project || '').toLowerCase();
      const who = (t.ownerName || '').toLowerCase();
      let score = 0;
      if (name.startsWith(needle)) score = 100;
      else if (name.includes(needle)) score = 70;
      else if (acct.startsWith(needle)) score = 60;
      else if (acct.includes(needle)) score = 40;
      else if (who.includes(needle)) score = 20;
      if (!score) continue;
      if (isOverdue(t.dueDate, t.progress)) score += 15;
      scored.push({ t, score });
    }
    scored.sort((a, b) => b.score - a.score || (a.t.name || '').localeCompare(b.t.name || ''));
    return scored.slice(0, MAX_TASKS).map((s) => s.t);
  }, [q, tracked]);

  const run = (fn: () => void) => { setOpen(false); setQ(''); fn(); };

  return (
    <CommandDialog
      open={showing}
      onOpenChange={(v) => { setOpen(v); if (!v) setQ(''); }}
      title="Command palette"
      description="Jump to a view, or search every task you can see"
      showCloseButton={false}
      className="max-w-[560px]"
      // shouldFilter off: the task list is already ranked above, and cmdk's own fuzzy
      // pass would reorder it back into something arbitrary. The view and action rows
      // are few enough to filter by hand against the same needle.
      commandProps={{ shouldFilter: false }}
    >
      <>
        <CommandInput
          placeholder="Search tasks, or jump to a view…"
          value={q}
          onValueChange={setQ}
        />
        <CommandList className="max-h-[420px]">
          <CommandEmpty>
            {q.trim().length < 2 ? 'Type at least two letters.' : 'Nothing matches.'}
          </CommandEmpty>

          {matches.length > 0 && (
            <CommandGroup heading={`Tasks · ${matches.length}${matches.length === MAX_TASKS ? '+' : ''}`}>
              {matches.map((t) => {
                const late = isOverdue(t.dueDate, t.progress) ? daysLate(t.dueDate) : 0;
                return (
                  <CommandItem
                    key={t.zohoTaskId}
                    value={t.zohoTaskId}
                    onSelect={() => run(() => onOpenTask(t.zohoTaskId))}
                    className="gap-2"
                  >
                    <span className="min-w-0 flex-1 truncate">{t.name || '(untitled)'}</span>
                    <span className="shrink-0 truncate text-[11px] text-[var(--gl-sub)]">
                      {t.account || t.project || ''}
                    </span>
                    {late > 0
                      ? <span className="shrink-0 text-[11px] font-semibold text-[var(--gl-red)]">{late}d late</span>
                      : <span className="shrink-0 text-[11px] text-[var(--gl-sub)]">{statLabel(String(t.status))}</span>}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          )}

          {(() => {
            const needle = q.trim().toLowerCase();
            const views = tabs.filter((t) => !needle || t.label.toLowerCase().includes(needle));
            if (!views.length) return null;
            return (
              <>
                {matches.length > 0 && <CommandSeparator />}
                <CommandGroup heading="Views">
                  {views.map((t, i) => (
                    <CommandItem
                      key={t.id}
                      value={`view-${t.id}`}
                      onSelect={() => run(() => dispatch({ type: 'switchTab', tab: t.id }))}
                      className="gap-2"
                    >
                      <span className="text-[15px]">{t.icon}</span>
                      <span className="flex-1">{t.label}</span>
                      {state.activeTab === t.id && (
                        <span className="text-[11px] text-[var(--gl-sub)]">current</span>
                      )}
                      {i < 9 && <span className="text-[11px] text-[var(--gl-sub)]">{i + 1}</span>}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            );
          })()}

          {(() => {
            const needle = q.trim().toLowerCase();
            const actions: { id: string; label: string; hint: string; go: () => void }[] = [];
            if (canCreate) {
              actions.push({ id: 'new', label: 'New task', hint: 'n', go: onNewTask });
              actions.push({ id: 'req', label: 'Open requests', hint: '', go: onOpenRequests });
            }
            actions.push({ id: 'refresh', label: 'Refresh from Zoho', hint: 'r', go: onRefresh });
            actions.push({ id: 'settings', label: 'Settings', hint: '', go: onOpenSettings });
            const shown = actions.filter((a) => !needle || a.label.toLowerCase().includes(needle));
            if (!shown.length) return null;
            return (
              <>
                <CommandSeparator />
                <CommandGroup heading="Actions">
                  {shown.map((a) => (
                    <CommandItem key={a.id} value={`action-${a.id}`} onSelect={() => run(a.go)}>
                      <span className="flex-1">{a.label}</span>
                      {a.hint && <span className="text-[11px] text-[var(--gl-sub)]">{a.hint}</span>}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            );
          })()}
        </CommandList>
        {/* The hint line is LITERAL, spelled exactly as spec section 7 requires. It is
            the only place the app tells anyone that 1-6 switch views, and the shortcut
            works everywhere, not just in here - which is what "anywhere" is doing in
            the sentence. 12px, like everything else. */}
        <div className="border-t border-[var(--gl-line)] px-[18px] py-2.5 text-[12px] text-[var(--gl-sub)]">
          ↑↓ navigate · Enter open · Esc close · 1–6 switch views anywhere
        </div>
      </>
    </CommandDialog>
  );
}
