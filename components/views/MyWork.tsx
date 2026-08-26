'use client';

// 'My Work' — the personal landing tab. Port of renderMyWork (public/index.html:5259)
// and myWorkRow above it (v27.52).
//
// One screen with everything actually on your plate, in the order you would work it:
// Overdue → Today → Tomorrow → This week → No due date → Later. Buckets are DEDUPED in
// that order, so an overdue task appears once, at the top, and never again lower down —
// a task listed twice reads as two pieces of work.
//
// Read-only and scoped to getOwnTasks(), so it shows nobody else's work and writes
// nothing. The tab was added, not made the default landing tab.
//
// Not ported: the sort bar. This build has no task-sort feature yet, so rows keep the
// order the index supplies rather than inventing a second sorting model here.

import { useState } from 'react';
import {
  SectionHeader, StatsRow, StatCard, Empty, StatusChip, DueDate,
  TaskLine, TaskLineLabel, TaskLineMeta,
} from '@/components/ui/layout';
import { getOwnTasks } from '@/lib/roles';
import {
  committedHoursForEmail, DAILY_CAPACITY_HOURS, estHoursForEmail, fmtHoursShort,
} from '@/lib/capacity';
import { useTimer } from '@/components/useTimer';
import CloseOut from '@/components/modals/CloseOut';
import Scorecard from '@/components/modals/Scorecard';
import { activeNowTasks, stalledTasks } from '@/lib/tasks';
import {
  daysLate, fmtDate, isOverdue, isThisWeek, isToday, isTomorrow, statClass, statLabel,
} from '@/lib/format';
import type { CurrentUser, Task } from '@/lib/types';

function MyWorkRow({
  t, email, onOpen,
}: {
  t: Task;
  /** The viewer, so the pill shows THEIR estimate and not the task's total. */
  email: string;
  onOpen: (id: string) => void;
}) {
  const ov = isOverdue(t.dueDate, t.progress);
  // v28.1: .mw-est — this person's own estimate for the task. Hidden at 0 rather than
  // shown as "0h", which would read as a task known to take no time instead of one
  // nobody has estimated.
  const estH = estHoursForEmail(t, email);
  const { running, busy, start } = useTimer();
  // v29: ▶ starts a timer on this task. Hidden on a done task — there is nothing left to
  // time — and on the one already running, where the banner owns the controls.
  const isRunning = running?.taskId === t.zohoTaskId;
  const canTime = String(t.status) !== 'done' && !isRunning;
  const client = t.account || '';
  const service = t.service || '';
  // Client first: on a personal agenda the engagement is what identifies the work.
  const primary = client || t.name;
  const secondary = client ? t.name + (service ? ` · ${service}` : '') : (service || t.project || '');

  return (
    // variant="card": My Work stacked .mw-row on top of .mtb-task, which turns the row
    // into a bordered --bg2 card with 6px between rows. Dropping it (on the assumption
    // .mw-row was an unstyled hook — it is not) flattened every row and shortened the
    // list by ~8px per item.
    <TaskLine variant="card" overdue={ov} onClick={() => onOpen(t.zohoTaskId)}>
      <TaskLineLabel primary={primary} secondary={secondary} title={primary} />
      <TaskLineMeta>
        {canTime && (
          <button
            type="button"
            title="Start a timer on this task"
            aria-label={`Start a timer on ${primary}`}
            disabled={busy}
            // stopPropagation, or starting a timer also opens the detail panel: the row
            // itself is the click target for opening a task.
            onClick={(e) => { e.stopPropagation(); void start(t); }}
            className="shrink-0 rounded-md border-none bg-[var(--green)] px-[9px] py-0.5
              text-[11px] font-bold leading-[1.4] text-white
              hover:brightness-110 disabled:opacity-50"
          >
            ▶
          </button>
        )}
        {isRunning && (
          <span
            className="shrink-0 rounded-full bg-[rgba(239,68,68,.12)] px-1.5 py-px
              text-[10px] font-bold text-[var(--red)]"
            title="A timer is running on this task"
          >
            ● timing
          </span>
        )}
        {estH > 0 && (
          <span
            className="whitespace-nowrap rounded-full bg-[var(--bg4)] px-1.5 py-px
              text-[10px] font-bold text-[var(--accent)]"
            title="Your estimate for this task"
          >
            {fmtHoursShort(estH)}
          </span>
        )}
        {/* The inline font-size/padding overrides are kept: this row runs denser than
            the same chip inside a MemberTaskBox, which is why they existed. */}
        <StatusChip cls={statClass(String(t.status))} className="px-[5px] py-px text-[10px]">
          {statLabel(String(t.status))}
        </StatusChip>
        {ov
          ? <DueDate tone="ov" className="text-[10px] font-semibold">{daysLate(t.dueDate)}d late</DueDate>
          : t.dueDate
            ? <DueDate tone={isToday(t.dueDate) ? 'dt' : 'ok'} className="text-[10px]">{fmtDate(t.dueDate)}</DueDate>
            : <DueDate className="text-[10px] text-[var(--orange)]">No date</DueDate>}
      </TaskLineMeta>
    </TaskLine>
  );
}

export default function MyWork({
  user, tracked, onOpen,
}: {
  user: CurrentUser;
  /** The viewer's scoped set; own tasks are filtered out of it here. */
  tracked: Task[];
  onOpen: (id: string) => void;
}) {
  const own = getOwnTasks(tracked, user);
  const email = user.email || '';
  // v28.1: the one number this tab was missing — not how MANY things are due today, but
  // how LONG they will take. Dormant (renders "—") until real estimates exist.
  const committedToday = committedHoursForEmail(own, email, isToday);
  const [closeOut, setCloseOut] = useState(false);
  const [scorecard, setScorecard] = useState(false);

  const seen = new Set<string>();
  const bucket = (label: string, pred: (t: Task) => boolean) => {
    const list = own.filter((t) => !seen.has(t.zohoTaskId) && pred(t));
    list.forEach((t) => seen.add(t.zohoTaskId));
    return list.length ? { label, list } : null;
  };

  const sections = [
    bucket('⏰ Overdue', (t) => isOverdue(t.dueDate, t.progress)),
    bucket('☀️ Today', (t) => isToday(t.dueDate)),
    bucket('🌅 Tomorrow', (t) => isTomorrow(t.dueDate)),
    bucket('📅 This week', (t) => isThisWeek(t.dueDate)),
    // v28.1: "No due date" told people the field was empty. This tells them the
    // consequence — these tasks are invisible on every day view, which is why they sit
    // untouched for months.
    bucket("📌 Unscheduled (no date — won't show on day views)", (t) => !t.dueDate),
  ].filter(Boolean) as { label: string; list: Task[] }[];

  const rest = own.filter((t) => !seen.has(t.zohoTaskId));
  if (rest.length) sections.push({ label: 'Later', list: rest });

  return (
    <div>
      {/* "My Work" is already the topbar title two lines above this, so repeating it
          verbatim spent the widest heading on screen saying nothing new. The heading
          that earns the space is the one naming what the count counts: this pill is
          every open task assigned to the viewer, while the sidebar badge beside it is
          the narrower "overdue or due today" (see VIEW_COUNT_HINT in lib/tasks.ts).
          Two different numbers under one word was the whole confusion. */}
      {/* v29.1: the close-out lives HERE, next to the person's own list, and not in the
          topbar — it is a personal end-of-day habit, not a board-wide control, and the
          topbar is shared with views that show other people's work. */}
      <SectionHeader title="Assigned to me" count={own.length}>
        {/* v30: your OWN scorecard, on your own tab. Deliberately not on a board anyone else
            reads — the whole access rule is that a score belongs to the person and their
            manager, and the placement should say the same thing as the permission. */}
        <button type="button" className="btn ml-auto shrink-0" onClick={() => setScorecard(true)}>
          📊 My scorecard
        </button>
        <button type="button" className="btn primary shrink-0" onClick={() => setCloseOut(true)}>
          🌙 Close out day
        </button>
      </SectionHeader>

      <CloseOut show={closeOut} onClose={() => setCloseOut(false)} own={own} email={email} />
      <Scorecard show={scorecard} onClose={() => setScorecard(false)} email={email} selfEmail={email} />

      <StatsRow>
        <StatCard
          label="Committed Today"
          value={committedToday > 0 ? fmtHoursShort(committedToday) : '—'}
          tone={committedToday > DAILY_CAPACITY_HOURS ? 'c-red' : committedToday > 0 ? 'c-green' : undefined}
        />
        <StatCard label="My Overdue" value={own.filter((t) => isOverdue(t.dueDate, t.progress)).length} tone="c-red" />
        <StatCard label="Due Today" value={own.filter((t) => isToday(t.dueDate)).length} tone="c-yellow" />
        <StatCard label="Active Now" value={activeNowTasks(own).length} tone="c-green" />
        <StatCard label="Gone Quiet" value={stalledTasks(own, 14).length} />
      </StatsRow>

      {own.length === 0 ? (
        <Empty icon="🎉" title="Nothing on your plate">
          No open tasks are assigned to you right now.
        </Empty>
      ) : sections.map((s) => (
        <div className="mb-4" key={s.label}>
          {/* .mw-sec-h / .mw-sec-c — the bucket heading and its mono count pill. Not
              SectionHeader: this is a smaller uppercase sub-heading, deliberately
              distinct from the h2 at the top of the view. */}
          <div className="flex items-center gap-2 px-0.5 pb-2 pt-1.5 text-[11px]
            font-bold uppercase tracking-[0.07em] text-[var(--text3)]">
            {s.label}
            <span className="rounded-full bg-[var(--bg3)] px-2 py-px
              font-[family-name:var(--mono)] text-[11px] text-[var(--text2)]">
              {s.list.length}
            </span>
          </div>
          {s.list.map((t) => (
            <MyWorkRow key={t.zohoTaskId} t={t} email={email} onOpen={onOpen} />
          ))}
        </div>
      ))}
    </div>
  );
}
