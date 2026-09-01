'use client';

// The people this view has nothing to draw for, kept visible but out of the way.
//
// Today used to render a full card per member whatever was in it — 14 cards, 11 empty,
// on the live index. Hiding the empty ones outright would be worse than the noise: a
// person missing from a screen is indistinguishable from a person with nothing on, and
// on a dashboard partners use to decide who is free that is the wrong direction to be
// wrong in. So they stay on screen, named, in a rail beside the grid — and grouped by
// WHY there is nothing, which is the part a single list would destroy. See splitMembers
// in lib/tasks.ts for the three states and why they must not be merged.

import { motion, useReducedMotion } from 'motion/react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CHROME, when } from '@/lib/motion';
import { teamColor } from '@/lib/roles';
import type { MemberSplit } from '@/lib/tasks';
import type { Member } from '@/lib/types';

/** How many people this rail is accounting for. */
export function railCount(split: MemberSplit): number {
  return split.idle.length + split.onLeave.length + split.unassessable.length;
}

export default function TeamRail({ split, canSeeLeave }: {
  split: MemberSplit;
  /** Whether the viewer could read the leave list. Decides how the idle group is
   *  LABELLED: a manager gets a 403 from /api/timelogs/leave, so for them "no tasks
   *  here" may quietly include someone on approved leave and the label must not
   *  claim otherwise. */
  canSeeLeave: boolean;
}) {
  const still = useReducedMotion();
  const total = railCount(split);
  if (!total) return null;

  const groups: { key: string; label: string; hint: string; people: Member[]; why?: Map<string, string> }[] = [];
  if (split.idle.length) {
    groups.push({
      key: 'idle',
      // "in this view", not "nothing assigned": the set is scoped to what this tab
      // shows, and for a viewer who cannot read the leave list it may include someone
      // who is excused. Both readings of the shorter label would be a claim about a
      // colleague that the data does not support.
      label: canSeeLeave ? 'No tasks' : 'No tasks in this view',
      hint: canSeeLeave
        ? 'No task in this view, and not on the approved-leave list.'
        : 'No task in this view. Approved leave is partner-only, so it is not excluded here.',
      people: split.idle,
    });
  }
  if (split.onLeave.length) {
    groups.push({
      key: 'leave',
      label: 'On approved leave',
      hint: 'On the approved-leave list for today — an empty plate is expected.',
      people: split.onLeave,
    });
  }
  if (split.unassessable.length) {
    groups.push({
      key: 'blind',
      label: "Can't be assessed",
      hint: 'This dashboard cannot see their work at all — the reason is per person.',
      people: split.unassessable.map((u) => u.member),
      why: new Map(split.unassessable.map((u) => [u.member.name, u.why])),
    });
  }

  return (
    <motion.aside
      initial={still ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={when(still, CHROME)}
      // ONE rail for the whole view, sticky so it stays beside the cards while the grid
      // scrolls. It was previously one rail per team group, which put a stub of two
      // names under every heading and read as clutter rather than as a list.
      // ── THE SLAB. Spec §6 singles this component out, so read that before changing
      // anything here.
      //
      // NOT --gl-pill-bg. At 224x300 a full-strength accent panel does not read as an
      // accented surface, it reads as a rendering fault — the accent is designed for
      // 44px pills. The recipe below is the spec's: 16% of the accent mixed into the
      // card ground, a 40% accent edge, and REAL INK for every label.
      //
      // The card base is a literal per theme rather than --gl-card, because --gl-card is
      // itself translucent: mixing an accent into a colour that is 55% alpha gives a mix
      // that is also 55% alpha, and the tint disappears into whatever is behind it.
      // Under reduce-transparency --gl-card IS opaque, so there it is the right base.
      className="gl-rail w-[224px] min-w-[224px] shrink-0 self-start sticky top-0
        rounded-3xl border p-5 shadow-[var(--gl-shadow)] gl-blur"
    >
      <div className="mb-2.5 flex items-baseline gap-1.5">
        {/* 12px, not 11. Spec §7's type floor is absolute and uppercase labels are where
            it is most often broken; the tracking is what keeps this readable at 12. */}
        <span className="text-[12px] font-bold uppercase tracking-[0.08em] text-[var(--gl-ink)]">
          Nothing on today
        </span>
        <span className="text-[12px] text-[var(--gl-sub)]">{total}</span>
      </div>
      <div className="flex flex-col gap-3">
        {groups.map((g) => (
          <div key={g.key} className="flex flex-col gap-1.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <div className="flex cursor-default items-center gap-1.5 text-[12px]
                  font-semibold uppercase tracking-[0.06em] text-[var(--gl-sub)]">
                  {g.label}
                  <span className="text-[var(--gl-sub)]">{g.people.length}</span>
                </div>
              </TooltipTrigger>
              <TooltipContent side="left" className="max-w-[240px]">{g.hint}</TooltipContent>
            </Tooltip>
            <div className="flex flex-col gap-1">
              {g.people.map((m) => (
                <Chip key={m.name} member={m} why={g.why?.get(m.name)} team />
              ))}
            </div>
          </div>
        ))}
      </div>
    </motion.aside>
  );
}

/** One person. Named, always — the point of the rail is that nobody vanishes. */
function Chip({ member, why, team }: { member: Member; why?: string; team?: boolean }) {
  const chip = (
    <span className="flex items-center gap-1.5 rounded-xl bg-[var(--gl-soft)]
      px-2 py-1.5 text-[12px] text-[var(--gl-ink)]">
      <span
        className="size-1.5 shrink-0 rounded-full"
        style={{ background: teamColor(member.team) }}
      />
      <span className="min-w-0 flex-1 truncate">{member.name}</span>
      {/* One rail now covers every team, so the name alone is ambiguous — two people
          called Manish and two called Vidhi sit on this roster. */}
      {team && member.team && (
        <span className="shrink-0 truncate text-[12px] text-[var(--gl-sub)]">
          {member.team.replace(/^CFO 3 · /, '')}
        </span>
      )}
    </span>
  );
  return why ? (
    <Tooltip>
      <TooltipTrigger asChild>{chip}</TooltipTrigger>
      <TooltipContent side="left" className="max-w-[240px]">{why}</TooltipContent>
    </Tooltip>
  ) : chip;
}
