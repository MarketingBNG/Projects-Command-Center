'use client';

// Port of checkEOD / dismissEOD (index.html:4555-4573). Polls once a minute, as the
// original did. Renders nothing on the first pass: the hour comes from the viewer's
// clock, so deciding visibility during render would differ between passes.

import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useStore } from '@/lib/store';
import { MOVE, when } from '@/lib/motion';
import { loadSettings } from '@/lib/client-cache';

const EOD_HOUR = 6 + 12;  // DEFAULT_CONFIG.eod_time_hour was 20; the 6 PM copy fires from 18:00

export default function EodBanner() {
  const { state, dispatch } = useStore();
  const [msg, setMsg] = useState<string | null>(null);
  const still = useReducedMotion();

  useEffect(() => {
    const check = () => {
      if (loadSettings().eod === false) { setMsg(null); return; }
      const hr = new Date().getHours();
      if (hr < 18) { setMsg(null); return; }
      setMsg(hr >= EOD_HOUR + 2
        ? '⚠️ 8 PM — Incomplete tasks have been auto-flagged for partner review.'
        : '🕕 6 PM EOD — Please update all your task statuses before close of business.');
    };
    check();
    const id = setInterval(check, 60000);
    return () => clearInterval(id);
  }, []);

  const show = Boolean(msg) && !state.eodDismissed;

  // #eod-banner is now the OUTER wrapper and is always rendered, empty or not — two
  // constraints meet on that. tools/visual/shoot.mjs hides the banner by id before
  // capturing, so the id has to exist even with nothing to say; and an exit animation
  // needs a host that outlives the thing leaving, which an `if (...) return` cannot be.
  // The banner's own styling therefore moved inward, onto the child that animates.
  //
  // It collapses rather than fades, because it is a strip at the very top of the app
  // shell: dismissing it moves every view up 38px, and doing that instantly after a
  // click on ✕ reads as the whole page jumping.
  return (
    <div id="eod-banner" className="flex-shrink-0">
      <AnimatePresence initial={false}>
        {show && (
          <motion.div
            initial={still ? false : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={still ? { opacity: 0 } : { opacity: 0, height: 0 }}
            transition={when(still, MOVE)}
            className="flex items-center gap-3 overflow-hidden border-b border-[color-mix(in_oklab,var(--gl-red)_20%,transparent)]
              bg-[linear-gradient(135deg,color-mix(in_oklab,var(--gl-red)_12%,transparent),color-mix(in_oklab,var(--gl-amber)_8%,transparent))]
              px-5 py-[9px] text-[13px]"
          >
            <span id="eod-msg">{msg}</span>
            {/* A button with a real name. As a bare <span onClick> the only way to dismiss this
                banner was a mouse, and a screen reader announced the glyph rather than what it
                does. */}
            <button
              type="button"
              aria-label="Dismiss this reminder"
              className="ml-auto cursor-pointer border-none bg-transparent font-bold text-[var(--gl-ink)]"
              onClick={() => dispatch({ type: 'dismissEod' })}
            >✕</button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
