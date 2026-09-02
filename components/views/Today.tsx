'use client';

// Port of renderToday and its three role variants (index.html:3025-3414).

import { useStore } from '@/lib/store';
import { NoTasks } from '@/components/ui/layout';
import {
  BigStat, BigStatRow, HeadSub, MiniPill, PageHead, SectionLabel,
} from '@/components/ui/glass';
import { useNowMinute } from '@/lib/use-now';
import MemberTaskBox, { MemberCondensed } from '../MemberTaskBox';
import CapacityStrip from '../CapacityStrip';
import SortBar from '../SortBar';
import { useReorder } from '../useReorder';
import { applySort } from '@/lib/sort';
import TaskTable from '../TaskTable';
import TimelogAlert from '../TimelogAlert';
import TeamRail, { railCount } from '../TeamRail';
import { splitMembers } from '@/lib/tasks';
import { useLeaveEmails } from '../useLeaveEmails';
import {
  ALL_MEMBERS, canSeeMatch, getOwnTasks, isFullAccess, isManager,
  ROLES_CONFIG, taskIsOwnedBy, teamColor,
} from '@/lib/roles';
import { isOverdue, isToday } from '@/lib/format';
import type { CurrentUser, Member, Task } from '@/lib/types';

/** The "today" set the old views used: due today, OR started but unfinished. */
const isTodayish = (t: Task) => isToday(t.dueDate) || (t.progress > 0 && t.progress < 100);
const isTodayishPartner = (t: Task) =>
  isToday(t.dueDate) || (t.progress > 0 && t.progress < 100 && !isOverdue(t.dueDate, t.progress));

const isDone = (t: Task) => t.progress >= 100 || t.status === 'done';

/**
 * The greeting and the date, shared by all three role variants.
 *
 * `now` comes from the shared minute clock rather than Date.now() in a component body: a
 * render that reads a clock is not idempotent, which is what react-hooks/purity flags.
 * See lib/use-now.ts.
 */
function useGreeting(): { greetTxt: string; todayStr: string } {
  const now = useNowMinute();
  const hr = new Date(now).getHours();
  return {
    greetTxt: hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening',
    todayStr: new Date(now).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }),
  };
}

export default function Today({
  user, tracked, onOpen, onManageLeave, onQuickAdd,
}: {
  user: CurrentUser; tracked: Task[]; onOpen: (id: string) => void; onManageLeave: () => void;
  onQuickAdd?: (member: Member) => void;
}) {
  if (isFullAccess(user.role)) return <TodayPartner user={user} tracked={tracked} onOpen={onOpen} onManageLeave={onManageLeave} onQuickAdd={onQuickAdd} />;
  if (isManager(user.role)) return <TodayManager user={user} tracked={tracked} onOpen={onOpen} onManageLeave={onManageLeave} onQuickAdd={onQuickAdd} />;
  return <TodayMember user={user} tracked={tracked} onOpen={onOpen} onManageLeave={onManageLeave} />;
}

const HEADERS = ['Task', 'Assignee', 'Status', '%', 'Priority'];

function TodayPartner({ user, tracked, onOpen, onManageLeave, onQuickAdd }: {
  user: CurrentUser; tracked: Task[]; onOpen: (id: string) => void; onManageLeave: () => void;
  onQuickAdd?: (member: Member) => void;
}) {
  const { state, dispatch } = useStore();
  const onReorder = useReorder(user);
  const { leaveEmails, canSeeLeave } = useLeaveEmails(user);
  const todayTasks = tracked.filter(isTodayishPartner);
  const done = todayTasks.filter(isDone).length;
  const ov = todayTasks.filter((t) => isOverdue(t.dueDate, t.progress)).length;
  // Counted separately because it is usually the small half and the headline hid it.
  // "today" here means the view's rule — due today OR started and unfinished — and on
  // this portal the second clause dominates: measured 25 Aug 2026, 73 tasks were on this
  // list and NONE of them were due today. A line reading "73 tasks today" over a team
  // with nothing actually due is a different claim from the one the data supports, and
  // it is the claim someone acts on.
  const dueToday = todayTasks.filter((t) => isToday(t.dueDate)).length;

  const { greetTxt, todayStr } = useGreeting();

  // v27: derived from ROLES_CONFIG instead of hard-coded. The old list named
  // "Khemchand Team" and "Shweta Ramani" literally, so every reorganisation meant
  // editing the renderer as well as the roster — and a team added to ROLES_CONFIG but
  // forgotten here silently vanished from the view. Now: team leader first, then their
  // members, in roster order.
  const teamOrder: string[] = [];
  for (const m of [...ROLES_CONFIG.managers, ...ROLES_CONFIG.members]) {
    if (m.team && !teamOrder.includes(m.team)) teamOrder.push(m.team);
  }
  const groups: { name: string; color: string; members: Member[] }[] = [
    {
      name: 'Partners & Leadership',
      color: 'var(--gl-green)',
      // `!m.team` fixes a DOUBLE entry that has been on screen since 21 Aug. Karan sits
      // on the Automation team and holds the partner role, so he matched this group AND
      // the Automation group below — the same person rendered twice, with two task counts
      // that both looked authoritative. Akshay and Nidhi carry `team: null`, so they are
      // unaffected either way.
      //
      // Anyone with both full access and a team belongs under their team; this group is
      // leadership, and leadership here is the people who are not on one.
      members: ALL_MEMBERS.filter((m) => isFullAccess(m.role) && !m.team),
    },
    ...teamOrder.map((team) => ({
      name: team,
      color: teamColor(team),
      members: [
        ...ALL_MEMBERS.filter((m) => m.team === team && m.role === 'manager'),
        ...ALL_MEMBERS.filter((m) => m.team === team && m.role !== 'manager'),
      ],
    })),
  ];

  return (
    <div>
      {/* THE PROTOTYPE'S HEADER. A greeting as the h1, its subline under it, and the three
          headline figures on the band below. The old view opened with a gradient banner
          and then a five-card stats strip: two bands of chrome before any work appears,
          which on a laptop was most of the first screen. This is one band.

          data-volatile on both: the wording turns at 12:00 and 17:00 (see greetTxt) and
          the date turns at midnight, so tools/visual/shoot.mjs masks them. Without that,
          every run either side of those boundaries reports this view as moved and the
          real regressions stop being looked at. */}
      <PageHead title={<span data-volatile>{greetTxt}, {user.name.split(' ')[0]}</span>} />
      <HeadSub><span data-volatile>{todayStr}</span></HeadSub>

      <BigStatRow>
        <BigStat value={todayTasks.length} label="On today's list" />
        <BigStat value={ov} label="Overdue" />
        <BigStat value={todayTasks.filter((t) => t.status === 'inprogress').length} label="In progress" />
      </BigStatRow>

      {/* THREE PILLS, THREE TREATMENTS - spec section 6. Solid, tinted, outline; never
          three colours, which would read as three separate warnings.

          "N due today" is first and solid because it is the number people came for, and
          it is deliberately NOT the list length: measured 25 Aug 2026, 73 tasks were on
          this list and none of them were due today. The view's rule is "due today OR
          started and unfinished", and on this portal the second clause dominates. A
          single headline reading "73 today" is a claim the data does not support. */}
      <div className="mb-6 mt-4 flex flex-wrap items-center gap-2.5">
        <MiniPill tone="solid">{dueToday} due today</MiniPill>
        <MiniPill tone="tinted">{todayTasks.length - dueToday} in progress</MiniPill>
        <MiniPill tone="quiet">{done} done · {ov} overdue</MiniPill>
        <div className="flex-1" />
        <SortBar />
      </div>

      <TimelogAlert user={user} onManageLeave={onManageLeave} />

      {/* v28: how long today actually takes, per person. Invisible until real estimates
          exist in Zoho - see lib/capacity.ts. Not in the prototype; kept because it
          answers a question none of the figures above do. */}
      <CapacityStrip tasks={todayTasks} matchDay={() => true} />

      {/* ONE rail for the whole view, on the right, with the team groups flowing down the
          left. Split ONCE over every visible member so the rail can be built at this
          level; each group then reads its own active members out of it. */}
      {(() => {
      const everyone = groups.flatMap((g) => g.members);
      const split = splitMembers(
        everyone,
        (m) => applySort(todayTasks.filter((t) => taskIsOwnedBy(t, m.name)), state.sort, state.priorityOrder),
        { leaveEmails },
      );
      const activeByName = new Map(split.active.map((s) => [s.member.name, s]));
      return (
      <div className="flex flex-col items-stretch gap-5 lg:flex-row lg:items-start">
      <div className="min-w-0 flex-1">
      {groups.map((group) => {
        // A team whose every member is in the rail contributes nothing but a heading and
        // a "0 tasks / 0 done" pill. The people are accounted for on the right, so the
        // band is dropped entirely.
        if (!group.members.some((m) => activeByName.has(m.name))) return null;
        const groupTasks = todayTasks.filter((t) =>
          group.members.some((m) => taskIsOwnedBy(t, m.name)));
        const groupDone = groupTasks.filter(isDone).length;
        const collapsed = state.collapsedTeams.has(group.name);
        return (
          <div key={group.name} className="mb-[22px]">
            {/* A bare heading row, not a card. The prototype drops the boxed team band the
                old view had: the cards below already carry the surface, and a card
                containing cards reads as a level of nesting that is not really there. */}
            <button
              type="button"
              aria-expanded={!collapsed}
              onClick={() => dispatch({ type: 'toggleTeam', team: group.name })}
              className="mb-3 flex min-h-11 w-full cursor-pointer select-none appearance-none
                items-center gap-2.5 border-0 bg-transparent p-0 text-left"
            >
              {/* The team colour comes from data, so it stays an inline style. */}
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: group.color }} />
              <span className="text-[15px] font-semibold text-[var(--gl-ink)]">{group.name}</span>
              <span className="rounded-full bg-[var(--gl-soft)] px-2.5 py-0.5 text-[12px] text-[var(--gl-sub)]">
                {groupTasks.length} tasks · {groupDone} done
              </span>
              <span className="text-[12px] text-[var(--gl-sub)]">{collapsed ? '▸' : '▾'}</span>
            </button>
            {!collapsed && (() => {
              const active = group.members
                .map((m) => activeByName.get(m.name))
                .filter((x): x is NonNullable<typeof x> => !!x);
              if (!active.length) return null;   // the rail already accounts for them
              return (
                // 310px minimum, from the prototype. Below that the card header's avatar,
                // name, role and done-pill stop fitting on one line and the pill wraps
                // under the name, which is where the layout starts looking accidental.
                <div className="grid grid-cols-[repeat(auto-fill,minmax(310px,1fr))] gap-3.5">
                  {active.map((slot) => (
                    <MemberTaskBox
                      key={slot.member.name}
                      member={slot.member}
                      tasks={slot.tasks}
                      onOpen={onOpen}
                      onReorder={onReorder}
                      onQuickAdd={onQuickAdd}
                    />
                  ))}
                </div>
              );
            })()}
          </div>
        );
      })}
      </div>
      <TeamRail split={split} canSeeLeave={canSeeLeave} onQuickAdd={onQuickAdd} />
      </div>
      );
      })()}
    </div>
  );
}

function TodayManager({ user, tracked, onOpen, onManageLeave, onQuickAdd }: {
  user: CurrentUser; tracked: Task[]; onOpen: (id: string) => void; onManageLeave: () => void;
  onQuickAdd?: (member: Member) => void;
}) {
  const { state } = useStore();
  const { greetTxt, todayStr } = useGreeting();
  const onReorder = useReorder(user);
  const { leaveEmails, canSeeLeave } = useLeaveEmails(user);
  const ownTasks = getOwnTasks(tracked, user).filter(isTodayish);
  // Named once and reused: the capacity strip, the big stat and the section count were
  // three separate re-filters of the same set.
  const teamToday = tracked.filter(isTodayish);

  // v27.4: can_see is ADDITIVE, not a replacement. It previously replaced the team
  // scope here, while getTrackedTasks() treated it as additive — so a leader could
  // have tasks counted for someone whose card was not rendered. Both now mean the
  // same thing: own team PLUS anyone in can_see.
  const canSee = user.can_see || [];
  const teamMembers = ALL_MEMBERS.filter((m) =>
    m.name !== user.name && (m.team === user.team || canSeeMatch(m.name, canSee)));

  return (
    <div>
      <PageHead title={<span data-volatile>{greetTxt}, {user.name.split(' ')[0]}</span>} />
      <HeadSub><span data-volatile>{todayStr}</span></HeadSub>

      <BigStatRow>
        <BigStat value={ownTasks.length} label="On your list" />
        <BigStat value={ownTasks.filter((t) => isOverdue(t.dueDate, t.progress)).length} label="Your overdue" />
        <BigStat value={teamToday.length} label="On the team's list" />
      </BigStatRow>

      <TimelogAlert user={user} onManageLeave={onManageLeave} />

      <SectionLabel label="My tasks" count={ownTasks.length} />
      <TaskTable tasks={ownTasks} headers={HEADERS} onOpen={onOpen} emptyText="No tasks for you today" />

      <CapacityStrip tasks={teamToday} matchDay={() => true} />

      <div className="mt-7" />
      <SectionLabel label={`My team — ${user.team}`} count={teamToday.length} />
      {!teamMembers.length ? <NoTasks>No team members found</NoTasks> : (() => {
        const split = splitMembers(
          teamMembers,
          (m) => applySort(tracked.filter((t) => taskIsOwnedBy(t, m.name) && isTodayish(t)), state.sort, state.priorityOrder),
          { leaveEmails },
        );
        return (
          <div className="mt-2 flex flex-col gap-2.5 lg:flex-row lg:items-start">
            <div className="min-w-0 flex-1">
              {split.active.length ? (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-2">
                  {split.active.map((slot) => (
                    <MemberTaskBox
                      key={slot.member.name}
                      member={slot.member}
                      tasks={slot.tasks}
                      onOpen={onOpen}
                      onReorder={onReorder}
                      onQuickAdd={onQuickAdd}
                    />
                  ))}
                </div>
              ) : !railCount(split) ? (
                <NoTasks>Nobody on your team has anything in this view</NoTasks>
              ) : null}
            </div>
            <TeamRail split={split} canSeeLeave={canSeeLeave} onQuickAdd={onQuickAdd} />
          </div>
        );
      })()}
    </div>
  );
}

function TodayMember({ user, tracked, onOpen, onManageLeave }: {
  user: CurrentUser; tracked: Task[]; onOpen: (id: string) => void; onManageLeave: () => void;
}) {
  const { state } = useStore();
  const { greetTxt } = useGreeting();
  const { leaveEmails, canSeeLeave } = useLeaveEmails(user);
  const ownTasks = getOwnTasks(tracked, user).filter(isTodayish);
  const canSee = user.can_see || [];

  // Members with can_see get full task detail boxes for those people (like the
  // manager view) rather than the condensed read-only row.
  if (canSee.length > 0) {
    const canSeeMembers = ALL_MEMBERS.filter((m) => canSeeMatch(m.name, canSee));
    return (
      <div>
        <PageHead
          title={<span data-volatile>{greetTxt}, {user.name.split(' ')[0]}</span>}
          count={`${ownTasks.length} on your list`}
        />
        <div className="mb-5" />
        <TimelogAlert user={user} onManageLeave={onManageLeave} />
        <SectionLabel label="My tasks today" count={ownTasks.length} />
        <TaskTable tasks={ownTasks} headers={HEADERS} onOpen={onOpen} emptyText="No tasks due today — great work! 🎉" />
        <div className="mt-7" />
        <SectionLabel label="My team — overview" />
        {!canSeeMembers.length ? <NoTasks>No team members found</NoTasks> : (() => {
          const split = splitMembers(
            canSeeMembers,
            (m) => applySort(tracked.filter((t) => taskIsOwnedBy(t, m.name) && isTodayish(t)), state.sort, state.priorityOrder),
            { leaveEmails },
          );
          return (
            <div className="mt-2 flex flex-col gap-2.5 lg:flex-row lg:items-start">
              <div className="min-w-0 flex-1">
                {split.active.length ? (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-2">
                    {split.active.map((slot) => (
                      <MemberTaskBox key={slot.member.name} member={slot.member} tasks={slot.tasks} onOpen={onOpen} />
                    ))}
                  </div>
                ) : !railCount(split) ? (
                  <NoTasks>Nobody you can see has anything in this view</NoTasks>
                ) : null}
              </div>
              <TeamRail split={split} canSeeLeave={canSeeLeave} />
            </div>
          );
        })()}
      </div>
    );
  }

  // Standard member view: own tasks + condensed read-only teammate row.
  const teammates = ALL_MEMBERS.filter((m) => m.team === user.team && m.name !== user.name);
  return (
    <div>
      <PageHead
        title={<span data-volatile>{greetTxt}, {user.name.split(' ')[0]}</span>}
        count={`${ownTasks.length} on your list`}
      />
      <div className="mb-5" />
      <TimelogAlert user={user} onManageLeave={onManageLeave} />
      <SectionLabel label="My tasks today" count={ownTasks.length} />
      <TaskTable tasks={ownTasks} headers={HEADERS} onOpen={onOpen} emptyText="No tasks due today — great work! 🎉" />

      {teammates.length > 0 && (
        <>
          <div className="mt-7" />
          {/* "(read-only)" stays in the label. This strip counts work the viewer cannot
              act on, and saying so is the difference between a summary and an
              expectation. */}
          <SectionLabel label={`${user.team} — overview (read-only)`} count={teammates.length} />
          <div className="mb-4 grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
            {teammates.map((tm) => (
              <MemberCondensed
                key={tm.name}
                member={tm}
                // Deliberately the FULL task set, not `tracked`: a member's own scope
                // excludes teammates, but this read-only strip is allowed to count them.
                tasks={applySort(state.tasks.filter((t) => taskIsOwnedBy(t, tm.name) && isTodayish(t)), state.sort, state.priorityOrder)}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
