'use client';

// Port of renderMemberTaskBox (index.html:3281-3320) and the condensed teammate card
// (:3392-3402).
//
// .member-task-box carries content-visibility:auto — do not nest these inside another
// contained element, and do not put a sticky child inside one. See globals.css.

import { useState } from 'react';
import { avatarProps, fmtDate, isOverdue, isToday, progColor, statClass, statLabel } from '@/lib/format';
import {
  MemberCard, MemberCardHeader, MemberCardBody, MemberCardEmpty, MemberCardAdd,
} from '@/components/ui/member-card';
import {
  Avatar as AvatarChip, StatusChip, DueDate, TaskLine, TaskLineLabel, TaskLineMeta,
} from '@/components/ui/layout';
import type { Member, Task } from '@/lib/types';

function Avatar({ name, size }: { name: string; size: number }) {
  const { initials, style } = avatarProps(name, size);
  return <AvatarChip initials={initials} style={style} />;
}

const doneCount = (tasks: Task[]) => tasks.filter((t) => t.progress >= 100 || t.status === 'done').length;

export default function MemberTaskBox({
  member, tasks, onOpen, onReorder, onQuickAdd,
}: {
  member: Member;
  tasks: Task[];
  onOpen: (id: string) => void;
  /** Supplied only where reordering is allowed (v27.70/71): leaders, on the day tabs.
   *  Absent = rows are not draggable, so the affordance and the permission agree. */
  onReorder?: (ids: string[], dragId: string, targetId: string) => void;
  /** v27.48: opens the Add-Task form from this card. Leaders only; absent otherwise. */
  onQuickAdd?: (member: Member) => void;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const mayReorder = !!onReorder;
  const done = doneCount(tasks);
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;

  return (
    <MemberCard>
      <MemberCardHeader
        initials={avatarProps(member.name, 26).initials}
        avatarStyle={avatarProps(member.name, 26).style}
        name={member.name}
        role={member.displayRole || member.team || member.role}
        count={tasks.length ? `${pct}%` : '—'}
        countColor={tasks.length ? progColor(pct) : 'var(--text3)'}
        sub={`${done}/${tasks.length}`}
      />

      <MemberCardBody>
        {tasks.length ? tasks.map((t) => {
          const isOver = overId === t.zohoTaskId && dragId !== null && dragId !== t.zohoTaskId;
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
            <TaskLine
              key={t.zohoTaskId}
              overdue={ov}
              // The drop-target highlight, was .reorder-over. An INSET shadow, not a
              // border or outline: a 2px line drawn inside the row's own box cannot
              // shift the rows below it, so the list does not jump by 2px every time
              // the pointer crosses a row mid-drag.
              className={isOver ? 'shadow-[inset_0_2px_0_0_var(--accent)]' : undefined}
              data-tid={t.zohoTaskId}
              draggable={mayReorder}
              onClick={() => onOpen(t.zohoTaskId)}
              onDragStart={mayReorder ? (e) => {
                setDragId(t.zohoTaskId);
                try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.zohoTaskId); } catch { /* Safari */ }
              } : undefined}
              onDragOver={mayReorder ? (e) => { if (dragId) { e.preventDefault(); setOverId(t.zohoTaskId); } } : undefined}
              onDragLeave={mayReorder ? () => setOverId((o) => (o === t.zohoTaskId ? null : o)) : undefined}
              onDragEnd={mayReorder ? () => { setDragId(null); setOverId(null); } : undefined}
              onDrop={mayReorder ? (e) => {
                e.preventDefault(); e.stopPropagation();
                const from = dragId;
                setDragId(null); setOverId(null);
                // Order comes from THIS box's rendered rows, so only these ids are
                // rewritten and a colleague's ordering elsewhere is untouched.
                if (from && from !== t.zohoTaskId) {
                  onReorder!(tasks.map((x) => x.zohoTaskId), from, t.zohoTaskId);
                }
              } : undefined}
            >
              <TaskLineLabel primary={t.name} secondary={line2} title={t.name} secondaryTitle={tip} />
              <TaskLineMeta>
                <StatusChip cls={statClass(String(t.status))} className="px-[5px] py-px text-[10px]">
                  {statLabel(String(t.status))}
                </StatusChip>
                <DueDate tone={ov ? 'ov' : isToday(t.dueDate) ? 'dt' : 'ok'} className="text-[10px]">
                  {fmtDate(t.dueDate)}
                </DueDate>
              </TaskLineMeta>
            </TaskLine>
          );
        }) : <MemberCardEmpty>No tasks today</MemberCardEmpty>}
      </MemberCardBody>

      {/* Capture a task in the context you are reading it in. The owner still has to be
          set in Zoho: this dashboard cannot write person_responsible at all, because
          Zoho's field REPLACES every owner and 76% of these tasks are co-owned (see the
          kill switch in app/api/zoho/[...path]/route.ts). So this is a faster route to
          the same form, not an assignment shortcut. */}
      {onQuickAdd && (
        <MemberCardAdd onClick={(e) => { e.stopPropagation(); onQuickAdd(member); }}>
          + Add task
        </MemberCardAdd>
      )}
    </MemberCard>
  );
}

/** Read-only teammate summary for the standard member view. */
export function MemberCondensed({ member, tasks }: { member: Member; tasks: Task[] }) {
  const done = doneCount(tasks);
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  return (
    // Deliberately NOT a MemberCard: this is the read-only teammate summary a member
    // sees, and its opacity:.8 plus flat padding are what mark it as "not yours to
    // act on". Reusing the interactive card shell here would erase that signal.
    <div className="rounded-[var(--radius2)] border border-[var(--border)] bg-[var(--bg2)]
      px-[14px] py-3 opacity-80">
      <div className="mb-2 flex items-center gap-2">
        <Avatar name={member.name} size={24} />
        <div className="text-[13px] font-semibold text-[var(--text2)]">{member.name.split(' ')[0]}</div>
        <div className="ml-auto text-[11px] text-[var(--text3)]">{done}/{tasks.length} tasks</div>
      </div>
      <div className="flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-[3px] bg-[var(--bg4)]">
          <div className="h-full rounded-[3px]"
            style={{ width: `${pct}%`, background: tasks.length ? progColor(pct) : 'var(--border)' }} />
        </div>
        <div className={`min-w-7 text-right font-[family-name:var(--mono)] text-[11px] ${
          tasks.length ? 'text-[var(--text3)]' : 'text-[var(--text3)]'}`}>
          {tasks.length ? `${pct}%` : '—'}
        </div>
      </div>
    </div>
  );
}
