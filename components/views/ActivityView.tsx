'use client';

// Port of renderActivityView (index.html:3912-3975) — the 'active' and 'stalled' tabs.
//
// Both answer questions a due-date view structurally cannot: 41% of open tasks here
// carry no due date at all, so "due today" shows nothing under every name while people
// are demonstrably working.

import { avatarProps, fmtDate, statClass, statLabel } from '@/lib/format';
import {
  MemberCard, MemberCardHeader, MemberCardBody, TeamGrid,
} from '@/components/ui/member-card';
import {
  SectionHeader, Empty, StatusChip, DueDate, TaskLine, TaskLineMeta,
} from '@/components/ui/layout';
import { activeNowTasks, daysSinceTouch, evidenceChips, isOpenTask, stalledTasks } from '@/lib/tasks';
import { matchMemberByName, taskOwnerMembers } from '@/lib/roles';
import type { Task } from '@/lib/types';

export default function ActivityView({
  kind, tracked, onOpen,
}: {
  kind: 'active' | 'stalled'; tracked: Task[]; onOpen: (id: string) => void;
}) {
  const now = Date.now();
  const list = kind === 'active' ? activeNowTasks(tracked, now) : stalledTasks(tracked, 14, now);
  const title = kind === 'active' ? 'Active Now' : 'Gone Quiet (14d+)';

  if (!list.length) {
    // "Nothing found" and "the data is stale" look identical on screen, so the empty
    // state for `active` names that possibility rather than implying a quiet team.
    const msg = kind === 'active'
      ? 'Nothing shows recent activity. That may be genuine, or it may mean the last sync is stale — check the debug panel.'
      : 'Every open task has been touched in the last 14 days.';
    return (
      <div>
        <SectionHeader title={title} count={0} />
        <Empty
          icon={kind === 'active' ? '🌙' : '✅'}
          title={kind === 'active' ? 'No recent activity' : 'Nothing stalled'}
        >
          {msg}
        </Empty>
      </div>
    );
  }

  const sorted = kind === 'stalled'
    ? [...list].sort((a, b) => (daysSinceTouch(b, now) || 0) - (daysSinceTouch(a, now) || 0))
    : list;

  const byMember: Record<string, Task[]> = {};
  for (const t of sorted) {
    const owners = taskOwnerMembers(t);
    if (!owners.length) {
      (byMember['Unassigned / outside the team'] ||= []).push(t);
      continue;
    }
    for (const m of owners) (byMember[m.name] ||= []).push(t);
  }

  const openCount = tracked.filter(isOpenTask).length;
  const undatedPct = Math.round(100 * tracked.filter((t) => isOpenTask(t) && !t.dueDate).length / Math.max(1, openCount));

  return (
    <div>
      <SectionHeader title={title} count={sorted.length} />

      {/* Only the 3px left edge varies by kind, so it is a conditional utility rather
          than the inline style object this used to build. */}
      <div className={`mb-[14px] rounded-md border border-[var(--border)] border-l-[3px]
        bg-[var(--bg2)] px-[14px] py-2.5 text-[12px] leading-[1.5] text-[var(--text2)] ${
        kind === 'active' ? 'border-l-[var(--green)]' : 'border-l-[var(--red)]'}`}>
        {kind === 'active'
          ? `Work with evidence of activity — In Progress, touched in the last 3 days, or with time logged. Independent of due dates, because ${undatedPct}% of open tasks here have none.`
          : 'Open tasks nobody has touched in over 14 days, oldest first. These are the engagements that go quiet without anyone noticing.'}
      </div>

      <TeamGrid>
        {Object.entries(byMember).map(([name, ts]) => {
          const { initials, style } = avatarProps(name, 26);
          return (
            // This card was a hand-copied duplicate of MemberTaskBox's markup. Both now
            // share components/ui/member-card.tsx, so the content-visibility contract on
            // the container has exactly one owner instead of two that could drift.
            <MemberCard key={name}>
              <MemberCardHeader
                initials={initials}
                avatarStyle={style}
                name={name}
                role={matchMemberByName(name)?.team || ''}
                count={ts.length}
                countColor={kind === 'active' ? 'var(--green)' : 'var(--red)'}
                sub={kind === 'active' ? 'active' : 'quiet'}
              />
              <MemberCardBody>
                {ts.map((t) => {
                  const proj = t.account || t.project || '';
                  const service = (t as Task & { service?: string }).service;
                  return (
                    <TaskLine key={t.zohoTaskId} onClick={() => onOpen(t.zohoTaskId)}>
                      {/* Not TaskLineLabel: this label has a third row (the evidence
                          chips) that no other caller has, so it stays local rather than
                          bending the shared primitive to one view's shape. */}
                      <div className="flex min-w-0 flex-1 flex-col gap-px">
                        <div className="truncate text-[12px] font-medium text-[var(--text)]" title={t.name}>
                          {t.name}
                        </div>
                        {proj && (
                          <div className="truncate text-[10px] tracking-[0.1px] text-[var(--text3)]">
                            {proj}{service ? ` · ${service}` : ''}
                          </div>
                        )}
                        {/* Chip colours come per-chip from evidenceChips(), so colour
                            stays inline and only the geometry becomes utilities. The
                            `${col}55` border is that same colour at 33% alpha. */}
                        <div className="mt-[3px] flex flex-wrap gap-1">
                          {evidenceChips(t, now).map(([lbl, col]) => (
                            <span
                              key={lbl}
                              className="whitespace-nowrap rounded px-[5px] py-px text-[9px]"
                              style={{ color: col, border: `1px solid ${col}55` }}
                            >
                              {lbl}
                            </span>
                          ))}
                        </div>
                      </div>
                      <TaskLineMeta>
                        {kind === 'stalled' && (
                          <span className="text-[10px] font-semibold text-[var(--red)]">
                            {daysSinceTouch(t, now)}d quiet
                          </span>
                        )}
                        <StatusChip cls={statClass(String(t.status))} className="px-[5px] py-px text-[10px]">
                          {statLabel(String(t.status))}
                        </StatusChip>
                        <DueDate className="text-[10px]">{t.dueDate ? fmtDate(t.dueDate) : 'no date'}</DueDate>
                      </TaskLineMeta>
                    </TaskLine>
                  );
                })}
              </MemberCardBody>
            </MemberCard>
          );
        })}
      </TeamGrid>
    </div>
  );
}
