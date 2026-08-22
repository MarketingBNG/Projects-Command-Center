'use client';

// Port of rowHtml + the surrounding .task-table markup (index.html:4501-4514, 3657).
//
// The grid-template-columns was declared TWICE in the old code — once in the .cols5 /
// .cols5ov classes in globals.css, and again as an inline string in the JS for the
// header. Both are collapsed into the single COLS map below: the row and the header read
// the same preset, so they cannot drift. Those two classes are gone from the stylesheet
// (see the note there), along with the rest of .tt-row's visual half.

import { avatarProps, isOverdue, isToday, priClass, progColor, statClass, statLabel } from '@/lib/format';
import {
  Avatar as AvatarChip, NoTasks, StatusChip, PriBadge, StatCard as LayoutStatCard,
} from '@/components/ui/layout';
import type { Task } from '@/lib/types';

export type ColPreset = 'cols5' | 'cols5ov';

/** The single source of the row and header grid. The header is a SIBLING of the rows,
 *  never a parent — the rows carry paint containment and would clip it. */
const COLS: Record<ColPreset, string> = {
  cols5:   '1fr 120px 90px 60px 70px',
  cols5ov: '1fr 120px 80px 60px 80px',
};

function Avatar({ name, size = 22 }: { name: string; size?: number }) {
  const { initials, style } = avatarProps(name, size);
  return <AvatarChip initials={initials} style={style} />;
}

export function TaskRow({ t, cols, onOpen }: { t: Task; cols: ColPreset; onOpen: (id: string) => void }) {
  const p = t.progress || 0;
  const st = String(t.status || 'open');
  const isDone = st === 'done' || p >= 100;
  const ov = isOverdue(t.dueDate, p);
  const dt = isToday(t.dueDate);

  return (
    <div
      // .tt-row is kept for its containment half only (see globals.css); every
      // declaration that was visual now lives here, beside the markup it lays out.
      className={`tt-row grid cursor-pointer items-center gap-2.5 border-b
        border-b-[var(--border)] px-4 py-2.5 transition-all duration-[120ms]
        last:border-b-0 hover:bg-[var(--bg3)]
        ${ov ? 'border-l-[3px] border-l-[var(--red)]'
             : dt ? 'border-l-[3px] border-l-[var(--yellow)]' : ''}`}
      style={{ gridTemplateColumns: COLS[cols] }}
      onClick={() => onOpen(t.zohoTaskId)}
    >
      <div>
        <div
          title={t.name}
          className={`truncate text-[13px] font-medium ${
            isDone ? 'text-[var(--text3)] line-through' : 'text-[var(--text)]'}`}
        >
          {t.name}
        </div>
        <div className="truncate text-[11px] text-[var(--text3)]">{t.account || ''}</div>
      </div>
      <div className="flex items-center gap-[5px] text-[12px] text-[var(--text2)]">
        <Avatar name={t.ownerName} /> <span>{(t.ownerName || '—').split(' ')[0]}</span>
      </div>
      <StatusChip cls={statClass(st)}>{statLabel(st)}</StatusChip>
      <div className="flex items-center gap-[5px]">
        <div className="h-1 flex-1 overflow-hidden rounded-sm bg-[var(--bg4)]">
          <div className="h-full rounded-sm transition-[width] duration-300"
            style={{ width: `${p}%`, background: progColor(p) }} />
        </div>
        <span className="text-[10px] text-[var(--text3)]">{p}%</span>
      </div>
      <PriBadge cls={priClass(t.priority)}>{t.priority || '—'}</PriBadge>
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
    <div className="mb-4 overflow-hidden rounded-[var(--radius2)] border border-[var(--border)] bg-[var(--bg2)]">
      {/* Sibling of the rows, never a parent — the rows carry content-visibility and
          paint containment would clip a header nested inside them. Same COLS preset as
          the rows, so the two grids stay aligned. */}
      <div
        className="grid gap-2.5 border-b border-[var(--border)] bg-[var(--bg3)] px-4 py-2
          text-[10px] font-bold uppercase tracking-[0.06em] text-[var(--text3)]"
        style={{ gridTemplateColumns: COLS[cols] }}
      >
        {headers.map((h) => <div key={h}>{h}</div>)}
      </div>
      <div>
        {tasks.length
          ? tasks.map((t) => <TaskRow key={t.zohoTaskId} t={t} cols={cols} onOpen={onOpen} />)
          : <NoTasks>{emptyText}</NoTasks>}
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
