'use client';

// Port of rowHtml + the surrounding .task-table markup (index.html:4501-4514, 3657).
//
// The grid-template-columns was declared TWICE in the old code — once in the .cols5 /
// .cols5ov classes in globals.css, and again as an inline string in the JS for the
// header. Both are collapsed into the single COLS map below: the row and the header read
// the same preset, so they cannot drift. Those two classes are gone from the stylesheet
// (see the note there), along with the rest of .tt-row's visual half.

import { CalendarCheck2, ExternalLink, Flame } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { avatarProps, isOverdue, istDayNumFromMs, isToday, priClass, progColor, statClass, statLabel } from '@/lib/format';
import {
  Avatar as AvatarChip, NoTasks, StatusChip, PriBadge, StatCard as LayoutStatCard,
} from '@/components/ui/layout';
import type { Task } from '@/lib/types';

export type ColPreset = 'cols5' | 'cols5ov';

/** The single source of the row and header grid. The header is a SIBLING of the rows,
 *  never a parent — the rows carry paint containment and would clip it.
 *
 *  Per column rather than one string, because the last two are now conditional — see
 *  ttCols() below. The Task column is the 1fr that absorbs whatever the others release. */
const COLS: Record<ColPreset, { owner: string; status: string; progress: string; priority: string }> = {
  cols5:   { owner: '120px', status: '90px', progress: '60px', priority: '70px' },
  cols5ov: { owner: '120px', status: '80px', progress: '60px', priority: '80px' },
};

/** Which of the optional columns this particular set of tasks has anything to say, and
 *  the grid template that follows from it. */
export interface TtCols { template: string; progress: boolean; priority: boolean; }

/** Bulk-selection wiring. Absent for every viewer who cannot write to Zoho — a checkbox
 *  that can only ever produce a 403 is worse than no checkbox. */
export interface TtSelection {
  selected: Set<string>;
  /** `range` is true for a shift-click: select everything between the last click and
   *  this one, which is how anyone triaging 2,013 rows expects to work. */
  onToggle: (zohoTaskId: string, range: boolean) => void;
}

/**
 * Progress and Priority are dropped when NOT ONE task in the set carries them.
 *
 * On the live index that is the normal case, not an edge case: completion_percentage is
 * 0 on effectively every open task (this team tracks progress by moving the Zoho status,
 * not by dragging a percentage), and priority is unset on all but the handful a partner
 * has flagged urgent. So All Tasks was spending 130px per row — beside the one column
 * anybody reads — on a 0% bar drawn at zero width and the word NONE, and squeezing the
 * task name that had to be truncated to fit them.
 *
 * Dropped only when the whole set is empty of them, so a column never disappears while
 * it still has something in it, and the moment one task is flagged urgent the Priority
 * column comes back for everybody. The same rule as the board's column widths: the
 * layout follows the work that is actually there.
 */
export function ttCols(tasks: Task[], preset: ColPreset = 'cols5', selectable = false): TtCols {
  const w = COLS[preset];
  const progress = tasks.some((t) => (t.progress || 0) > 0);
  const priority = tasks.some((t) => {
    const p = String(t.priority || '').trim().toLowerCase();
    return p !== '' && p !== 'none' && p !== '—';
  });
  return {
    progress,
    priority,
    template: [selectable ? '26px' : null, '1fr', w.owner, w.status,
      progress ? w.progress : null, priority ? w.priority : null]
      .filter(Boolean).join(' '),
  };
}

/** Today as an IST YYYY-MM-DD. The same calendar day every view compares against —
 *  a US partner clicking "due today" must write the day their IST colleagues see. */
function istTodayIso(): string {
  return new Date(istDayNumFromMs(Date.now()) * 86400000).toISOString().slice(0, 10);
}

/** What a row can do without opening anything. Each is optional so a view only offers
 *  what its viewer may actually perform. */
export interface TtRowActions {
  /** Set this task's due date to an ISO day. Leaders only — the proxy 403s everyone else. */
  onSetDue?: (t: Task, iso: string) => void;
  onToggleUrgent?: (t: Task) => void;
  /** The task's own Zoho URL, or '' when it has no project to link into. */
  zohoUrl?: (t: Task) => string;
}

/**
 * The hover strip. Hidden until the row is hovered or something inside it has focus, so
 * it costs no width in the resting state — group-hover plus focus-within, because a
 * keyboard user never hovers and would otherwise be unable to reach these at all.
 */
function RowActions({ t, actions }: { t: Task; actions: TtRowActions }) {
  const url = actions.zohoUrl?.(t) || '';
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  const btn = 'grid size-6 cursor-pointer appearance-none place-items-center rounded-[var(--radius)] '
    + 'border-0 bg-transparent p-0 text-[var(--text3)] transition-colors '
    + 'hover:bg-[var(--bg4)] hover:text-[var(--text)]';
  return (
    <div
      className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity
        group-hover/tt:opacity-100 focus-within:opacity-100"
      onClick={stop}
    >
      {actions.onSetDue && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" className={btn} aria-label="Due today"
              onClick={() => actions.onSetDue!(t, istTodayIso())}>
              <CalendarCheck2 size={13} />
            </button>
          </TooltipTrigger>
          <TooltipContent>Set due today</TooltipContent>
        </Tooltip>
      )}
      {actions.onToggleUrgent && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" className={btn} aria-label="Toggle urgent"
              onClick={() => actions.onToggleUrgent!(t)}>
              <Flame size={13} className={/high|urgent/i.test(t.priority || '') ? 'text-[var(--red)]' : ''} />
            </button>
          </TooltipTrigger>
          <TooltipContent>{/high|urgent/i.test(t.priority || '') ? 'Clear urgent' : 'Mark urgent'}</TooltipContent>
        </Tooltip>
      )}
      {url && (
        <Tooltip>
          <TooltipTrigger asChild>
            {/* A real <a>: middle-click and open-in-new-tab must keep working, which a
                button with an onClick would silently break. */}
            <a href={url} target="_blank" rel="noopener noreferrer" className={btn} aria-label="Open in Zoho">
              <ExternalLink size={13} />
            </a>
          </TooltipTrigger>
          <TooltipContent>Open in Zoho</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}

function Avatar({ name, size = 22 }: { name: string; size?: number }) {
  const { initials, style } = avatarProps(name, size);
  return <AvatarChip initials={initials} style={style} />;
}

export function TaskRow({ t, layout, onOpen, selection, actions }: {
  t: Task;
  layout: TtCols;
  onOpen: (id: string) => void;
  selection?: TtSelection;
  /** Row-level actions, revealed on hover. Every one of these used to cost a panel
   *  open first — three clicks to do the thing the row is already describing. */
  actions?: TtRowActions;
}) {
  const p = t.progress || 0;
  const st = String(t.status || 'open');
  const isDone = st === 'done' || p >= 100;
  const ov = isOverdue(t.dueDate, p);
  const dt = isToday(t.dueDate);

  return (
    <div
      // .tt-row is kept for its containment half only (see globals.css); every
      // declaration that was visual now lives here, beside the markup it lays out.
      className={`tt-row group/tt grid cursor-pointer items-center gap-2.5 border-b
        border-b-[var(--border)] px-4 py-2.5 transition-all duration-[120ms]
        last:border-b-0 hover:bg-[var(--bg3)]
        ${ov ? 'border-l-[3px] border-l-[var(--red)]'
             : dt ? 'border-l-[3px] border-l-[var(--yellow)]' : ''}`}
      style={{ gridTemplateColumns: layout.template }}
      onClick={() => onOpen(t.zohoTaskId)}
    >
      {selection && (
        // stopPropagation, or ticking a box also opens the flyout over the list being
        // triaged. Label-less on purpose: the row's own title is the label, and a
        // visible one would eat the column.
        <input
          type="checkbox"
          aria-label={`Select ${t.name || 'task'}`}
          checked={selection.selected.has(t.zohoTaskId)}
          onClick={(e) => { e.stopPropagation(); selection.onToggle(t.zohoTaskId, e.shiftKey); }}
          onChange={() => { /* handled on click, which is where shiftKey lives */ }}
          className="size-3.5 cursor-pointer accent-[var(--accent)]"
        />
      )}
      <div className="flex min-w-0 items-center gap-2">
      <div className="min-w-0 flex-1">
        <div
          title={t.name}
          className={`truncate text-[13px] font-medium ${
            isDone ? 'text-[var(--text3)] line-through' : 'text-[var(--text)]'}`}
        >
          {t.name}
        </div>
        <div className="truncate text-[11px] text-[var(--text3)]">{t.account || ''}</div>
      </div>
      {actions && <RowActions t={t} actions={actions} />}
      </div>
      <div className="flex items-center gap-[5px] text-[12px] text-[var(--text2)]">
        <Avatar name={t.ownerName} /> <span>{(t.ownerName || '—').split(' ')[0]}</span>
      </div>
      <StatusChip cls={statClass(st)}>{statLabel(st)}</StatusChip>
      {layout.progress && (
        <div className="flex items-center gap-[5px]">
          <div className="h-1 flex-1 overflow-hidden rounded-sm bg-[var(--bg4)]">
            <div className="h-full rounded-sm transition-[width] duration-300"
              style={{ width: `${p}%`, background: progColor(p) }} />
          </div>
          <span className="text-[10px] text-[var(--text3)]">{p}%</span>
        </div>
      )}
      {layout.priority && <PriBadge cls={priClass(t.priority)}>{t.priority || '—'}</PriBadge>}
    </div>
  );
}

export default function TaskTable({
  tasks, cols = 'cols5', headers = ['Task', 'Owner', 'Status', 'Progress', 'Priority'],
  onOpen, emptyText = 'No tasks found', selection, onSelectAll, actions, emptyAction,
}: {
  tasks: Task[];
  cols?: ColPreset;
  headers?: string[];
  onOpen: (id: string) => void;
  emptyText?: string;
  selection?: TtSelection;
  /** Ticks or clears every row currently rendered — the FILTERED set, never the whole
   *  tab. "Select all" that reaches rows the viewer cannot see is how a bulk write ends
   *  up touching work nobody looked at. */
  onSelectAll?: (checked: boolean) => void;
  actions?: TtRowActions;
  /** Somewhere to go when the list is empty. An empty view that offers nothing is a
   *  dead end — "Nothing due tomorrow" is true and useless on its own. */
  emptyAction?: { label: string; onClick: () => void };
}) {
  // One decision for the whole table, so the header and every row agree. `headers` is
  // POSITIONAL — index 3 is the progress column and 4 the priority one, whatever a
  // caller has chosen to name them ('%' in Today.tsx) — so they are dropped by index
  // rather than by matching on the label.
  const layout = ttCols(tasks, cols, !!selection);
  const heads = headers.filter((_, i) =>
    (i !== 3 || layout.progress) && (i !== 4 || layout.priority));
  const allChecked = !!tasks.length && tasks.every((t) => selection?.selected.has(t.zohoTaskId));

  return (
    <div className="mb-4 overflow-hidden rounded-[var(--radius2)] border border-[var(--border)] bg-[var(--bg2)]">
      {/* Sibling of the rows, never a parent — the rows carry content-visibility and
          paint containment would clip a header nested inside them. Same COLS preset as
          the rows, so the two grids stay aligned. */}
      <div
        className="grid gap-2.5 border-b border-[var(--border)] bg-[var(--bg3)] px-4 py-2
          text-[10px] font-bold uppercase tracking-[0.06em] text-[var(--text3)]"
        style={{ gridTemplateColumns: layout.template }}
      >
        {selection && (
          <input
            type="checkbox"
            aria-label={allChecked ? 'Clear selection' : 'Select every row shown'}
            checked={allChecked}
            onChange={(e) => onSelectAll?.(e.target.checked)}
            className="size-3.5 cursor-pointer accent-[var(--accent)]"
          />
        )}
        {heads.map((h) => <div key={h}>{h}</div>)}
      </div>
      <div>
        {tasks.length
          ? tasks.map((t) => (
            <TaskRow key={t.zohoTaskId} t={t} layout={layout} onOpen={onOpen}
              selection={selection} actions={actions} />
          ))
          : (
            <NoTasks>
              {emptyText}
              {emptyAction && (
                <>
                  {' · '}
                  <button
                    type="button"
                    onClick={emptyAction.onClick}
                    className="cursor-pointer appearance-none border-0 bg-transparent p-0
                      font-semibold text-[var(--accent)] underline"
                  >
                    {emptyAction.label}
                  </button>
                </>
              )}
            </NoTasks>
          )}
      </div>
    </div>
  );
}

// StatCard moved to components/ui/layout.tsx, where the rest of the shared vocabulary
// now lives. Kept here as a thin re-export under the original name and prop shape so the
// existing call sites do not all have to change in the same commit: `cls` maps onto the
// new `tone`, which accepts the same c-green / c-red / c-yellow / c-blue values.
export function StatCard({ label, value, cls = '' }: { label: string; value: React.ReactNode; cls?: string }) {
  return <LayoutStatCard label={label} value={value} tone={cls} />;
}
