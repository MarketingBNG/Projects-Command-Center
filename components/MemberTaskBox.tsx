'use client';

// Port of renderMemberTaskBox (index.html:3281-3320) and the condensed teammate card
// (:3392-3402).
//
// .member-task-box carries content-visibility:auto — do not nest these inside another
// contained element, and do not put a sticky child inside one. See globals.css.

import { avatarProps, fmtDate, isOverdue, isToday, progColor, statClass, statLabel } from '@/lib/format';
import type { Member, Task } from '@/lib/types';

function Avatar({ name, size }: { name: string; size: number }) {
  const { initials, style } = avatarProps(name, size);
  return <div className="avatar" style={style}>{initials}</div>;
}

const doneCount = (tasks: Task[]) => tasks.filter((t) => t.progress >= 100 || t.status === 'done').length;

export default function MemberTaskBox({
  member, tasks, onOpen,
}: {
  member: Member;
  tasks: Task[];
  onOpen: (id: string) => void;
}) {
  const done = doneCount(tasks);
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;

  return (
    <div className="member-task-box">
      <div className="mtb-header">
        <Avatar name={member.name} size={26} />
        <div className="mtb-info">
          <div className="mtb-name">{member.name}</div>
          <div className="mtb-role">{member.displayRole || member.team || member.role}</div>
        </div>
        <div className="mtb-counts">
          <div className="mtb-pct" style={{ color: tasks.length ? progColor(pct) : 'var(--text3)' }}>
            {tasks.length ? `${pct}%` : '—'}
          </div>
          <div className="mtb-sub">{done}/{tasks.length}</div>
        </div>
      </div>

      <div className="mtb-tasks">
        {tasks.length ? tasks.map((t) => {
          const ov = isOverdue(t.dueDate, t.progress);
          // v27: show which client/project the task belongs to. Without this a row
          // like "Book keeping" is ambiguous across dozens of clients.
          // v27.7: client · service. The full project title goes in the tooltip — it
          // is mostly service + client concatenated, so rendering both is redundant.
          const client = t.account || '';
          const service = t.service || '';
          const line2 = client && service ? `${client} · ${service}` : (client || service || t.project || '');
          const tip = [t.project, client && `Client: ${client}`, service && `Service: ${service}`]
            .filter(Boolean).join('\n');
          return (
            <div key={t.zohoTaskId} className={`mtb-task${ov ? ' mtb-ov' : ''}`} onClick={() => onOpen(t.zohoTaskId)}>
              <div className="mtb-task-main">
                <div className="mtb-task-name" title={t.name}>{t.name}</div>
                {line2 && <div className="mtb-task-proj" title={tip}>{line2}</div>}
              </div>
              <div className="mtb-task-meta">
                <span className={`t-status ${statClass(String(t.status))}`} style={{ fontSize: 10, padding: '1px 5px' }}>
                  {statLabel(String(t.status))}
                </span>
                <span className={`t-due ${ov ? 'ov' : isToday(t.dueDate) ? 'dt' : 'ok'}`} style={{ fontSize: 10 }}>
                  {fmtDate(t.dueDate)}
                </span>
              </div>
            </div>
          );
        }) : <div className="mtb-empty">No tasks today</div>}
      </div>
    </div>
  );
}

/** Read-only teammate summary for the standard member view. */
export function MemberCondensed({ member, tasks }: { member: Member; tasks: Task[] }) {
  const done = doneCount(tasks);
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  return (
    <div className="member-condensed">
      <div className="mc-header">
        <Avatar name={member.name} size={24} />
        <div className="mc-name">{member.name.split(' ')[0]}</div>
        <div className="mc-count">{done}/{tasks.length} tasks</div>
      </div>
      <div className="mc-bar-wrap">
        <div className="mc-bar">
          <div className="mc-bar-fill" style={{ width: `${pct}%`, background: tasks.length ? progColor(pct) : 'var(--border)' }} />
        </div>
        <div className="mc-pct" style={tasks.length ? undefined : { color: 'var(--text3)' }}>
          {tasks.length ? `${pct}%` : '—'}
        </div>
      </div>
    </div>
  );
}
