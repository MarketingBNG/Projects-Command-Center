'use client';

// Replaces renderCurrentTab's if/else chain (index.html:4538) with conditional
// render. The .tab-panel/.active pair is gone: it only ever meant display:none until
// active, this component always rendered it with `active`, and nothing else toggled it,
// but only the active one is mounted — the old code rendered every panel's HTML on
// every pass and hid the rest with display:none.

import { useCallback, useMemo, useRef, useState } from 'react';
import { useStore } from '@/lib/store';
import TaskTable, { type TtRowActions } from './TaskTable';
import BulkBar from './BulkBar';
import SavedViews, { type ListFilters } from './SavedViews';
import ActivityView from './views/ActivityView';
import Alerts from './views/Alerts';
import Board from './views/Board';
import Today from './views/Today';
import MyWork from './views/MyWork';
import Week from './views/Week';
import { isOverdue, isToday, isTomorrow } from '@/lib/format';
import type { CurrentUser, Member, Task } from '@/lib/types';

export default function TabPanels({
  user, tracked, onOpen, onManageLeave, onReschedule, onQuickAdd,
  onBulkSetDue, bulkBusy, rowActions, onGoToTab,
}: {
  user: CurrentUser;
  tracked: Task[];
  onOpen: (id: string) => void;
  onManageLeave: () => void;
  /** partner/controller only — see Board. */
  onReschedule?: (task: Task, targetIso: string) => void;
  /** leaders only — see MemberTaskBox. */
  onQuickAdd?: (member: Member) => void;
  /** partner/controller only. Absent means no checkboxes at all — see TtSelection. */
  onBulkSetDue?: (tasks: Task[], iso: string) => void;
  bulkBusy?: { done: number; total: number } | null;
  rowActions?: TtRowActions;
  /** Jump to another view from an empty state, so a zero is never a dead end. */
  onGoToTab?: (tab: string) => void;
}) {
  const { state } = useStore();
  const tab = state.activeTab;

  if (tab === 'mywork')  return <MyWork user={user} tracked={tracked} onOpen={onOpen} />;
  if (tab === 'board')   return <Board user={user} tracked={tracked} onReschedule={onReschedule} />;
  if (tab === 'today')   return <Today user={user} tracked={tracked} onOpen={onOpen} onManageLeave={onManageLeave} onQuickAdd={onQuickAdd} />;
  if (tab === 'alerts')  return <Alerts user={user} tracked={tracked} onOpen={onOpen} />;
  if (tab === 'active')  return <ActivityView kind="active" tracked={tracked} onOpen={onOpen} />;
  if (tab === 'stalled') return <ActivityView kind="stalled" tracked={tracked} onOpen={onOpen} />;
  if (tab === 'week') {
    return <Week tracked={tracked} onOpen={onOpen} />;
  }

  // The flat list views: all / overdue / tomorrow / undated.
  let list = tracked;
  let cols: 'cols5' | 'cols5ov' = 'cols5';
  let empty = 'No tasks found';
  let heading = 'All Tasks';

  // A zero that offers nothing is a dead end: "Nothing due tomorrow" is true, useless,
  // and — with 2,013 undated tasks one tab away — actively misleading about whether
  // there is anything to do. Each empty state points at the work that does exist.
  let emptyAction: { label: string; onClick: () => void } | undefined;
  const undatedCount = tracked.filter((t) => !t.dueDate).length;
  const overdueCount = tracked.filter((t) => isOverdue(t.dueDate, t.progress)).length;

  if (tab === 'overdue') {
    list = tracked.filter((t) => isOverdue(t.dueDate, t.progress));
    cols = 'cols5ov';
    empty = 'Nothing overdue';
    heading = 'Pending / Overdue';
    if (undatedCount && onGoToTab) {
      emptyAction = { label: `${undatedCount} undated tasks are not counted here`, onClick: () => onGoToTab('undated') };
    }
  } else if (tab === 'undated') {
    list = tracked.filter((t) => !t.dueDate);
    empty = 'Every task has a due date';
    heading = 'No Due Date';
    if (overdueCount && onGoToTab) {
      emptyAction = { label: `${overdueCount} overdue need attention`, onClick: () => onGoToTab('overdue') };
    }
  } else if (tab === 'tomorrow') {
    list = tracked.filter((t) => isTomorrow(t.dueDate));
    empty = 'Nothing due tomorrow';
    heading = 'Tomorrow';
    if (undatedCount && onGoToTab) {
      emptyAction = { label: `${undatedCount} tasks have no date — triage them`, onClick: () => onGoToTab('undated') };
    }
  }

  return (
    <ListView
      key={tab}
      tab={tab}
      list={list} cols={cols} empty={empty} heading={heading} onOpen={onOpen}
      onBulkSetDue={onBulkSetDue} bulkBusy={bulkBusy} rowActions={rowActions}
      emptyAction={emptyAction}
    />
  );
}

/**
 * The flat list views (all / overdue / tomorrow / undated) with a filter bar.
 *
 * These were the only views with no way to narrow the set: the board has filters and
 * a search box, but "All Tasks" rendered every tracked task in one list — around 190
 * open tasks per person, which is a list nobody reads.
 *
 * Filter state is LOCAL and the caller passes key={tab}, so switching tabs resets it.
 * That is deliberate: a filter carried invisibly from one tab to another shows a short
 * list that looks like the whole answer, which is the same failure as a silent
 * truncation. The board's global filter state is different — it is visible in its own
 * bar and belongs to one view.
 */
function ListView({
  list, cols, empty, heading, onOpen, tab, onBulkSetDue, bulkBusy, rowActions, emptyAction,
}: {
  list: Task[]; cols: 'cols5' | 'cols5ov'; empty: string; heading: string;
  onOpen: (id: string) => void;
  tab: string;
  onBulkSetDue?: (tasks: Task[], iso: string) => void;
  bulkBusy?: { done: number; total: number } | null;
  rowActions?: TtRowActions;
  emptyAction?: { label: string; onClick: () => void };
}) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  /** The last row clicked, so shift-click can select a range from it. */
  const anchor = useRef<string | null>(null);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return list.filter((t) => {
      if (status && String(t.status || 'open') !== status) return false;
      // 'none' covers both an empty priority and Zoho's literal "None".
      if (priority) {
        const p = String(t.priority || '').toLowerCase();
        if (priority === 'none' ? (p && p !== 'none') : !p.includes(priority)) return false;
      }
      if (!needle) return true;
      return (t.name || '').toLowerCase().includes(needle)
        || (t.account || '').toLowerCase().includes(needle)
        || (t.project || '').toLowerCase().includes(needle)
        || (t.ownerName || '').toLowerCase().includes(needle);
    });
  }, [list, q, status, priority]);

  // Overdue first, then today, then the rest by due date — the order the old list
  // views used, so the most urgent work stays at the top.
  const sorted = useMemo(() => [...filtered].sort((a, b) => {
    const rank = (t: Task) => isOverdue(t.dueDate, t.progress) ? 0 : isToday(t.dueDate) ? 1 : t.dueDate ? 2 : 3;
    const d = rank(a) - rank(b);
    return d !== 0 ? d : String(a.dueDate).localeCompare(String(b.dueDate));
  }), [filtered]);

  const narrowed = sorted.length !== list.length;

  // Selection lives here, beside the filtered list it refers to. Two consequences that
  // are both deliberate:
  //   * changing a filter does NOT clear the selection, so you can tick ten rows, narrow
  //     to another client and tick ten more before writing;
  //   * a bulk write therefore only ever touches ids that were ticked, never "everything
  //     matching the filter" — which is the version that quietly reaches rows nobody saw.
  const toggle = useCallback((id: string, range: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (range && anchor.current) {
        const ids = sorted.map((t) => t.zohoTaskId);
        const a = ids.indexOf(anchor.current), b = ids.indexOf(id);
        if (a !== -1 && b !== -1) {
          for (const rid of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(rid);
          return next;
        }
      }
      if (next.has(id)) next.delete(id); else next.add(id);
      anchor.current = id;
      return next;
    });
  }, [sorted]);

  const selectAll = useCallback((checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const t of sorted) { if (checked) next.add(t.zohoTaskId); else next.delete(t.zohoTaskId); }
      return next;
    });
  }, [sorted]);

  // Resolved against the CURRENT list every time, so a task that left the set (someone
  // else dated it, or a sweep landed) cannot be written to from a stale tick.
  const picked = useMemo(
    () => sorted.filter((t) => selected.has(t.zohoTaskId)),
    [sorted, selected]);

  const filters: ListFilters = { q, status, priority };
  const applyFilters = (f: ListFilters) => { setQ(f.q); setStatus(f.status); setPriority(f.priority); };

  return (
    <div>
      <div className="mb-3 flex items-center gap-2.5">
        <h2 className="text-[15px] font-semibold text-[var(--text)]">{heading}</h2>
        {/* Both numbers when a filter is on. A single count next to a filtered list
            reads as the total and quietly understates the work. */}
        <span className="rounded-[10px] border border-[var(--border)] bg-[var(--bg3)]
          px-2 py-0.5 text-[11px] text-[var(--text3)]">
          {narrowed ? `${sorted.length} of ${list.length}` : sorted.length}
        </span>
      </div>

      <div className="mb-[14px] flex flex-wrap items-center gap-2">
        <select className="cursor-pointer rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg2)] px-[11px] py-[5px] text-[12px] font-semibold text-[var(--text2)] transition-colors duration-150 hover:bg-[var(--bg3)] hover:text-[var(--text)] [&>option]:bg-[var(--bg2)]" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          <option value="open">Open</option>
          <option value="inprogress">In Progress</option>
          <option value="review">In Review</option>
          <option value="blocked">Blocked</option>
          <option value="done">Done</option>
        </select>
        <select className="cursor-pointer rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg2)] px-[11px] py-[5px] text-[12px] font-semibold text-[var(--text2)] transition-colors duration-150 hover:bg-[var(--bg3)] hover:text-[var(--text)] [&>option]:bg-[var(--bg2)]" value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="">Any priority</option>
          <option value="high">High</option>
          <option value="med">Medium</option>
          <option value="low">Low</option>
          <option value="none">None</option>
        </select>
        {narrowed && (
          <button className="cursor-pointer rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg2)] px-[11px] py-[5px] text-[12px] font-semibold text-[var(--text2)] transition-colors duration-150 hover:bg-[var(--bg3)] hover:text-[var(--text)] [&>option]:bg-[var(--bg2)] border-[rgba(79,142,247,.35)] bg-[rgba(79,142,247,.15)] text-[var(--accent)] hover:bg-[rgba(79,142,247,.15)] hover:text-[var(--accent)]" onClick={() => { setQ(''); setStatus(''); setPriority(''); }}>
            Clear
          </button>
        )}
        <SavedViews tab={tab} filters={filters} onApply={applyFilters} />
        {/* .bd-search is KEPT as a hook, not styling: Shortcuts.tsx resolves the '/'
            shortcut with querySelector('#content .bd-search'), so renaming it away
            silently kills search-on-slash. */}
        <input
          className="bd-search ml-auto min-w-[200px] rounded-[var(--radius)]
            border border-[var(--border)] bg-[var(--bg2)] px-2.5 py-1.5
            text-[12px] text-[var(--text)]"
          value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Search task / client / person…"
        />
      </div>

      <TaskTable
        tasks={sorted} cols={cols} onOpen={onOpen}
        // An empty result after filtering is a different fact from an empty tab, and
        // saying "Nothing overdue" to someone who just typed a name would be wrong.
        emptyText={narrowed ? 'No tasks match these filters' : empty}
        // Only offered when there is a filter to clear — pointing someone at another
        // tab when their own search is what emptied this one would be misdirection.
        emptyAction={narrowed ? { label: 'Clear the filters', onClick: () => applyFilters({ q: '', status: '', priority: '' }) } : emptyAction}
        selection={onBulkSetDue ? { selected, onToggle: toggle } : undefined}
        onSelectAll={onBulkSetDue ? selectAll : undefined}
        actions={rowActions}
      />

      {onBulkSetDue && (
        <BulkBar
          count={picked.length}
          busy={bulkBusy || null}
          onSetDue={(iso) => onBulkSetDue(picked, iso)}
          onClear={() => { setSelected(new Set()); anchor.current = null; }}
        />
      )}
    </div>
  );
}
