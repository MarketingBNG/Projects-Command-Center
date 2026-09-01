'use client';

// Port of renderWeek / renderWeekKanban / renderWeekDayView (index.html:3434-3532).
//
// The kanban is a GROUPED-BY-STATUS view, and read-only (v27.72).
//
// It used to accept a drag and toast "Status updated". It never updated anything.
// Zoho's `custom_status` takes the status ID — verified live: a task's status is
// {id:'283967000000584849', name:'Completed'} — and the write sent the NAME, which Zoho
// accepts and ignores. So the card moved, the toast said success, and the next refresh
// silently put it back. A write that reports success without writing is worse than no
// write at all, because nobody goes to check.
//
// Restoring the drag needs a status name→id map, which no endpoint on this portal
// appears to expose (the customstatus paths all 400). The IDs do arrive on every task
// in the sweep, so the practical route is to store the status id alongside the name and
// map within a project — a change to the swept shape, hence a follow-up, not a patch.
//
// Note the original comment at :2718: the menu-based reassign was chosen over drag
// because drag does not work on touch and is not keyboard accessible. That applied to
// status too, so the day view was always the accessible path to the same tasks.

import { TaskRow, ttCols } from '../TaskTable';
import { Avatar } from '@/components/ui/layout';
import { useStore } from '@/lib/store';
import { PageHead } from '@/components/ui/glass';
import { avatarProps, parseDate, progColor, todayDate } from '@/lib/format';
import { weekWorkingSet } from '@/lib/tasks';
import type { Task } from '@/lib/types';

const COLS = [
  { key: 'open',       label: 'Open',        color: 'var(--gl-acc)' },
  { key: 'inprogress', label: 'In Progress', color: 'var(--gl-amber)' },
  { key: 'review',     label: 'In Review',   color: 'var(--gl-purple)' },
  { key: 'done',       label: 'Done',        color: 'var(--gl-green)' },
];

export default function Week({
  tracked, onOpen,
}: {
  tracked: Task[];
  onOpen: (id: string) => void;
}) {
  const { state, dispatch } = useStore();
  // weekWorkingSet, not a private predicate — the sidebar badge counts the same
  // function now, so the tab and the view it opens report one number.
  const tasks = weekWorkingSet(tracked);

  return (
    <div>
      <PageHead title="This Week" count={`${tasks.length} in view`}>
        {/* A segmented pair, not two independent buttons: they are one choice, so they
            share an edge and carry role="group" - spec section 7. */}
        <div
          role="group"
          aria-label="Week layout"
          className="mb-1 flex gap-1 rounded-full border border-[var(--gl-line)]
            bg-[var(--gl-nav-bg)] p-1 gl-blur"
        >
          {([['kanban', 'Kanban'], ['day', 'Day view']] as const).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={state.weekViewMode === mode}
              onClick={() => dispatch({ type: 'weekView', mode })}
              className={`min-h-11 cursor-pointer appearance-none rounded-full border-0 px-4
                text-[13px] transition-colors ${
                state.weekViewMode === mode
                  ? 'bg-[var(--gl-pill-bg)] font-semibold text-[var(--gl-pill-fg)]'
                  : 'bg-transparent font-medium text-[var(--gl-sub)] hover:bg-[var(--gl-soft)] hover:text-[var(--gl-ink)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </PageHead>

      <div className="mb-4" />

      {state.weekViewMode === 'day'
        ? <DayView tasks={tasks} onOpen={onOpen} />
        : <Kanban tasks={tasks} onOpen={onOpen} />}
    </div>
  );
}

function Kanban({
  tasks, onOpen,
}: {
  tasks: Task[];
  onOpen: (id: string) => void;
}) {

  return (
    <>
      <div style={{ fontSize: 11, color: 'var(--gl-sub)', marginBottom: 8 }}>
        Your week grouped by status. Change a status in Zoho Projects; open a card here for its details.
      </div>
      <div className="grid grid-cols-4 items-start gap-3">
        {COLS.map((col) => {
          const colTasks = tasks.filter((t) => t.status === col.key || (!t.status && col.key === 'open'));
          return (
            <div key={col.key} className="min-h-[180px] overflow-hidden rounded-[var(--radius2)]
              border border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur">
              {/* The 3px top edge is the column's status colour, which is data. */}
              <div
                style={{ borderTop: `3px solid ${col.color}` }}
                className="flex items-center gap-1.5 border-b border-[var(--gl-line)]
                  px-3 py-2.5 text-[12px] font-semibold"
              >
                {col.label}
                <span className="ml-auto rounded-lg bg-[var(--gl-soft)] px-1.5 py-px
                  text-[11px] text-[var(--gl-sub)]">{colTasks.length}</span>
              </div>
              <div className="flex min-h-[60px] flex-col gap-1.5 p-2">
                {colTasks.length ? colTasks.map((t) => {
                  const { initials, style } = avatarProps(t.ownerName, 18);
                  return (
                    <div
                      key={t.zohoTaskId}
                      data-id={t.zohoTaskId}
                      onClick={() => onOpen(t.zohoTaskId)}
                      // hover:-translate-y-px replaces `transform: translateY(-1px)`.
                      // Tailwind writes the `translate` property, not `transform` — the
                      // legacy .k-card:hover rule had to be deleted for this to take
                      // effect, because the two properties do not conflict and both
                      // would have applied. See the note in globals.css.
                      className="cursor-pointer rounded-[var(--radius)] border
                        border-[var(--gl-line)] bg-[var(--gl-soft)] px-3 py-2.5
                        transition-all duration-150 hover:-translate-y-px
                        hover:bg-[var(--gl-soft)] hover:shadow-[var(--gl-shadow)]"
                    >
                      <div className="mb-1.5 text-[12px] font-medium leading-[1.4] text-[var(--gl-ink)]">
                        {t.name}
                      </div>
                      <div className="flex flex-wrap items-center gap-[5px]">
                        <Avatar initials={initials} style={style} />
                        <span className="max-w-[90px] truncate text-[10px] text-[var(--gl-sub)]">
                          {t.account || ''}
                        </span>
                        {/* flex-1 AND w-9: .prog-bar carried flex:1 while the call site
                            set width:36, so 36px is the basis and flex-grow expands it
                            to fill the row. Keeping only the width leaves a stub bar. */}
                        <div className="h-1 w-9 flex-1 overflow-hidden rounded-sm bg-[var(--gl-soft)]">
                          <div className="h-full rounded-sm"
                            style={{ width: `${t.progress}%`, background: progColor(t.progress) }} />
                        </div>
                        <span className="text-[10px] text-[var(--gl-sub)]">{t.progress}%</span>
                      </div>
                    </div>
                  );
                }) : (
                  // border-2 border-dashed needs no border-0 guard here because all
                  // four sides are wanted — unlike the single-side cases elsewhere.
                  <div
                    id={`dz-${col.key}`}
                    className="rounded-[var(--radius)] border-2 border-dashed
                      border-[var(--gl-line2)] p-[14px] text-center text-[11px] text-[var(--gl-sub)]"
                  >
                    —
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

  // Computed ONCE over every task on screen, not per day. These rows are visually a
  // single table split by day heading, so a day whose tasks happen to be all unflagged
  // must not drop a column the day above it is still showing — the two would be one
  // pixel-misaligned grid.
  const layout = ttCols([...days.flatMap((d) => d.tasks), ...noDue]);

  return (
    <>
      {days.map((day) => (
        <div key={day.label} className="mb-4">
          <div className="mb-2 flex items-center gap-2.5 border-b-2 border-[var(--gl-line)] pb-[5px] pt-[7px]">
            {/* .day-view-hdr.today recoloured only the label, so the branch lives on
                the label rather than the row. */}
            <span className={`flex-1 text-[13px] font-bold ${
              day.isToday ? 'text-[var(--gl-link)]' : 'text-[var(--gl-sub)]'}`}>
              {day.label}
            </span>
            <DayCount>{day.tasks.length}</DayCount>
          </div>
          {day.tasks.length ? (
            <div className="overflow-hidden rounded-[var(--radius2)] border border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur">
              <div>{day.tasks.map((t) => <TaskRow key={t.zohoTaskId} t={t} layout={layout} onOpen={onOpen} />)}</div>
            </div>
          ) : (
            <div className="py-1.5 text-[12px] italic text-[var(--gl-sub)]">No tasks scheduled</div>
          )}
        </div>
      ))}

      {noDue.length > 0 && (
        <div className="mb-4">
          <div className="mb-2 flex items-center gap-2.5 border-b-2 border-[var(--gl-line)] pb-[5px] pt-[7px]">
            <span className="flex-1 text-[13px] font-bold text-[var(--gl-sub)]">
              No Due Date (In Progress)
            </span>
            <DayCount>{noDue.length}</DayCount>
          </div>
          <div className="overflow-hidden rounded-[var(--radius2)] border border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur">
            <div>{noDue.map((t) => <TaskRow key={t.zohoTaskId} t={t} layout={layout} onOpen={onOpen} />)}</div>
          </div>
        </div>
      )}
    </>
  );
}

/** .dvh-cnt — the count pill in a day header. Smaller padding than the shared
 *  CountPill, which is why it is not that. */
function DayCount({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-[10px] border border-[var(--gl-line)] bg-[var(--gl-soft)]
      px-[7px] py-px text-[11px] text-[var(--gl-sub)]">
      {children}
    </span>
  );
}
