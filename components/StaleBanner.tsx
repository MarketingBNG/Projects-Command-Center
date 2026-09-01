'use client';

// The "your board may be frozen" banner. Port of ensureStaleBanner() / the banner half of
// updateFreshness() (public/index.html:5372-5426, v27.51/55/56).
//
// Deliberately loud and deliberately rare. It only appears once a scheduled sweep has
// clearly been missed (BOARD_STALE_MS, ~4.5h) — a warning that fires during a healthy
// cycle is a warning people learn to dismiss, which is how frozen data goes unnoticed.

import { useEffect, useState } from 'react';
// NOTE ON border-0 BELOW — it is not redundant. Preflight is deliberately not imported
// (see globals.css), so a <button> keeps the user-agent default `border: 2px outset`.
// Every legacy rule for these buttons said `border: none` explicitly; dropping that and
// not replacing it added 2px top and bottom, which pushed every view down by 4px. Any
// raw <button> styled with utilities in this codebase needs border-0 or an explicit
// border-<width>.
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { freshnessDisplay } from '@/lib/freshness';
import { MOVE, when } from '@/lib/motion';

export default function StaleBanner({
  snapshotBuilt, unknownSince, isFullAccess, onRefresh,
}: {
  snapshotBuilt: number | null;
  unknownSince: number | null;
  isFullAccess: boolean;
  /** Partner/controller only — kicks a rebuild. Absent for everyone else. */
  onRefresh?: () => void;
}) {
  // Age is a function of wall-clock, so the banner has to re-evaluate on its own or a
  // board left open overnight keeps claiming it is fresh.
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  const still = useReducedMotion();
  const { banner } = freshnessDisplay(snapshotBuilt, unknownSince, isFullAccess);

  // The AnimatePresence wrapper stays mounted and the banner is the conditional child,
  // rather than an early `return null`. That is the whole trick: a component that
  // returns null has already left the tree, so there is nothing for an exit animation
  // to play on. Here the height collapse and fade run when a refresh lands, so the
  // views below settle upward instead of jumping the moment the sweep finishes.
  return (
    <AnimatePresence initial={false}>
      {banner && (
        // Two states, and the difference is the whole point: red means the data IS stale,
        // amber means a refresh is already running. The button colour tracks it too, so a
        // person does not read "Refresh now" in alarm-red while it is mid-refresh.
        <motion.div
          id="stale-banner"
          initial={still ? false : { opacity: 0, height: 0, marginBottom: 0 }}
          animate={{ opacity: 1, height: 'auto', marginBottom: 14 }}
          exit={still ? { opacity: 0 } : { opacity: 0, height: 0, marginBottom: 0 }}
          transition={when(still, MOVE)}
          // overflow-hidden so the text is clipped by the collapsing box rather than
          // spilling out of it for the 260ms it takes to close. mb-[14px] is gone from the
          // class list because the margin is animated above — leaving both would apply the
          // static one and animate nothing.
          className={`flex items-center gap-2.5 overflow-hidden rounded-[var(--radius)]
            border px-[14px] py-[9px] text-[12.5px] ${
            banner.kind === 'refreshing'
              ? 'border-[color-mix(in_oklab,var(--gl-amber)_35%,transparent)] bg-[color-mix(in_oklab,var(--gl-amber)_12%,transparent)] text-[#f7d08a]'
              : 'border-[color-mix(in_oklab,var(--gl-red)_35%,transparent)] bg-[color-mix(in_oklab,var(--gl-red)_12%,transparent)] text-[#ffb4b4]'}`}
        >
          <span>⚠️</span>
          <span id="stale-banner-txt">{banner.text}</span>
          {isFullAccess && onRefresh && (
            <button
              onClick={onRefresh}
              className={`ml-auto whitespace-nowrap rounded-md border-0 px-3 py-1 text-[12px]
                font-semibold text-white hover:brightness-110 ${
                banner.kind === 'refreshing' ? 'bg-[var(--gl-amber)]' : 'bg-[var(--gl-red)]'}`}
            >
              Refresh now
            </button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
