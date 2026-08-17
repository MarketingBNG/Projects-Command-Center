'use client';

// Port of renderToday and its three role variants (index.html:3025-3414).

import { useStore } from '@/lib/store';
import MemberTaskBox, { MemberCondensed } from '../MemberTaskBox';
import TaskTable, { StatCard } from '../TaskTable';
import TimelogAlert from '../TimelogAlert';
import {
  ALL_MEMBERS, canSeeMatch, getOwnTasks, isFullAccess, isManager,
  matchMemberByName, ROLES_CONFIG, teamColor,
} from '@/lib/roles';
import { isOverdue, isToday } from '@/lib/format';
import type { CurrentUser, Member, Task } from '@/lib/types';

/** The "today" set the old views used: due today, OR started but unfinished. */
const isTodayish = (t: Task) => isToday(t.dueDate) || (t.progress > 0 && t.progress < 100);
const isTodayishPartner = (t: Task) =>
  isToday(t.dueDate) || (t.progress > 0 && t.progress < 100 && !isOverdue(t.dueDate, t.progress));

const isDone = (t: Task) => t.progress >= 100 || t.status === 'done';

export default function Today({
  user, tracked, onOpen, onManageLeave,
}: {
  user: CurrentUser; tracked: Task[]; onOpen: (id: string) => void; onManageLeave: () => void;
}) {
  if (isFullAccess(user.role)) return <TodayPartner user={user} tracked={tracked} onOpen={onOpen} onManageLeave={onManageLeave} />;
  if (isManager(user.role)) return <TodayManager user={user} tracked={tracked} onOpen={onOpen} onManageLeave={onManageLeave} />;
  return <TodayMember user={user} tracked={tracked} onOpen={onOpen} onManageLeave={onManageLeave} />;
}

const HEADERS = ['Task', 'Assignee', 'Status', '%', 'Priority'];

function TodayPartner({ user, tracked, onOpen, onManageLeave }: {
  user: CurrentUser; tracked: Task[]; onOpen: (id: string) => void; onManageLeave: () => void;
}) {
  const { state, dispatch } = useStore();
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
      members: ALL_MEMBERS.filter((m) => m.role === 'partner' || m.role === 'controller'),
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
    <div className="tab-panel active">
      <div className="greeting-banner">
        <div className="g-icon">{greetIcon}</div>
        <div>
          <div className="g-title">{greetTxt}, {user.name.split(' ')[0]}!</div>
          <div className="g-sub">{todayTasks.length} tasks today · {done} done · {ov} overdue</div>
        </div>
      </div>

      <TimelogAlert user={user} onManageLeave={onManageLeave} />

      <div className="stats-row">
        <StatCard label="Total Today" value={todayTasks.length} />
        <StatCard label="Completed" value={done} cls="c-green" />
        <StatCard label="Overdue" value={ov} cls="c-red" />
        <StatCard label="In Progress" value={todayTasks.filter((t) => t.status === 'inprogress').length} cls="c-blue" />
      </div>

      {groups.map((group) => {
        const groupTasks = todayTasks.filter((t) =>
          group.members.some((m) => matchMemberByName(t.ownerName)?.name === m.name));
        const groupDone = groupTasks.filter(isDone).length;
        const collapsed = state.collapsedTeams.has(group.name);
        return (
          <div key={group.name} className="team-section">
            <div
              className="team-section-hdr"
              style={{ borderLeft: `3px solid ${group.color}` }}
              onClick={() => dispatch({ type: 'toggleTeam', team: group.name })}
            >
              <span className="ts-arrow">{collapsed ? '▶' : '▼'}</span>
              <span className="ts-name">{group.name}</span>
              <span className="ts-count">{groupTasks.length} tasks · {groupDone} done</span>
            </div>
            <div className={`team-section-body${collapsed ? ' collapsed' : ''}`}>
              {!collapsed && group.members.map((m) => (
                <MemberTaskBox
                  key={m.name}
                  member={m}
                  tasks={todayTasks.filter((t) => matchMemberByName(t.ownerName)?.name === m.name)}
                  onOpen={onOpen}
                />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TodayManager({ user, tracked, onOpen, onManageLeave }: {
  user: CurrentUser; tracked: Task[]; onOpen: (id: string) => void; onManageLeave: () => void;
}) {
  const ownTasks = getOwnTasks(tracked, user).filter(isTodayish);

  // v27.4: can_see is ADDITIVE, not a replacement. It previously replaced the team
  // scope here, while getTrackedTasks() treated it as additive — so a leader could
  // have tasks counted for someone whose card was not rendered. Both now mean the
  // same thing: own team PLUS anyone in can_see.
  const canSee = user.can_see || [];
  const teamMembers = ALL_MEMBERS.filter((m) =>
    m.name !== user.name && (m.team === user.team || canSeeMatch(m.name, canSee)));

  return (
    <div className="tab-panel active">
      <TimelogAlert user={user} onManageLeave={onManageLeave} />
      <div className="sec-label amber">My Tasks</div>
      <TaskTable tasks={ownTasks} headers={HEADERS} onOpen={onOpen} emptyText="No tasks for you today" />

      <div className="sec-label" style={{ color: 'var(--purple)', marginTop: 16 }}>My Team — {user.team}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))', gap: 8, marginTop: 8 }}>
        {teamMembers.length ? teamMembers.map((m) => (
          <MemberTaskBox
            key={m.name}
            member={m}
            tasks={tracked.filter((t) => matchMemberByName(t.ownerName)?.name === m.name && isTodayish(t))}
            onOpen={onOpen}
          />
        )) : <div className="no-tasks">No team members found</div>}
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
      <div className="tab-panel active">
        <TimelogAlert user={user} onManageLeave={onManageLeave} />
        <div className="sec-label indigo">My Tasks Today</div>
        <TaskTable tasks={ownTasks} headers={HEADERS} onOpen={onOpen} emptyText="No tasks due today — great work! 🎉" />
        <div className="sec-label" style={{ color: 'var(--purple)', marginTop: 16 }}>My Team — Overview</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))', gap: 8, marginTop: 8 }}>
          {canSeeMembers.length ? canSeeMembers.map((m) => (
            <MemberTaskBox
              key={m.name}
              member={m}
              tasks={tracked.filter((t) => matchMemberByName(t.ownerName)?.name === m.name && isTodayish(t))}
              onOpen={onOpen}
            />
          )) : <div className="no-tasks">No team members found</div>}
        </div>
      </div>
    );
  }

  // Standard member view: own tasks + condensed read-only teammate row.
  const teammates = ALL_MEMBERS.filter((m) => m.team === user.team && m.name !== user.name);
  return (
    <div className="tab-panel active">
      <TimelogAlert user={user} onManageLeave={onManageLeave} />
      <div className="sec-label indigo">My Tasks Today</div>
      <TaskTable tasks={ownTasks} headers={HEADERS} onOpen={onOpen} emptyText="No tasks due today — great work! 🎉" />

      {teammates.length > 0 && (
        <>
          <div className="sec-label muted" style={{ marginTop: 16 }}>{user.team} — Overview (read-only)</div>
          <div className="team-condensed-grid">
            {teammates.map((tm) => (
              <MemberCondensed
                key={tm.name}
                member={tm}
                // Deliberately the FULL task set, not `tracked`: a member's own scope
                // excludes teammates, but this read-only strip is allowed to count them.
                tasks={state.tasks.filter((t) => matchMemberByName(t.ownerName)?.name === tm.name && isTodayish(t))}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
