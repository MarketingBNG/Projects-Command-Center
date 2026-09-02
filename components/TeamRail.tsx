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

export default function TeamRail({ split, canSeeLeave, onQuickAdd }: {
  split: MemberSplit;
  /** Whether the viewer could read the leave list. Decides how the idle group is
   *  LABELLED: a manager gets a 403 from /api/timelogs/leave, so for them "no tasks
   *  here" may quietly include someone on approved leave and the label must not
   *  claim otherwise. */
  canSeeLeave: boolean;
  /** Opens the Add-Task form for this person. Threaded from AppShell behind the same
   *  canWrite gate that puts "+ Add task" on a member card, so the rail and the cards
   *  agree about who may write — and absent for everyone else, which is what keeps this
   *  from being an affordance whose only outcome is a 403. */
  onQuickAdd?: (member: Member) => void;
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
                <Chip key={m.name} member={m} why={g.why?.get(m.name)} team onQuickAdd={onQuickAdd} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </motion.aside>
  );
}

/**
 * One person. Named, always — the point of the rail is that nobody vanishes.
 *
 * Clickable for anyone who may write, because this rail is a list of people with an
 * empty plate and the next thing a partner wants after reading it is to put something on
 * one. It opens the SAME form as "+ Add task" on a member card, and for the same reason
 * that button gives: it does not pre-assign the task. Zoho's owner field REPLACES every
 * owner and 76% of these tasks are co-owned (see the kill switch in
 * app/api/zoho/[...path]/route.ts), so a name that filled itself in would be a
 * reassignment dressed up as a shortcut. A faster route to the form is the honest offer.
 *
 * A <button> and not a click handler on the span: it is keyboard-reachable, it announces
 * itself, and it gets a focus ring. For a viewer who cannot write it stays a plain span
 * with no hover, no pointer and no tab stop, so the affordance and the permission say
 * the same thing.
 */
function Chip({ member, why, team, onQuickAdd }: {
  member: Member;
  why?: string;
  team?: boolean;
  onQuickAdd?: (member: Member) => void;
}) {
  const inner = (
    <>
      <span
        className="size-1.5 shrink-0 rounded-full"
        style={{ background: teamColor(member.team) }}
      />
      <span className="min-w-0 flex-1 truncate text-left">{member.name}</span>
      {/* One rail now covers every team, so the name alone is ambiguous — two people
          called Manish and two called Vidhi sit on this roster. */}
      {team && member.team && (
        <span className="shrink-0 truncate text-[12px] text-[var(--gl-sub)]">
          {member.team.replace(/^CFO 3 · /, '')}
        </span>
      )}
    </>
  );

  const base = `flex w-full items-center gap-1.5 rounded-xl bg-[var(--gl-soft)]
    px-2 py-1.5 text-[12px] text-[var(--gl-ink)]`;

  const chip = onQuickAdd ? (
    <button
      type="button"
      onClick={() => onQuickAdd(member)}
      // border-0 is not redundant: Preflight is deliberately not imported (see
      // globals.css), so a bare <button> keeps the user-agent `border: 2px outset` and
      // every chip in the rail would grow by 4px.
      className={`${base} cursor-pointer appearance-none border-0 text-left
        transition-colors hover:bg-[var(--gl-line)] focus-visible:outline-none
        focus-visible:ring-2 focus-visible:ring-[var(--gl-acc)]`}
    >
      {inner}
    </button>
  ) : (
    <span className={base}>{inner}</span>
  );

  // The "why" tooltip and the button coexist: Radix puts its trigger props on the child
  // with asChild, so the button keeps its own onClick and gains the hover description.
  // Where both are present the tooltip explains why the plate is empty and the click
  // does something about it, which is the pair a partner actually wants.
  const described = why ? (
    <Tooltip>
      <TooltipTrigger asChild>{chip}</TooltipTrigger>
      <TooltipContent side="left" className="max-w-[240px]">{why}</TooltipContent>
    </Tooltip>
  ) : onQuickAdd ? (
    // No `why` to show, but a click that opens a form should still say so before it is
    // clicked — a bare name that turns out to be a button is a surprise.
    <Tooltip>
      <TooltipTrigger asChild>{chip}</TooltipTrigger>
      <TooltipContent side="left">Add a task for {member.name}</TooltipContent>
    </Tooltip>
  ) : chip;

  return described;
}
