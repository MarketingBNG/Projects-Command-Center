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
import { Empty } from '@/components/ui/layout';
import {
  AccentButton, BigStat, BigStatRow, DuePill, GhostButton, PageHead, RowTitle,
  SectionLabel, StatusChip, TaskRow, duePillFor,
} from '@/components/ui/glass';
import { useNowMinute } from '@/lib/use-now';
import { getOwnTasks } from '@/lib/roles';
import {
  committedHoursForEmail, DAILY_CAPACITY_HOURS, estHoursForEmail, fmtHoursShort,
} from '@/lib/capacity';
import { useTimer } from '@/components/useTimer';
import CloseOut from '@/components/modals/CloseOut';
import Scorecard from '@/components/modals/Scorecard';
import { activeNowTasks, stalledTasks } from '@/lib/tasks';
import { STATUS_TONE } from '@/components/ui/glass';
import { isOverdue, isThisWeek, isToday, isTomorrow, normStat, statLabel } from '@/lib/format';
import type { CurrentUser, Task } from '@/lib/types';

/**
 * One task on the personal agenda. The prototype's row: a round play button, the task and
 * its client stacked, a status chip and a due pill, on a 14px-radius glass card.
 *
 * Client-first in the primary line, which is the one thing this row does differently from
 * the same row inside a member card. On a personal agenda you already know the tasks are
 * yours; what you are scanning for is which engagement each belongs to.
 */
function MyWorkRow({
  t, email, onOpen, now,
}: {
  t: Task;
  /** The viewer, so the pill shows THEIR estimate and not the task's total. */
  email: string;
  onOpen: (id: string) => void;
  now: number;
}) {
  // v28.1: this person's own estimate for the task. Hidden at 0 rather than shown as
  // "0h", which would read as a task known to take no time instead of one nobody has
  // estimated.
  const estH = estHoursForEmail(t, email);
  const { running, busy, start } = useTimer();
  // v29: the play button starts a timer on this task. Hidden on a done task - there is
  // nothing left to time - and on the one already running, where the banner owns the
  // controls.
  const isRunning = running?.taskId === t.zohoTaskId;
  const canTime = String(t.status) !== 'done' && !isRunning;
  const client = t.account || '';
  const service = t.service || '';
  const primary = client || t.name;
  const secondary = client ? t.name + (service ? ` · ${service}` : '') : (service || t.project || '');
  const status = normStat(t.zohoStatus || String(t.status));
  const due = duePillFor(t, now);

  return (
    <TaskRow
      onOpen={() => onOpen(t.zohoTaskId)}
      className="border border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur
        hover:border-[var(--gl-line2)] hover:bg-[var(--gl-soft)]"
    >
      {/* A 30px disc, always rendered so the rows stay aligned whether or not a task can
          be timed - a row that loses its leading control is a row whose text starts in a
          different place from the one above it. */}
      {canTime ? (
        <button
          type="button"
          title="Start a timer on this task"
          aria-label={`Start a timer on ${t.name}`}
          disabled={busy}
          onClick={(e) => { e.stopPropagation(); start(t); }}
          className="grid size-[30px] shrink-0 cursor-pointer appearance-none place-items-center
            rounded-full border-0 bg-[var(--gl-pill-bg)] p-0 text-[12px] text-[var(--gl-pill-fg)]
            transition-colors hover:bg-[var(--gl-acc-press)] disabled:opacity-50"
        >
          ▶
        </button>
      ) : (
        <span
          aria-hidden
          className={`grid size-[30px] shrink-0 place-items-center rounded-full text-[12px] ${
            isRunning
              ? 'bg-[var(--gl-acc)] text-[var(--gl-pill-fg)]'
              : 'bg-[var(--gl-soft)] text-[var(--gl-sub)]'}`}
        >
          {isRunning ? '■' : '✓'}
        </span>
      )}
      <RowTitle name={primary} sub={secondary} />
      {estH > 0 && (
        <span className="shrink-0 font-[var(--mono)] text-[12px] tabular-nums text-[var(--gl-sub)]">
          {fmtHoursShort(estH)}
        </span>
      )}
      <StatusChip tone={STATUS_TONE[status]} label={statLabel(status)} />
      <DuePill text={due.text} kind={due.kind} />
    </TaskRow>
  );
}

export default function MyWork({
  user, tracked, onOpen, onAddTask,
}: {
  user: CurrentUser;
  /** The viewer's scoped set; own tasks are filtered out of it here. */
  tracked: Task[];
  onOpen: (id: string) => void;
  /** Opens the Add-Task form. Behind the same canWrite gate as every other write
   *  affordance in the app, so partners, controllers and managers get it and members —
   *  who are read-only against Zoho — do not see a button that could only 403. */
  onAddTask?: () => void;
}) {
  const now = useNowMinute();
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
    bucket('Overdue', (t) => isOverdue(t.dueDate, t.progress)),
    bucket('Today', (t) => isToday(t.dueDate)),
    bucket('Tomorrow', (t) => isTomorrow(t.dueDate)),
    bucket('This week', (t) => isThisWeek(t.dueDate)),
    // v28.1: "No due date" told people the field was empty. This tells them the
    // consequence — these tasks are invisible on every day view, which is why they sit
    // untouched for months.
    bucket("Unscheduled (no date — won't show on day views)", (t) => !t.dueDate),
  ].filter(Boolean) as { label: string; list: Task[] }[];

  const rest = own.filter((t) => !seen.has(t.zohoTaskId));
  if (rest.length) sections.push({ label: 'Later', list: rest });

  return (
    <div>
      {/* The count beside the title is every OPEN task assigned to the viewer. The nav
          pill's own badge is the narrower "overdue or due today" (see VIEW_COUNT_HINT in
          lib/tasks.ts) - two different numbers, which is why this one is spelled out.

          v29.1: the close-out lives HERE, next to the person's own list, and not in the
          topbar - it is a personal end-of-day habit, not a board-wide control, and the
          topbar is shared with views that show other people's work. */}
      <PageHead title="My Work" count={`${own.length} assigned`}>
        {/* v30: your OWN scorecard, on your own tab. Deliberately not on a board anyone
            else reads - the access rule is that a score belongs to the person and their
            manager, and the placement should say the same thing as the permission. */}
        {/* In the HEAD as well as in the empty state below, because the empty state
            stops existing the moment there is one task on the plate — and "add another"
            is the same want as "add the first". Ghost here, accent down there, and the
            difference is which one is the primary action in its own row: this row already
            ends in Close out day, and three pills competing reads as a toolbar. In an
            empty body nothing competes, so there it takes the accent. */}
        {onAddTask && <GhostButton onClick={onAddTask}>+ Add task</GhostButton>}
        <GhostButton onClick={() => setScorecard(true)}>My scorecard</GhostButton>
        <AccentButton onClick={() => setCloseOut(true)}>Close out day</AccentButton>
      </PageHead>

      <CloseOut show={closeOut} onClose={() => setCloseOut(false)} own={own} email={email} />
      <Scorecard show={scorecard} onClose={() => setScorecard(false)} email={email} selfEmail={email} />

      <BigStatRow>
        {/* v28.1: the number this tab was missing - not how MANY things are due today,
            but how LONG they will take. Dormant (renders a dash) until real estimates
            exist in Zoho; see lib/capacity.ts. */}
        <BigStat
          value={committedToday > 0 ? fmtHoursShort(committedToday) : '—'}
          label={committedToday > DAILY_CAPACITY_HOURS ? 'Committed today — over capacity' : 'Committed today'}
        />
        <BigStat value={own.filter((t) => isOverdue(t.dueDate, t.progress)).length} label="Overdue" />
        <BigStat value={own.filter((t) => isToday(t.dueDate)).length} label="Due today" />
        <BigStat value={activeNowTasks(own).length} label="Active now" />
        <BigStat value={stalledTasks(own, 14).length} label="Gone quiet" />
      </BigStatRow>

      {own.length === 0 ? (
        <Empty icon="🎉" title="Nothing on your plate">
          No open tasks are assigned to you right now.
          {/* A zero that offers nothing is a dead end — the same reasoning as the list
              views' empty states in TabPanels. This is the one screen where the obvious
              next move is to put something on your own plate, so it says so here rather
              than only in the head, where it reads as chrome. */}
          {onAddTask && (
            <div className="mt-4 flex justify-center">
              <AccentButton onClick={onAddTask}>+ Add a task</AccentButton>
            </div>
          )}
        </Empty>
      ) : sections.map((sec) => (
        <div className="mb-6" key={sec.label}>
          <SectionLabel label={sec.label} count={sec.list.length} />
          <div className="flex flex-col gap-2">
            {sec.list.map((t) => (
              <MyWorkRow key={t.zohoTaskId} t={t} email={email} onOpen={onOpen} now={now} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
