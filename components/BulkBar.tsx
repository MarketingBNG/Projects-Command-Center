'use client';

// The bar that appears when rows are ticked. Its whole reason for existing is the 89%:
// 2,013 of 2,266 open tasks in this portal carry no due date, and every date-driven view
// — Today, Tomorrow, This Week, Overdue, the board's columns — is therefore built on the
// other 11%. Dating that backlog one task at a time is not a thing anyone will finish.
//
// Deliberately NOT a confirm dialog per task. The single reschedule is fenced behind one
// (lib/reschedule.ts explains why: it writes a client commitment date), and that fence
// is kept HERE as the count in the button — "Set 18 to today" names the blast radius
// before the click, and the toast afterwards reports what actually landed. A modal per
// task in a batch of twenty is a fence nobody reads by the fourth one.

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useTimer } from './useTimer';
import { useState } from 'react';
import { X } from 'lucide-react';
import { MOVE, when } from '@/lib/motion';
import { istDayNumFromMs } from '@/lib/format';

/** IST calendar days, so a partner abroad writes the day their colleagues will read. */
function isoInDays(n: number): string {
  return new Date((istDayNumFromMs(Date.now()) + n) * 86400000).toISOString().slice(0, 10);
}

const PRESETS: { label: string; days: number }[] = [
  { label: 'Today', days: 0 },
  { label: 'Tomorrow', days: 1 },
  { label: 'In 3 days', days: 3 },
  { label: 'Next week', days: 7 },
];

export default function BulkBar({
  count, busy, onSetDue, onClear,
}: {
  count: number;
  /** Live progress of a running batch — the bar reports it rather than freezing. */
  busy: { done: number; total: number } | null;
  onSetDue: (iso: string) => void;
  onClear: () => void;
}) {
  const still = useReducedMotion();
  // The timer pill is fixed 18px off the bottom edge and this bar is sticky 12px off it,
  // so with both on screen the pill lands on top of the bar — over the date field and
  // the Set button, which is a write nobody can reach. The bar reads the timer directly
  // rather than being told about it by a prop: nothing between here and AppShell has any
  // business knowing, and useTimer is already a shared context.
  const { running } = useTimer();
  const [custom, setCustom] = useState('');

  return (
    <AnimatePresence initial={false}>
      {count > 0 && (
        <motion.div
          initial={still ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={still ? { opacity: 0 } : { opacity: 0, y: 8 }}
          transition={when(still, MOVE)}
          // Sticky to the bottom of the scroller rather than fixed to the viewport: the
          // detail panel is a flex sibling, and a viewport-fixed bar would sit under it.
          // --gl-pop, not --gl-soft. --gl-soft is an 8% tint — a fine hover wash on a
          // row and no kind of surface: task rows scrolled under this bar and were
          // readable through its own labels and buttons.
          // The dodge is on `bottom`, not a margin: `bottom` is what positions a sticky
          // element against the scrollport, and a margin-bottom on one leaves its
          // resting offset exactly where it was.
          className={`sticky z-10 mb-1 flex flex-wrap items-center gap-2
            rounded-[var(--radius2)] border border-[color-mix(in_oklab,var(--gl-link)_35%,transparent)]
            bg-[var(--gl-pop)] gl-blur px-3 py-2 shadow-lg ${running ? 'bottom-[74px]' : 'bottom-3'}`}
        >
          <span className="text-[12px] font-semibold text-[var(--gl-ink)]">
            {busy ? `Writing ${busy.done} of ${busy.total}…` : `${count} selected`}
          </span>

          {!busy && (
            <>
              <span className="text-[11px] text-[var(--gl-sub)]">Set due date</span>
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => onSetDue(isoInDays(p.days))}
                  className="cursor-pointer appearance-none rounded-[var(--radius)]
                    border border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur px-2.5 py-1
                    text-[12px] font-semibold text-[var(--gl-sub)] transition-colors
                    hover:bg-[var(--gl-soft)] hover:text-[var(--gl-ink)]"
                >
                  {p.label}
                </button>
              ))}
              {/* A date input rather than a further set of presets: the reason someone
                  is dating a 200-task backlog is usually a specific deadline. */}
              <input
                type="date"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                className="rounded-[var(--radius)] border border-[var(--gl-line)]
                  bg-[var(--gl-card)] gl-blur px-2 py-1 text-[12px] text-[var(--gl-ink)]"
              />
              <button
                type="button"
                disabled={!custom}
                onClick={() => custom && onSetDue(custom)}
                className="cursor-pointer appearance-none rounded-[var(--radius)]
                  border border-[color-mix(in_oklab,var(--gl-link)_35%,transparent)] bg-[color-mix(in_oklab,var(--gl-link)_15%,transparent)]
                  px-2.5 py-1 text-[12px] font-semibold text-[var(--gl-link)]
                  transition-colors hover:bg-[color-mix(in_oklab,var(--gl-link)_25%,transparent)]
                  disabled:cursor-not-allowed disabled:opacity-40"
              >
                Set {count}
              </button>
            </>
          )}

          <span className="flex-1" />
          <button
            type="button"
            onClick={onClear}
            aria-label="Clear selection"
            className="grid size-6 cursor-pointer appearance-none place-items-center
              rounded-[var(--radius)] border-0 bg-transparent p-0 text-[var(--gl-sub)]
              transition-colors hover:bg-[var(--gl-soft)] hover:text-[var(--gl-ink)]"
          >
            <X size={14} />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
