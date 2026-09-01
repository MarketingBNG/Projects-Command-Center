'use client';

// The glass revamp's shared vocabulary, lifted from the prototype in New/.
//
// Every number here is the prototype's — the 22px card radius, the 42px/300 h1, the 9px
// row padding, the 14px row radius. They are not re-derived and should not be rounded to
// something tidier: the design was tuned against a rendered screen and this file is the
// only place they are written down, so a change here is a change everywhere.
//
// These exist because the alternative is each view spelling the same card and the same
// row for itself. That is how the old dark UI ended up with three spellings of a task row
// that had drifted apart, which is a mess this port should not recreate on the way past.

import { daysLateAt, fmtDate, isOverdueAt, isTodayAt } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Task } from '@/lib/types';

/**
 * The page title block. Every view opens with one: an h1, an optional count beside it,
 * then whatever controls the view puts on the right.
 *
 * 42px at weight 300 is very light and very large, which is the whole point — it is the
 * only thing on the page at that size, so it orients without needing to shout. It drops
 * to 30px under `lg` because at a laptop width 42px pushes the count and the controls
 * onto a second row.
 */
export function PageHead({
  title, count, children,
}: {
  title: React.ReactNode;
  /** The line beside the title — "2,274 assigned", "126 open · focus view". */
  count?: React.ReactNode;
  /** Right-hand controls. Pushed over by a flex spacer, so they sit against the edge. */
  children?: React.ReactNode;
}) {
  return (
    <div className="mb-1.5 mt-3.5 flex flex-wrap items-end gap-6">
      <h1 className="text-[30px] font-light leading-none tracking-[-0.01em] text-[var(--gl-ink)] lg:text-[42px]">
        {title}
      </h1>
      {count != null && (
        <span className="pb-2 text-[14px] font-normal text-[var(--gl-sub)]">{count}</span>
      )}
      <div className="flex-1" />
      {children}
    </div>
  );
}

/** The subline under a title — the greeting's second line. On the canvas, so
 *  --gl-on-canvas rather than --gl-sub; see the token's note in globals.css. */
export function HeadSub({ children }: { children: React.ReactNode }) {
  return <div className="mt-1.5 text-[13.5px] text-[var(--gl-on-canvas)]">{children}</div>;
}

/**
 * A headline figure. Three or four of these sit in a row under the title.
 *
 * No icon disc. The prototype puts an emoji in a 34px accent circle beside each one; with
 * no glyph it is a pale empty ring that reads as a skeleton still loading, and with one it
 * is three more emoji on a screen whose job is to be read as numbers. The label already
 * distinguishes them.
 */
export function BigStat({ value, label }: { value: React.ReactNode; label: string }) {
  return (
    <div>
      <div className="text-[28px] font-normal leading-none tracking-[-0.02em] text-[var(--gl-ink)] lg:text-[40px]">
        {value}
      </div>
      <div className="mt-[3px] text-[12px] text-[var(--gl-sub)]">{label}</div>
    </div>
  );
}

/** The row that holds them. 36px apart, baseline-aligned on the numbers. */
export function BigStatRow({ children }: { children: React.ReactNode }) {
  return <div className="mb-7 mt-4 flex flex-wrap items-end gap-x-9 gap-y-6">{children}</div>;
}

/**
 * The three Today pills. Differentiated by TREATMENT, not by colour, which is spec §6's
 * point: solid accent, then accent-tinted with an accent edge, then a bare outline. Three
 * pills in three colours read as three unrelated warnings.
 */
export function MiniPill({
  tone = 'quiet', children,
}: {
  tone?: 'solid' | 'tinted' | 'quiet';
  children: React.ReactNode;
}) {
  const skin = {
    solid: 'bg-[var(--gl-pill-bg)] text-[var(--gl-pill-fg)] font-semibold px-[18px] py-[9px]',
    tinted: 'bg-[var(--gl-acc-soft)] border border-[var(--gl-acc)] text-[var(--gl-ink)] font-semibold px-[17px] py-2',
    quiet: 'border border-[var(--gl-line2)] text-[var(--gl-sub)] font-medium px-[17px] py-2',
  }[tone];
  return (
    <span className={cn('whitespace-nowrap rounded-full text-[13px]', skin)}>{children}</span>
  );
}

/**
 * The glass card. 22px radius, --gl-card, one --gl-line hairline, the shadow, and the
 * blur — which is unconditional because --gl-blur is 0px under reduce-transparency.
 *
 * `overflow-hidden` is from the prototype and is load-bearing on the member cards: their
 * scrolling task list has to be clipped by the rounded corner, not spill past it.
 */
export function Card({ className, children, ...rest }: React.ComponentProps<'section'>) {
  return (
    <section
      className={cn(
        `overflow-hidden rounded-[22px] border border-[var(--gl-line)] bg-[var(--gl-card)]
         shadow-[var(--gl-shadow)] gl-blur`,
        className,
      )}
      {...rest}
    >
      {children}
    </section>
  );
}

/** An uppercase section label with its count — "OVERDUE 3". 12px, never smaller. */
export function SectionLabel({ label, count }: { label: React.ReactNode; count?: React.ReactNode }) {
  return (
    <div className="mb-2.5 flex items-center gap-2.5">
      <span className="text-[12px] font-semibold uppercase tracking-[0.1em] text-[var(--gl-sub)]">
        {label}
      </span>
      {count != null && (
        <span className="rounded-full bg-[var(--gl-soft)] px-[9px] py-0.5 font-[var(--mono)] text-[12px] text-[var(--gl-sub)]">
          {count}
        </span>
      )}
    </div>
  );
}

/** The outline button — "My scorecard", "Day view". 44px tall, per spec §7. */
export function GhostButton({ className, ...rest }: React.ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className={cn(
        `mb-1 min-h-11 cursor-pointer appearance-none rounded-full border border-[var(--gl-line2)]
         bg-transparent px-[18px] text-[13px] font-medium text-[var(--gl-ink)]
         transition-colors hover:bg-[var(--gl-soft)]`,
        className,
      )}
      {...rest}
    />
  );
}

/** The filled button — "Close out day". Accent ground, dark ink, never white. */
export function AccentButton({ className, ...rest }: React.ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className={cn(
        `mb-1 min-h-11 cursor-pointer appearance-none rounded-full border-0
         bg-[var(--gl-pill-bg)] px-5 text-[13px] font-semibold text-[var(--gl-pill-fg)]
         transition-colors hover:bg-[var(--gl-acc-press)]`,
        className,
      )}
      {...rest}
    />
  );
}

/** The pill search field, for the board and the list views. */
export function SearchField({ className, ...rest }: React.ComponentProps<'input'>) {
  return (
    <input
      type="text"
      className={cn(
        `mb-1.5 min-h-11 min-w-[150px] rounded-full border border-[var(--gl-line2)]
         bg-[var(--gl-card)] px-[18px] text-[13px] text-[var(--gl-ink)]
         placeholder:text-[var(--gl-sub)] lg:min-w-[230px]`,
        className,
      )}
      {...rest}
    />
  );
}

/** A filter chip — the board's Focus / Active now / Overdue row. */
export function FilterChip({
  on, className, ...rest
}: React.ComponentProps<'button'> & { on?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      className={cn(
        'min-h-11 cursor-pointer appearance-none rounded-full border px-[18px] text-[13px] transition-colors',
        on
          ? 'border-[var(--gl-pill-bg)] bg-[var(--gl-pill-bg)] font-semibold text-[var(--gl-pill-fg)]'
          : 'border-[var(--gl-line2)] bg-transparent font-medium text-[var(--gl-sub)] hover:bg-[var(--gl-soft)] hover:text-[var(--gl-ink)]',
        className,
      )}
      {...rest}
    />
  );
}

/** The status chip on a task row: a coloured dot plus the label, on --gl-soft. */
export function StatusChip({ tone, label }: { tone: string; label: string }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--gl-soft)] px-3 py-1 text-[12px] font-medium text-[var(--gl-sub)]">
      <span className="size-[7px] rounded-full" style={{ background: tone }} />
      {label}
    </span>
  );
}

/** Status → token. The five lib/format.ts normStat returns, per spec §5. */
export const STATUS_TONE: Record<string, string> = {
  open: 'var(--gl-blue)',
  inprogress: 'var(--gl-amber)',
  review: 'var(--gl-purple)',
  done: 'var(--gl-green)',
  blocked: 'var(--gl-red)',
};

/**
 * The due pill, in the prototype's four states.
 *
 * Overdue is the only one that gets a colour ground, because it is the only one that is a
 * problem. "today" is accented, a date is quiet, and undated is orange text on the quiet
 * ground — loud enough to notice on a portal where 41% of open work has no date, quiet
 * enough not to look like lateness, which it is not.
 */
export function DuePill({ text, kind }: { text: string; kind: 'late' | 'today' | 'dated' | 'none' }) {
  const skin = {
    late: 'font-semibold text-[var(--gl-red)] bg-[color-mix(in_oklab,var(--gl-red)_13%,transparent)]',
    today: 'font-semibold text-[var(--gl-ink)] bg-[var(--gl-acc-soft)]',
    dated: 'font-medium text-[var(--gl-sub)] bg-[var(--gl-soft)]',
    none: 'font-medium text-[var(--gl-orange)] bg-[var(--gl-soft)]',
  }[kind];
  return (
    <span className={cn('shrink-0 whitespace-nowrap rounded-full px-2.5 py-[3px] text-[12px]', skin)}>
      {text}
    </span>
  );
}

/**
 * A task row inside a card or a section. `selected` draws an inset accent ring rather than
 * a background change, so the row's own status colours are not disturbed by selection.
 *
 * A real <div role="button" tabIndex={0}> with a key handler, because spec §7 wants the
 * rows focusable and Enter to open. The whole row is the target, which is why this is not
 * a <button> — a button cannot legally contain the chips and pills it holds.
 */
export function TaskRow({
  onOpen, selected, className, children,
}: {
  onOpen?: () => void;
  selected?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role={onOpen ? 'button' : undefined}
      tabIndex={onOpen ? 0 : undefined}
      onClick={onOpen}
      onKeyDown={onOpen ? (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); }
      } : undefined}
      className={cn(
        'flex items-center gap-[9px] rounded-[14px] px-2.5 py-[9px]',
        onOpen && 'cursor-pointer hover:bg-[var(--gl-soft)]',
        selected && 'shadow-[inset_0_0_0_2px_var(--gl-acc)]',
        className,
      )}
    >
      {children}
    </div>
  );
}

/** The two stacked lines inside a row: the task, then its client/project. */
export function RowTitle({ name, sub, title }: { name: string; sub?: string; title?: string }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-px">
      <div className="truncate text-[13px] font-medium text-[var(--gl-ink)]" title={title ?? name}>
        {name}
      </div>
      {sub && <div className="truncate text-[12px] text-[var(--gl-sub)]">{sub}</div>}
    </div>
  );
}

/**
 * Which due pill a task gets. ONE definition, called by every view, from the same
 * predicates the filters and the board columns use (lib/format.ts) — a view that decided
 * for itself what "late" meant is how a row could read `2d late` under a tab that had
 * already excluded it.
 *
 * `now` is passed in rather than read here: these are rendered during a view's render,
 * and a second clock read mid-render can bucket two rows of the same task differently
 * across midnight IST. See lib/use-now.ts.
 */
export function duePillFor(t: Task, now: number): { text: string; kind: 'late' | 'today' | 'dated' | 'none' } {
  if (!t.dueDate) return { text: 'no date', kind: 'none' };
  if (isOverdueAt(t.dueDate, t.progress, now)) return { text: `${daysLateAt(t.dueDate, now)}d late`, kind: 'late' };
  if (isTodayAt(t.dueDate, now)) return { text: 'today', kind: 'today' };
  return { text: fmtDate(t.dueDate), kind: 'dated' };
}
