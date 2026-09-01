'use client';

// One person's card on the day views. Rebuilt to the prototype's shape (New/): a 22px
// glass card, a header carrying a 38px avatar / name / role / done-pill, and a task list
// that SCROLLS INSIDE the card at 300px rather than making the card as tall as the list.
//
// The scroll is the structural change and it is what makes the grid work. Previously a
// person with forty tasks produced a forty-row card, and the auto-fill grid gave every
// card in that row the same height — so one busy person left three colleagues sitting at
// the top of a column of whitespace. Capped, the cards tile.
//
// KEPT FROM THE OLD CARD, because the prototype is a mock and does not have them:
// drag-to-reorder (v27.70/71) and the inline quick-add (v27.48). Both are permission-
// gated by the presence of their callback, so the affordance and the permission cannot
// disagree.
//
// .member-task-box carries content-visibility:auto — do not nest these inside another
// contained element, and do not put a sticky child inside one. See globals.css.

import { useState } from 'react';
import { avatarProps, normStat, statLabel } from '@/lib/format';
import { DuePill, RowTitle, STATUS_TONE, TaskRow, duePillFor } from '@/components/ui/glass';
import { useNowMinute } from '@/lib/use-now';
import type { Member, Task } from '@/lib/types';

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
  const now = useNowMinute();
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const mayReorder = !!onReorder;
  const done = doneCount(tasks);
  const av = avatarProps(member.name, 38);

  return (
    <div className="member-task-box flex flex-col overflow-hidden rounded-[22px]
      border border-[var(--gl-line)] bg-[var(--gl-card)] shadow-[var(--gl-shadow)] gl-blur">
      <div className="flex items-center gap-[11px] px-[18px] pb-3 pt-4">
        <div className="grid shrink-0 place-items-center rounded-full" style={av.style}>
          {av.initials}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold text-[var(--gl-ink)]">{member.name}</div>
          <div className="truncate text-[12px] text-[var(--gl-sub)]">
            {member.displayRole || member.team || member.role}
          </div>
        </div>
        {/* done/total, not a percentage. "50%" over two tasks is one task, and the raw
            pair says that without the reader having to reverse the arithmetic. The pill
            picks up the accent only once at least half the list is finished, so a
            glance down a grid finds the people who are through their day. */}
        <span
          className={`shrink-0 rounded-full px-[11px] py-1 text-[12px] font-semibold text-[var(--gl-ink)] ${
            tasks.length && done * 2 >= tasks.length ? 'bg-[var(--gl-acc-soft)]' : 'bg-[var(--gl-soft)]'}`}
        >
          {tasks.length ? `${done}/${tasks.length}` : '—'}
        </span>
      </div>

      {/* overscroll-contain so reaching the end of one card's list does not then scroll
          the page out from under the pointer. */}
      <div className="max-h-[300px] overflow-y-auto overscroll-contain px-2 pb-2.5">
        {tasks.length ? tasks.map((t) => {
          const isOver = overId === t.zohoTaskId && dragId !== null && dragId !== t.zohoTaskId;
          // v27.7: client · service. The full project title goes in the tooltip — it is
          // mostly service + client concatenated, so rendering both is redundant.
          const client = t.account || '';
          const service = t.service || '';
          const line2 = client && service ? `${client} · ${service}` : (client || service || t.project || '');
          const tip = [t.project, client && `Client: ${client}`, service && `Service: ${service}`]
            .filter(Boolean).join('\n');
          const status = normStat(t.zohoStatus || String(t.status));
          const due = duePillFor(t, now);
          return (
            <div
              key={t.zohoTaskId}
              data-tid={t.zohoTaskId}
              draggable={mayReorder}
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
              // The drop-target highlight, was .reorder-over. An INSET shadow, not a
              // border or outline: a 2px line drawn inside the row's own box cannot shift
              // the rows below it, so the list does not jump every time the pointer
              // crosses a row mid-drag.
              className={isOver ? 'rounded-[14px] shadow-[inset_0_2px_0_0_var(--gl-acc)]' : undefined}
            >
              <TaskRow onOpen={() => onOpen(t.zohoTaskId)}>
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ background: STATUS_TONE[status] }}
                  title={statLabel(status)}
                />
                <RowTitle name={t.name} sub={line2} title={tip || t.name} />
                <DuePill text={due.text} kind={due.kind} />
              </TaskRow>
            </div>
          );
        }) : (
          <div className="px-2.5 py-4 text-[12px] text-[var(--gl-sub)]">No tasks today</div>
        )}
      </div>

      {/* Capture a task in the context you are reading it in. The owner still has to be
          set in Zoho: this dashboard cannot write person_responsible at all, because
          Zoho's field REPLACES every owner and 76% of these tasks are co-owned (see the
          kill switch in app/api/zoho/[...path]/route.ts). So this is a faster route to
          the same form, not an assignment shortcut. */}
      {onQuickAdd && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onQuickAdd(member); }}
          className="min-h-11 w-full cursor-pointer appearance-none border-0 border-t
            border-t-[var(--gl-line)] bg-transparent px-[18px] text-left text-[12px]
            font-medium text-[var(--gl-link)] transition-colors hover:bg-[var(--gl-soft)]"
        >
          + Add task
        </button>
      )}
    </div>
  );
}

/** Read-only teammate summary for the standard member view. */
export function MemberCondensed({ member, tasks }: { member: Member; tasks: Task[] }) {
  const done = doneCount(tasks);
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  const av = avatarProps(member.name, 28);
  return (
    // Deliberately NOT the card above: this is the read-only teammate summary a member
    // sees, and being visibly quieter is what marks it as "not yours to act on". Reusing
    // the interactive card shell here would erase that signal.
    <div className="rounded-[18px] border border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur px-4 py-3">
      <div className="mb-2.5 flex items-center gap-2.5">
        <div className="grid shrink-0 place-items-center rounded-full" style={av.style}>{av.initials}</div>
        <div className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[var(--gl-ink)]">
          {member.name.split(' ')[0]}
        </div>
        <div className="shrink-0 font-[var(--mono)] text-[12px] tabular-nums text-[var(--gl-sub)]">
          {done}/{tasks.length}
        </div>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--gl-soft)]">
        <div
          className="h-full rounded-full"
          style={{ width: `${pct}%`, background: tasks.length ? 'var(--gl-acc)' : 'transparent' }}
        />
      </div>
    </div>
  );
}
