'use client';

// The vocabulary every view shared through globals.css, as components.
//
// WHY THIS FILE EXISTS. The remaining views referenced .sec-hdr, .cnt, .empty,
// .stats-row, .stat-card, .t-due and friends about two hundred times between them.
// Inlining the same utility strings at every call site would have been both more work
// and worse: two hundred chances to mistype a token, no single place to fix one, and a
// diff nobody could review. These were already de-facto shared components living in a
// stylesheet; this makes that explicit.
//
// Each one reproduces its legacy rule declaration for declaration. Where the original
// used a compound selector (.stat-card.c-green .sv, .t-due.ov) the branch has to move
// into the markup, because a compound selector has no utility equivalent — those are
// the small maps below rather than string concatenation, so an unknown key falls back
// visibly instead of producing a broken class.

import { cn } from '@/lib/utils';

/** .sec-hdr — the heading row above a list, with its optional count pill. */
export function SectionHeader({ title, count, children }: {
  title: React.ReactNode;
  /** Rendered in the .cnt pill. Pass a string for the "3 of 40" filtered form. */
  count?: React.ReactNode;
  /** Anything right of the count; .sec-hdr .sp used to be the flex-1 spacer. */
  children?: React.ReactNode;
}) {
  return (
    <div className="mb-3 flex items-center gap-2.5">
      <h2 className="text-[15px] font-semibold text-[var(--text)]">{title}</h2>
      {count !== undefined && count !== null && <CountPill>{count}</CountPill>}
      {children}
    </div>
  );
}

/** .cnt — the small bordered pill holding a number. */
export function CountPill({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-[10px] border border-[var(--border)] bg-[var(--bg3)]
      px-2 py-0.5 text-[11px] text-[var(--text3)]">
      {children}
    </span>
  );
}

/** flex-1 spacer, was .sec-hdr .sp. */
export function Spacer() {
  return <span className="flex-1" />;
}

/** .empty / .empty-icon / .empty-title — the "nothing here" block.
 *
 *  Note the deliberate asymmetry with .no-tasks below: an EMPTY STATE on this dashboard
 *  is a claim about a colleague's workload, so the copy always comes from the caller
 *  rather than being defaulted here. See the note in IndexBuilding.tsx. */
export function Empty({ icon, title, children }: {
  icon?: React.ReactNode; title?: React.ReactNode; children?: React.ReactNode;
}) {
  return (
    <div className="px-5 py-[50px] text-center text-[var(--text3)]">
      {icon && <div className="mb-2.5 text-[42px]">{icon}</div>}
      {title && <div className="mb-1.5 text-[15px] font-semibold text-[var(--text2)]">{title}</div>}
      {children}
    </div>
  );
}

/** .no-tasks — the inline "no rows" line inside a table, not a full empty state. */
export function NoTasks({ children }: { children: React.ReactNode }) {
  return <div className="px-4 py-6 text-center text-[13px] text-[var(--text3)]">{children}</div>;
}

/** .stats-row — the auto-fitting grid of stat cards. */
export function StatsRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-[18px] grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-2.5">
      {children}
    </div>
  );
}

// .stat-card.c-* only ever recoloured the VALUE, never the card. Keeping that exact —
// tinting the whole card would change the design, not port it.
const STAT_TONE: Record<string, string> = {
  '': 'text-[var(--text)]',
  'c-green': 'text-[var(--green)]',
  'c-red': 'text-[var(--red)]',
  'c-yellow': 'text-[var(--yellow)]',
  'c-blue': 'text-[var(--accent)]',
};

/** .stat-card with .sl / .sv. `tone` takes the old c-green / c-red / c-yellow / c-blue. */
export function StatCard({ label, value, tone = '' }: {
  label: React.ReactNode; value: React.ReactNode; tone?: string;
}) {
  return (
    <div className="rounded-[var(--radius2)] border border-[var(--border)] bg-[var(--bg2)] px-4 py-[14px]">
      <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text3)]">
        {label}
      </div>
      <div className={cn('text-[22px] font-bold leading-none', STAT_TONE[tone] ?? STAT_TONE[''])}>
        {value}
      </div>
    </div>
  );
}

// .t-due.ov / .dt / .ok / .dn — overdue, due today, fine, done.
const DUE_TONE: Record<string, string> = {
  '': '',
  ov: 'text-[var(--red)]',
  dt: 'text-[var(--yellow)]',
  ok: 'text-[var(--text2)]',
  dn: 'text-[var(--green)]',
};

/** .t-due — a due date in the mono face, coloured by urgency. */
export function DueDate({ tone = '', children, className }: {
  tone?: string; children: React.ReactNode; className?: string;
}) {
  return (
    <span className={cn('font-[family-name:var(--mono)] text-[11px]', DUE_TONE[tone] ?? '', className)}>
      {children}
    </span>
  );
}

/** .avatar — the round initials chip. Size and colour still come from the caller via
 *  avatarProps() in lib/format, which computes a stable colour per person. */
export function Avatar({ initials, style }: {
  initials: React.ReactNode; style?: React.CSSProperties;
}) {
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-full font-bold uppercase"
      style={style}
    >
      {initials}
    </div>
  );
}

// .s-* — the status chip palette. Keys are exactly what lib/format statClass() returns,
// so the mapping stays a lookup rather than a second place that decides what "blocked"
// means. An unknown status falls back to the open styling, which is what the old
// stylesheet did by simply not matching.
const STATUS_TONE: Record<string, string> = {
  's-open': 'bg-[rgba(79,142,247,.12)] text-[var(--accent)]',
  's-inprogress': 'bg-[rgba(245,158,11,.12)] text-[var(--yellow)]',
  's-done': 'bg-[rgba(34,197,94,.12)] text-[var(--green)]',
  's-blocked': 'bg-[rgba(239,68,68,.12)] text-[var(--red)]',
  's-review': 'bg-[rgba(168,85,247,.12)] text-[var(--purple)]',
};

/** .t-status — the rounded status chip. `cls` takes statClass() output verbatim. */
export function StatusChip({ cls, className, children }: {
  cls: string; className?: string; children: React.ReactNode;
}) {
  return (
    <span className={cn(
      'whitespace-nowrap rounded-[10px] px-2 py-0.5 text-[11px] font-medium',
      STATUS_TONE[cls] ?? STATUS_TONE['s-open'],
      className,
    )}>
      {children}
    </span>
  );
}

// .p-* — the priority badge palette, keyed to priClass() output.
const PRI_TONE: Record<string, string> = {
  'p-high': 'bg-[rgba(239,68,68,.15)] text-[var(--red)]',
  'p-medium': 'bg-[rgba(245,158,11,.15)] text-[var(--yellow)]',
  'p-low': 'bg-[rgba(34,197,94,.12)] text-[var(--green)]',
  'p-none': 'bg-[var(--bg4)] text-[var(--text3)]',
};

/** .pri-badge — the small uppercase priority tag. `cls` takes priClass() output. */
export function PriBadge({ cls, className, children }: {
  cls: string; className?: string; children: React.ReactNode;
}) {
  return (
    <span className={cn(
      'rounded-[4px] px-1.5 py-px text-[10px] font-bold uppercase',
      PRI_TONE[cls] ?? PRI_TONE['p-none'],
      className,
    )}>
      {children}
    </span>
  );
}

/**
 * .mtb-task — one compact task line, used by MemberTaskBox, MyWork and ActivityView.
 *
 * `overdue` reproduces .mtb-task.mtb-ov: a 3px red left rule. Note it is applied with
 * border-l-[3px] and NOT alongside a base border, because the original had no other
 * border on this element — adding one would shift every row 1px.
 */
// ...rest is forwarded so MemberTaskBox can hang its drag-and-drop off this element —
// data-tid, draggable and the five drag handlers. They must land on the SAME node as
// the row styling: an extra wrapper here would sit inside a content-visibility:auto
// container and is exactly what globals.css warns against.
export function TaskLine({
  variant = 'divided', overdue, children, className, ...rest
}: {
  /**
   * 'divided' — .mtb-task alone: rows separated by a hairline, last one flush. This is
   *   how rows look stacked inside a MemberTaskBox.
   * 'card'    — .mtb-task + .mw-row, which My Work adds on top: a full 1px border,
   *   --radius corners, a --bg2 ground and 6px between rows.
   *
   * These are a prop rather than extra classes from the caller because twMerge cannot
   * express the difference: `border` does not displace `border-b`, and `last:border-b-0`
   * survives regardless, so a card built by appending utilities keeps a stray divider
   * and the wrong height. Getting this wrong the first time made every My Work row
   * ~8px short and the whole list crept upward.
   */
  variant?: 'divided' | 'card';
  overdue?: boolean;
  children: React.ReactNode;
  className?: string;
} & React.ComponentProps<'div'>) {
  return (
    <div
      {...rest}
      className={cn(
        'flex cursor-pointer items-center gap-2 px-[14px] py-2',
        'transition-colors duration-100 hover:bg-[var(--bg3)]',
        variant === 'card'
          ? 'mb-1.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg2)]'
          : 'border-b border-[var(--border)] last:border-b-0',
        overdue && 'border-l-[3px] border-l-[var(--red)]',
        className,
      )}
    >
      {children}
    </div>
  );
}

/** .mtb-task-main / .mtb-task-name / .mtb-task-proj — the two-line label in a TaskLine. */
export function TaskLineLabel({ primary, secondary, title, secondaryTitle }: {
  primary: React.ReactNode;
  secondary?: React.ReactNode;
  title?: string;
  /** MemberTaskBox puts the full project/client/service breakdown on the second line's
   *  tooltip, because the visible text is truncated to one line. */
  secondaryTitle?: string;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-px">
      <div className="truncate text-[12px] font-medium text-[var(--text)]" title={title}>{primary}</div>
      {secondary
        ? <div className="truncate text-[10px] tracking-[0.1px] text-[var(--text3)]" title={secondaryTitle}>{secondary}</div>
        : null}
    </div>
  );
}

/** .mtb-task-meta — the right-hand cluster of chips in a TaskLine. */
export function TaskLineMeta({ children }: { children: React.ReactNode }) {
  return <div className="flex shrink-0 items-center gap-[5px]">{children}</div>;
}
