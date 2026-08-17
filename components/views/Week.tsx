'use client';

// Port of renderWeek / renderWeekKanban / renderWeekDayView (index.html:3434-3532).
//
// The kanban keeps HTML5 drag-and-drop for status changes. Note the original comment
// at :2718 — the menu-based reassign was chosen over drag precisely because drag does
// not work on touch and is not keyboard accessible. That reasoning applies to STATUS
// too, so the day view is the accessible path to the same tasks and the drag hint is
// stated rather than assumed.

import { useState } from 'react';
import { TaskRow } from '../TaskTable';
import { useStore } from '@/lib/store';
import { avatarProps, parseDate, progColor, todayDate } from '@/lib/format';
import type { CurrentUser, Task } from '@/lib/types';
import { canWrite } from '@/lib/roles';

const COLS = [
  { key: 'open',       label: 'Open',        color: 'var(--accent)' },
  { key: 'inprogress', label: 'In Progress', color: 'var(--yellow)' },
  { key: 'review',     label: 'In Review',   color: 'var(--purple)' },
  { key: 'done',       label: 'Done',        color: 'var(--green)' },
];

export default function Week({
  user, tracked, onOpen, onStatusChange, onToast,
}: {
  user: CurrentUser;
  tracked: Task[];
  onOpen: (id: string) => void;
  onStatusChange: (task: Task, status: string) => void;
  onToast: (msg: string, kind: 'success' | 'error' | 'warn') => void;
}) {
  const { state, dispatch } = useStore();
  const tasks = tracked.filter((t) => isThisWeekish(t));

  return (
    <div className="tab-panel active">
      <div className="sec-hdr">
        <h2>This Week</h2>
        <span className="cnt">{tasks.length}</span>
        <span className="sp" />
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            className={`btn${state.weekViewMode === 'kanban' ? ' primary' : ''}`}
            style={{ padding: '4px 10px', fontSize: 11 }}
            onClick={() => dispatch({ type: 'weekView', mode: 'kanban' })}
          >Kanban</button>
          <button
            className={`btn${state.weekViewMode === 'day' ? ' primary' : ''}`}
            style={{ padding: '4px 10px', fontSize: 11 }}
            onClick={() => dispatch({ type: 'weekView', mode: 'day' })}
          >Day View</button>
        </div>
      </div>

      {state.weekViewMode === 'day'
        ? <DayView tasks={tasks} onOpen={onOpen} />
        : <Kanban user={user} tasks={tasks} onOpen={onOpen} onStatusChange={onStatusChange} onToast={onToast} />}
    </div>
  );
}

/** Due this week, OR started but unfinished — same rule the old view used. */
function isThisWeekish(t: Task): boolean {
  const d = parseDate(t.dueDate);
  if (d) {
    d.setHours(0, 0, 0, 0);
    const from = todayDate(); const to = todayDate(); to.setDate(to.getDate() + 7);
    if (d >= from && d <= to) return true;
  }
  return t.progress > 0 && t.progress < 100;
}

function Kanban({
  user, tasks, onOpen, onStatusChange, onToast,
}: {
  user: CurrentUser;
  tasks: Task[];
  onOpen: (id: string) => void;
  onStatusChange: (task: Task, status: string) => void;
  onToast: (msg: string, kind: 'success' | 'error' | 'warn') => void;
}) {
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // Members are read-only. Decided once here so the affordance and the handler cannot
  // disagree: an undraggable card and a drop that refuses are the same fact.
  const mayDrag = canWrite(user.role);

  const handleDrop = (status: string) => {
    setOver(null);
    if (!dragged) return;
    const task = tasks.find((t) => t.zohoTaskId === dragged);
    setDragged(null);
    if (!task) return;
    // Checked here AND on the server (the proxy's role write-guard). A UI-only check
    // is advisory; a stale tab or a direct call would bypass it.
    // Members are read-only (lib/roles.ts WRITE_ROLES). Checked here AND on the server;
    // a UI-only check is advisory, but saying so beats a silent no-op on drop.
    if (!canWrite(user.role)) {
      onToast('Read-only — update this task in Zoho Projects', 'error');
      return;
    }
    if (task.status === status) return;
    onStatusChange(task, status);
  };

  return (
    <>
      <div style={{ fontSize: 11, color: 'var(--text3)', marginBottom: 8 }}>
        {mayDrag
          ? 'Drag cards to update status — or use Day View, which reaches the same tasks without dragging.'
          : 'Read-only view of your week. Update a task in Zoho Projects; open one here for its details.'}
      </div>
      <div className="kanban-grid">
        {COLS.map((col) => {
          const colTasks = tasks.filter((t) => t.status === col.key || (!t.status && col.key === 'open'));
          return (
            <div key={col.key} className="k-col">
              <div className="k-col-hdr" style={{ borderTop: `3px solid ${col.color}` }}>
                {col.label}<span className="kc">{colTasks.length}</span>
              </div>
              <div
                className="k-cards"
                onDragOver={(e) => { e.preventDefault(); setOver(col.key); }}
                onDragLeave={() => setOver((o) => (o === col.key ? null : o))}
                onDrop={(e) => { e.preventDefault(); handleDrop(col.key); }}
              >
                {colTasks.length ? colTasks.map((t) => {
                  const { initials, style } = avatarProps(t.ownerName, 18);
                  return (
                    <div
                      key={t.zohoTaskId}
                      className="k-card"
                      draggable={mayDrag}
                      data-id={t.zohoTaskId}
                      onDragStart={mayDrag
                        ? (e) => { setDragged(t.zohoTaskId); e.dataTransfer.effectAllowed = 'move'; }
                        : undefined}
                      onClick={() => onOpen(t.zohoTaskId)}
                    >
                      <div className="k-name">{t.name}</div>
                      <div className="k-meta">
                        <div className="avatar" style={style}>{initials}</div>
                        <span className="k-proj">{t.account || ''}</span>
                        <div className="prog-bar" style={{ width: 36 }}>
                          <div className="prog-fill" style={{ width: `${t.progress}%`, background: progColor(t.progress) }} />
                        </div>
                        <span style={{ fontSize: 10, color: 'var(--text3)' }}>{t.progress}%</span>
                      </div>
                    </div>
                  );
                }) : (
                  <div className={`drop-zone${over === col.key ? ' dov' : ''}`} id={`dz-${col.key}`}>
                    {mayDrag ? 'Drop here' : '—'}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

function DayView({ tasks, onOpen }: { tasks: Task[]; onOpen: (id: string) => void }) {
  const today = todayDate();
  const days: { label: string; tasks: Task[]; isToday: boolean }[] = [];

  for (let i = 0; i < 7; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    const isTd = i === 0;
    const label = isTd ? 'Today' : i === 1 ? 'Tomorrow'
      : d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' });
    const dayTasks = tasks.filter((t) => {
      const td = parseDate(t.dueDate);
      if (!td) return false;
      td.setHours(0, 0, 0, 0);
      return td.getTime() === d.getTime();
    });
    // Today and Tomorrow always show, even empty — an absent "Today" heading reads as
    // a rendering gap rather than a clear day.
    if (dayTasks.length > 0 || i < 2) days.push({ label, tasks: dayTasks, isToday: isTd });
  }

  const noDue = tasks.filter((t) => !t.dueDate && t.status !== 'done' && t.progress < 100);

  return (
    <>
      {days.map((day) => (
        <div key={day.label} className="day-view-section">
          <div className={`day-view-hdr${day.isToday ? ' today' : ''}`}>
            <span className="dvh-label">{day.label}</span>
            <span className="dvh-cnt">{day.tasks.length}</span>
          </div>
          {day.tasks.length ? (
            <div className="task-table" style={{ marginBottom: 0 }}>
              <div>{day.tasks.map((t) => <TaskRow key={t.zohoTaskId} t={t} cols="cols5" onOpen={onOpen} />)}</div>
            </div>
          ) : (
            <div style={{ padding: '6px 0', fontSize: 12, color: 'var(--text3)', fontStyle: 'italic' }}>No tasks scheduled</div>
          )}
        </div>
      ))}

      {noDue.length > 0 && (
        <div className="day-view-section">
          <div className="day-view-hdr">
            <span className="dvh-label">No Due Date (In Progress)</span>
            <span className="dvh-cnt">{noDue.length}</span>
          </div>
          <div className="task-table" style={{ marginBottom: 0 }}>
            <div>{noDue.map((t) => <TaskRow key={t.zohoTaskId} t={t} cols="cols5" onOpen={onOpen} />)}</div>
          </div>
        </div>
      )}
    </>
  );
}
