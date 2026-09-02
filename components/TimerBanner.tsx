'use client';

// The running-timer banner. Port of #timer-banner / renderTimerBanner (v29.0).
//
// Fixed to the bottom centre and present on every view, because the thing it prevents is
// forgetting: a timer you cannot see is a timer that runs overnight and gets capped at
// twelve hours. The elapsed clock is the largest element for the same reason.
//
// Renders nothing when nothing runs — no placeholder, no "not tracking" state. A control
// that is always present teaches people to stop reading it.

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { fmtElapsed, useTimer } from '@/components/useTimer';
import { MOVE, when } from '@/lib/motion';

export default function TimerBanner() {
  const { running, elapsedMs, busy, stop } = useTimer();
  const still = useReducedMotion();

  // Rises from the bottom edge and drops back into it, the same 8px travel BulkBar
  // uses — they are the same kind of object (a pill docked to an edge, present only
  // while something is in flight) and two different entrances for one shape would read
  // as two different apps. Exiting matters more here than entering: Stop is a click
  // someone makes and then looks away from, and a pill that fades downward confirms
  // the timer ended where an instant disappearance just looks like a lost element.
  //
  // `y` is safe alongside the -translate-x-1/2 class: Tailwind's translate-x sets the
  // `translate` property and motion sets `transform`, and CSS composes the two. The
  // trap is the reverse — writing `x` here would fight the class (see globals.css).
  return (
    <AnimatePresence initial={false}>
      {running && (
        <motion.div
          initial={still ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={still ? { opacity: 0 } : { opacity: 0, y: 8 }}
          transition={when(still, MOVE)}
          className="fixed bottom-[18px] left-1/2 z-[9999] flex max-w-[90vw] -translate-x-1/2
            // --gl-pop, NOT --gl-card. This pill is FIXED over whatever is on screen,
            // and --gl-card is 7% white in the dark theme — the task list read straight
            // through the elapsed clock and the Stop button, which on the one control
            // whose job is to be noticed is the worst place for it.
            items-center gap-2.5 rounded-full border border-[var(--gl-line)] bg-[var(--gl-pop)] gl-blur
            py-2 pl-4 pr-2 text-[13px] shadow-[0_8px_28px_rgba(0,0,0,.35)]"
          role="status"
          aria-live="off"
        >
          {/* .tb-dot — the pulse says "still running" without needing to read the digits. */}
          <span className="size-[9px] shrink-0 animate-pulse rounded-full bg-[var(--gl-red)]" />
          <span className="shrink-0 font-bold tabular-nums text-[var(--gl-ink)]">
            {fmtElapsed(elapsedMs)}
          </span>
          <span
            className="max-w-[220px] overflow-hidden text-ellipsis whitespace-nowrap text-[var(--gl-sub)]"
            title={running.taskName || ''}
          >
            {running.taskName || 'Timing…'}
          </span>
          <button
            type="button"
            onClick={stop}
            disabled={busy}
            className="shrink-0 rounded-full border-none bg-[var(--gl-red)] px-[13px] py-[5px]
              font-semibold text-white hover:brightness-110 disabled:opacity-60"
          >
            ⏹ Stop
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
