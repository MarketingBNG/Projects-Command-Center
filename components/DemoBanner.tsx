'use client';

// The sample-data banner. This is the ONE deliberate difference from the live build, and the
// handover brief specifies it: "On the live build the fallback is silent — sample data can look
// like real data. On the Vercel app, put a persistent banner on screen whenever sample data is
// showing. A dashboard that quietly shows fiction is worse than one that shows nothing."
//
// So it is persistent and it is not dismissible. A banner you can close is a banner that gets
// closed, and then someone is reading invented overdue counts as if they were the firm's.
//
// It sits above the views for the same reason StaleBanner does: the claim it corrects applies
// wherever you are, not only on the tab that happens to show numbers.

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { MOVE, when } from '@/lib/motion';

// The fade-and-open is not decoration. `show` flips the first time a sweep falls back
// to the fixture, which can be several seconds into a session someone is already
// reading — a banner that simply appears reads as the page having reloaded, and this is
// the one banner nobody is allowed to mistake for a glitch and scroll past. It opens,
// so the eye follows it. It has no exit: sample data stops being shown by a reload, not
// by this flag going false.
export default function DemoBanner({ show }: { show: boolean }) {
  const still = useReducedMotion();

  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          initial={still ? false : { opacity: 0, height: 0, marginBottom: 0 }}
          animate={{ opacity: 1, height: 'auto', marginBottom: 12 }}
          transition={when(still, MOVE)}
          // overflow-hidden clips the copy while the box opens; mb-3 is animated above
          // rather than set in the class list, so it grows with the banner.
          className="flex items-start gap-2.5 overflow-hidden rounded-[var(--radius2)] border
            border-[color-mix(in_oklab,var(--gl-amber)_40%,transparent)] bg-[color-mix(in_oklab,var(--gl-amber)_8%,transparent)] px-3.5 py-2.5"
          role="status"
        >
          <span aria-hidden className="text-base leading-none">🧪</span>
          <div className="text-[13px] leading-snug text-[var(--gl-ink)]">
            <b>Sample data — not real work.</b>{' '}
            Every client name, status and due date on this screen is invented, and nothing here
            belongs to anyone. Real tasks appear once Zoho sync is connected and the first sweep
            completes.
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
