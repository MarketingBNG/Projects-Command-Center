'use client';

// The running-timer banner. Port of #timer-banner / renderTimerBanner (v29.0).
//
// Fixed to the bottom centre and present on every view, because the thing it prevents is
// forgetting: a timer you cannot see is a timer that runs overnight and gets capped at
// twelve hours. The elapsed clock is the largest element for the same reason.
//
// Renders nothing when nothing runs — no placeholder, no "not tracking" state. A control
// that is always present teaches people to stop reading it.

import { fmtElapsed, useTimer } from '@/components/useTimer';

export default function TimerBanner() {
  const { running, elapsedMs, busy, stop } = useTimer();
  if (!running) return null;

  return (
    <div
      className="fixed bottom-[18px] left-1/2 z-[9999] flex max-w-[90vw] -translate-x-1/2
        items-center gap-2.5 rounded-full border border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur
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
    </div>
  );
}
