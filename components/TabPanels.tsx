'use client';

// Replaces renderCurrentTab's if/else chain (index.html:4538) with conditional
// render. Panels keep the .tab-panel/.active classes so the stylesheet is unchanged,
// but only the active one is mounted — the old code rendered every panel's HTML on
// every pass and hid the rest with display:none.

import { useMemo, useState } from 'react';
import { useStore } from '@/lib/store';
import TaskTable from './TaskTable';
import ActivityView from './views/ActivityView';
import Alerts from './views/Alerts';
import Board from './views/Board';
import Today from './views/Today';
import Week from './views/Week';
import { isOverdue, isToday, isTomorrow } from '@/lib/format';
import type { ToastKind } from './Toast';
import type { CurrentUser, Task } from '@/lib/types';

export default function TabPanels({
  user, tracked, onOpen, onManageLeave, onStatusChange, onToast,
}: {
  user: CurrentUser;
  tracked: Task[];
  onOpen: (id: string) => void;
  onManageLeave: () => void;
  onStatusChange: (task: Task, status: string) => void;
  onToast: (msg: string, kind: ToastKind) => void;
}) {
  const { state } = useStore();
  const tab = state.activeTab;

  if (tab === 'board')   return <Board user={user} tracked={tracked} />;
  if (tab === 'today')   return <Today user={user} tracked={tracked} onOpen={onOpen} onManageLeave={onManageLeave} />;
  if (tab === 'alerts')  return <Alerts user={user} tracked={tracked} onOpen={onOpen} />;
  if (tab === 'active')  return <ActivityView kind="active" tracked={tracked} onOpen={onOpen} />;
  if (tab === 'stalled') return <ActivityView kind="stalled" tracked={tracked} onOpen={onOpen} />;
  if (tab === 'week') {
    return <Week user={user} tracked={tracked} onOpen={onOpen} onStatusChange={onStatusChange} onToast={onToast} />;
  }

  // The flat list views: all / overdue / tomorrow / undated.
  let list = tracked;
  let cols: 'cols5' | 'cols5ov' = 'cols5';
  let empty = 'No tasks found';
  let heading = 'All Tasks';

  if (tab === 'overdue') {
    list = tracked.filter((t) => isOverdue(t.dueDate, t.progress));
    cols = 'cols5ov';
    empty = 'Nothing overdue';
    heading = 'Pending / Overdue';
  } else if (tab === 'undated') {
    list = tracked.filter((t) => !t.dueDate);
    empty = 'Every task has a due date';
    heading = 'No Due Date';
  } else if (tab === 'tomorrow') {
    list = tracked.filter((t) => isTomorrow(t.dueDate));
    empty = 'Nothing due tomorrow';
    heading = 'Tomorrow';
  }

  return (
    <ListView
      key={tab}
      list={list} cols={cols} empty={empty} heading={heading} onOpen={onOpen}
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
  list, cols, empty, heading, onOpen,
}: {
  list: Task[]; cols: 'cols5' | 'cols5ov'; empty: string; heading: string;
  onOpen: (id: string) => void;
}) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');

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

  return (
    <div className="tab-panel active">
      <div className="sec-hdr">
        <h2>{heading}</h2>
        {/* Both numbers when a filter is on. A single count next to a filtered list
            reads as the total and quietly understates the work. */}
        <span className="cnt">{narrowed ? `${sorted.length} of ${list.length}` : sorted.length}</span>
      </div>

      <div className="bd-bar">
        <select className="bd-fbtn" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          <option value="open">Open</option>
          <option value="inprogress">In Progress</option>
          <option value="review">In Review</option>
          <option value="blocked">Blocked</option>
          <option value="done">Done</option>
        </select>
        <select className="bd-fbtn" value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="">Any priority</option>
          <option value="high">High</option>
          <option value="med">Medium</option>
          <option value="low">Low</option>
          <option value="none">None</option>
        </select>
        {narrowed && (
          <button className="bd-fbtn on" onClick={() => { setQ(''); setStatus(''); setPriority(''); }}>
            Clear
          </button>
        )}
        <input
          className="bd-search" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Search task / client / person…"
        />
      </div>

      <TaskTable
        tasks={sorted} cols={cols} onOpen={onOpen}
        // An empty result after filtering is a different fact from an empty tab, and
        // saying "Nothing overdue" to someone who just typed a name would be wrong.
        emptyText={narrowed ? 'No tasks match these filters' : empty}
      />
    </div>
  );
}
