'use client';

// Per-person committed-hours strip. Port of capacityStripHtml (v28.0).
//
// Renders NOTHING when every estimate is zero. That is the feature working as intended,
// not a bug: until the team enters real estimates in Zoho there is nothing honest to
// show, and a strip of zeros would imply everyone has an empty day.

import { motion, useReducedMotion } from 'motion/react';
import { capacityRows, fmtHoursShort, DAILY_CAPACITY_HOURS } from '@/lib/capacity';
import { MOVE, when } from '@/lib/motion';
import type { Task } from '@/lib/types';

export default function CapacityStrip({
  tasks, matchDay,
}: {
  tasks: Task[];
  matchDay: (due: string) => boolean;
}) {
  const still = useReducedMotion();
  const rows = capacityRows(tasks, matchDay);
  if (!rows.length) return null;

  const total = rows.reduce((s, r) => s + r.hours, 0);

  return (
    // Was .cap-strip / .cap-hdr / .cap-chips / .cap-chip / .cap-name / .cap-bar /
    // .cap-fill / .cap-h. The two `.cap-chip.over X` descendant rules become the
    // `over ?` ternaries below — a compound selector has no utility equivalent, so the
    // condition has to move into the markup.
    <div className="mb-[10px] mt-1 rounded-[var(--radius2)] border border-[var(--gl-line)]
      bg-[var(--gl-card)] gl-blur px-[14px] py-3">
      <div className="mb-[10px] text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--gl-sub)]">
        ⏱️ Committed hours (est.) · {fmtHoursShort(total)} across {rows.length} {rows.length === 1 ? 'person' : 'people'}
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2">
        {rows.map((r) => {
          const over = r.hours > DAILY_CAPACITY_HOURS;
          const pct = Math.min(100, Math.round((r.hours / DAILY_CAPACITY_HOURS) * 100));
          return (
            <div
              key={r.zpuid}
              className="flex items-center gap-2 text-xs"
              title={`${r.name}: ${fmtHoursShort(r.hours)} committed vs ${DAILY_CAPACITY_HOURS}h capacity`}
            >
              <span className="basis-16 grow-0 shrink-0 overflow-hidden text-ellipsis whitespace-nowrap font-semibold text-[var(--gl-ink)]">
                {(r.name || '—').split(' ')[0]}
              </span>
              <span className="h-1.5 flex-1 overflow-hidden rounded-[3px] bg-[var(--gl-line)]">
                {/* The one animation in this file, and it is the bar filling from
                    empty to its share of the day. It reads as a measurement being
                    taken, which is what it is — and it makes the over-capacity ones
                    (red, pinned at 100%) the last thing to finish moving, so the eye
                    lands on them.

                    `width` as a percentage string is animatable by motion because both
                    ends are percentages; going from `0` to `'62%'` would not be, which
                    is why the initial is spelled '0%'. */}
                <motion.span
                  className={`block h-full ${over ? 'bg-[var(--gl-red)]' : 'bg-[var(--gl-green)]'}`}
                  initial={still ? false : { width: '0%' }}
                  animate={{ width: `${pct}%` }}
                  transition={when(still, MOVE)}
                />
              </span>
              <span className={`shrink-0 grow-0 basis-auto tabular-nums ${
                over ? 'font-bold text-[var(--gl-red)]' : 'text-[var(--gl-sub)]'}`}>
                {fmtHoursShort(r.hours)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
