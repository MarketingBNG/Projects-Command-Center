'use client';

// Port of renderToday and its three role variants (index.html:3025-3414).

import { useStore } from '@/lib/store';
import { StatsRow, StatCard, NoTasks } from '@/components/ui/layout';
import { TeamGrid } from '@/components/ui/member-card';
import MemberTaskBox, { MemberCondensed } from '../MemberTaskBox';
import CapacityStrip from '../CapacityStrip';
import SortBar from '../SortBar';
import { useReorder } from '../useReorder';
import { applySort } from '@/lib/sort';
import TaskTable from '../TaskTable';
import TimelogAlert from '../TimelogAlert';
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
  const todayTasks = tracked.filter(isTodayishPartner);
  const done = todayTasks.filter(isDone).length;
  const ov = todayTasks.filter((t) => isOverdue(t.dueDate, t.progress)).length;

  const hr = new Date().getHours();
  const greetIcon = hr < 12 ? '☀️' : hr < 17 ? '🌤️' : hr < 20 ? '🌆' : '🌙';
  const greetTxt = hr < 12 ? 'Good morning' : 'Good afternoon';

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
      color: 'var(--green)',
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
      <div className="mb-[18px] flex items-center gap-3 rounded-[var(--radius2)]
        border border-[var(--border)] bg-[linear-gradient(135deg,var(--bg2),var(--bg3))]
        px-[18px] py-[14px]">
        {/* data-volatile: the icon changes four times a day (see greetIcon above), so
            tools/visual/shoot.mjs masks it. Without that, every screenshot run either
            side of 12:00 / 17:00 / 20:00 reports this view as "moved" and the real
            regressions are the ones you stop looking at. */}
        <div className="text-[28px]" data-volatile>{greetIcon}</div>
        <div>
          <div className="text-[17px] font-bold text-[var(--text)]">{greetTxt}, {user.name.split(' ')[0]}!</div>
          <div className="mt-0.5 text-[12px] text-[var(--text2)]">{todayTasks.length} tasks today · {done} done · {ov} overdue</div>
        </div>
      </div>

      <TimelogAlert user={user} onManageLeave={onManageLeave} />

      {/* v28: how long today actually takes, per person. Invisible until real estimates
          exist in Zoho — see lib/capacity.ts. */}
      <CapacityStrip tasks={todayTasks} matchDay={() => true} />

      <div className="mb-2 mt-1 flex justify-end"><SortBar /></div>

      <StatsRow>
        <StatCard label="Total Today" value={todayTasks.length} />
        <StatCard label="Completed" value={done} tone="c-green" />
        <StatCard label="Overdue" value={ov} tone="c-red" />
        <StatCard label="In Progress" value={todayTasks.filter((t) => t.status === 'inprogress').length} tone="c-blue" />
      </StatsRow>

      {groups.map((group) => {
        const groupTasks = todayTasks.filter((t) =>
          group.members.some((m) => taskIsOwnedBy(t, m.name)));
        const groupDone = groupTasks.filter(isDone).length;
        const collapsed = state.collapsedTeams.has(group.name);
        return (
          <div key={group.name} className="mb-2.5">
            <div
              // The 3px left edge is the team's colour, which comes from data, so it
              // stays an inline style rather than becoming an arbitrary utility.
              style={{ borderLeft: `3px solid ${group.color}` }}
              onClick={() => dispatch({ type: 'toggleTeam', team: group.name })}
              className="flex cursor-pointer select-none items-center gap-2.5
                rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg2)]
                px-[14px] py-2 transition-colors duration-100 hover:bg-[var(--bg3)]"
            >
              <span className="w-3 shrink-0 text-[10px] text-[var(--text3)]">{collapsed ? '▶' : '▼'}</span>
              <span className="flex-1 text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text)]">
                {group.name}
              </span>
              <span className="rounded-[10px] border border-[var(--border)] bg-[var(--bg3)]
                px-2 py-0.5 text-[11px] text-[var(--text3)]">
                {groupTasks.length} tasks · {groupDone} done
              </span>
            </div>
            {/* .team-section-body.collapsed was display:none. Since the members are
                already guarded by !collapsed below, the collapsed grid would render
                empty anyway — so this just does not render it, and the grid keeps a
                single owner in TeamGrid. */}
            {!collapsed && (
            <TeamGrid>
              {group.members.map((m) => (
                <MemberTaskBox
                  key={m.name}
                  member={m}
                  tasks={applySort(todayTasks.filter((t) => taskIsOwnedBy(t, m.name)), state.sort, state.priorityOrder)}
                  onOpen={onOpen}
                  onReorder={onReorder}
                  onQuickAdd={onQuickAdd}
                />
              ))}
            </TeamGrid>
            )}
          </div>
        );
      })}
    </div>
  );
}

function TodayManager({ user, tracked, onOpen, onManageLeave, onQuickAdd }: {
  user: CurrentUser; tracked: Task[]; onOpen: (id: string) => void; onManageLeave: () => void;
  onQuickAdd?: (member: Member) => void;
}) {
  const { state } = useStore();
  const onReorder = useReorder(user);
  const ownTasks = getOwnTasks(tracked, user).filter(isTodayish);

  // v27.4: can_see is ADDITIVE, not a replacement. It previously replaced the team
  // scope here, while getTrackedTasks() treated it as additive — so a leader could
  // have tasks counted for someone whose card was not rendered. Both now mean the
  // same thing: own team PLUS anyone in can_see.
  const canSee = user.can_see || [];
  const teamMembers = ALL_MEMBERS.filter((m) =>
    m.name !== user.name && (m.team === user.team || canSeeMatch(m.name, canSee)));

  return (
    <div>
      <TimelogAlert user={user} onManageLeave={onManageLeave} />
      <div className="mb-2 mt-4 border-b border-[var(--border)] pb-2 pt-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--yellow)]">My Tasks</div>
      <TaskTable tasks={ownTasks} headers={HEADERS} onOpen={onOpen} emptyText="No tasks for you today" />

      <CapacityStrip tasks={tracked.filter((t) => isTodayish(t))} matchDay={() => true} />

      <div className="mb-2 mt-4 border-b border-[var(--border)] pb-2 pt-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--text3)]" style={{ color: 'var(--purple)', marginTop: 16 }}>My Team — {user.team}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))', gap: 8, marginTop: 8 }}>
        {teamMembers.length ? teamMembers.map((m) => (
          <MemberTaskBox
            key={m.name}
            member={m}
            tasks={applySort(tracked.filter((t) => taskIsOwnedBy(t, m.name) && isTodayish(t)), state.sort, state.priorityOrder)}
            onOpen={onOpen}
            onReorder={onReorder}
            onQuickAdd={onQuickAdd}
          />
        )) : <NoTasks>No team members found</NoTasks>}
      </div>
    </div>
  );
}

function TodayMember({ user, tracked, onOpen, onManageLeave }: {
  user: CurrentUser; tracked: Task[]; onOpen: (id: string) => void; onManageLeave: () => void;
}) {
  const { state } = useStore();
  const ownTasks = getOwnTasks(tracked, user).filter(isTodayish);
  const canSee = user.can_see || [];

  // Members with can_see get full task detail boxes for those people (like the
  // manager view) rather than the condensed read-only row.
  if (canSee.length > 0) {
    const canSeeMembers = ALL_MEMBERS.filter((m) => canSeeMatch(m.name, canSee));
    return (
      <div>
        <TimelogAlert user={user} onManageLeave={onManageLeave} />
        <div className="mb-2 mt-4 border-b border-[var(--border)] pb-2 pt-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--accent)]">My Tasks Today</div>
        <TaskTable tasks={ownTasks} headers={HEADERS} onOpen={onOpen} emptyText="No tasks due today — great work! 🎉" />
        <div className="mb-2 mt-4 border-b border-[var(--border)] pb-2 pt-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--text3)]" style={{ color: 'var(--purple)', marginTop: 16 }}>My Team — Overview</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))', gap: 8, marginTop: 8 }}>
          {canSeeMembers.length ? canSeeMembers.map((m) => (
            <MemberTaskBox
              key={m.name}
              member={m}
              tasks={applySort(tracked.filter((t) => taskIsOwnedBy(t, m.name) && isTodayish(t)), state.sort, state.priorityOrder)}
              onOpen={onOpen}
            />
          )) : <NoTasks>No team members found</NoTasks>}
        </div>
      </div>
    );
  }

  // Standard member view: own tasks + condensed read-only teammate row.
  const teammates = ALL_MEMBERS.filter((m) => m.team === user.team && m.name !== user.name);
  return (
    <div>
      <TimelogAlert user={user} onManageLeave={onManageLeave} />
      <div className="mb-2 mt-4 border-b border-[var(--border)] pb-2 pt-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--accent)]">My Tasks Today</div>
      <TaskTable tasks={ownTasks} headers={HEADERS} onOpen={onOpen} emptyText="No tasks due today — great work! 🎉" />

      {teammates.length > 0 && (
        <>
          <div className="mb-2 mt-4 border-b border-[var(--border)] pb-2 pt-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--text3)]" style={{ marginTop: 16 }}>{user.team} — Overview (read-only)</div>
          <div className="mb-4 grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2.5">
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
