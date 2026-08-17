'use client';

// Port of rowHtml + the surrounding .task-table markup (index.html:4501-4514, 3657).
//
// The header's grid-template-columns was declared TWICE in the old code — once in the
// .cols5/.cols5ov classes and again as an inline string in the JS. Both are kept here
// as the single COLS map so they cannot drift: the class supplies the row layout, the
// same preset supplies the header.

import { avatarProps, isOverdue, isToday, priClass, progColor, statClass, statLabel } from '@/lib/format';
import type { Task } from '@/lib/types';

export type ColPreset = 'cols5' | 'cols5ov';

/** Mirrors .cols5 / .cols5ov in globals.css. Used for the header, which is a sibling
 *  of the rows rather than a member of the same class. */
const COLS: Record<ColPreset, string> = {
  cols5:   '1fr 120px 90px 60px 70px',
  cols5ov: '1fr 120px 80px 60px 80px',
};

function Avatar({ name, size = 22 }: { name: string; size?: number }) {
  const { initials, style } = avatarProps(name, size);
  return <div className="avatar" style={style}>{initials}</div>;
}

export function TaskRow({ t, cols, onOpen }: { t: Task; cols: ColPreset; onOpen: (id: string) => void }) {
  const p = t.progress || 0;
  const st = String(t.status || 'open');
  const isDone = st === 'done' || p >= 100;
  const ov = isOverdue(t.dueDate, p);
  const dt = isToday(t.dueDate);

  return (
    <div
      className={`tt-row ${cols}${ov ? ' ov' : dt ? ' dt' : ''}`}
      onClick={() => onOpen(t.zohoTaskId)}
    >
      <div>
        <div className={`t-name${isDone ? ' done' : ''}`} title={t.name}>{t.name}</div>
        <div className="t-proj">{t.account || ''}</div>
      </div>
      <div className="t-owner"><Avatar name={t.ownerName} /> <span>{(t.ownerName || '—').split(' ')[0]}</span></div>
      <span className={`t-status ${statClass(st)}`}>{statLabel(st)}</span>
      <div className="prog-wrap">
        <div className="prog-bar"><div className="prog-fill" style={{ width: `${p}%`, background: progColor(p) }} /></div>
        <span style={{ fontSize: 10, color: 'var(--text3)' }}>{p}%</span>
      </div>
      <span className={`pri-badge ${priClass(t.priority)}`}>{t.priority || '—'}</span>
    </div>
  );
}

export default function TaskTable({
  tasks, cols = 'cols5', headers = ['Task', 'Owner', 'Status', 'Progress', 'Priority'], onOpen, emptyText = 'No tasks found',
}: {
  tasks: Task[];
  cols?: ColPreset;
  headers?: string[];
  onOpen: (id: string) => void;
  emptyText?: string;
}) {
  return (
    <div className="task-table">
      {/* Sibling of the rows, never a parent — the rows carry content-visibility and
          paint containment would clip a header nested inside them. */}
      <div className="tt-hdr" style={{ gridTemplateColumns: COLS[cols] }}>
        {headers.map((h) => <div key={h}>{h}</div>)}
      </div>
      <div>
        {tasks.length
          ? tasks.map((t) => <TaskRow key={t.zohoTaskId} t={t} cols={cols} onOpen={onOpen} />)
          : <div className="no-tasks">{emptyText}</div>}
      </div>
    </div>
  );
}

export function StatCard({ label, value, cls = '' }: { label: string; value: React.ReactNode; cls?: string }) {
  return <div className={`stat-card ${cls}`}><div className="sl">{label}</div><div className="sv">{value}</div></div>;
}
