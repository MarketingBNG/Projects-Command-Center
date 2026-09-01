'use client';

// Port of renderActivityView (index.html:3912-3975) — the 'active' and 'stalled' tabs.
//
// Both answer questions a due-date view structurally cannot: 41% of open tasks here
// carry no due date at all, so "due today" shows nothing under every name while people
// are demonstrably working.

import { useState } from 'react';
import { avatarProps, fmtDate, statClass, statLabel } from '@/lib/format';
import {
  MemberCard, MemberCardHeader, MemberCardBody, TeamGrid,
} from '@/components/ui/member-card';
import {
  Empty, StatusChip, DueDate, TaskLine, TaskLineMeta,
} from '@/components/ui/layout';
import { PageHead } from '@/components/ui/glass';
import { activeNowTasks, daysSinceTouch, evidenceChips, isOpenTask, stalledTasks } from '@/lib/tasks';
import { matchMemberByName, taskOwnerMembers } from '@/lib/roles';
import type { Task } from '@/lib/types';
import { useNowMinute } from '@/lib/use-now';

export default function ActivityView({
  kind, tracked, onOpen,
}: {
  kind: 'active' | 'stalled'; tracked: Task[]; onOpen: (id: string) => void;
}) {
  // To the minute, and via a store subscription rather than a render-time clock read —
  // both severity buckets below are day-scale, so a minute is ample. See lib/use-now.ts.
  const now = useNowMinute();
  // ── SEVERITY, BECAUSE 2,012 IS NOT A SIGNAL ─────────────────────────────────
  // Measured on the live index: 2,012 of 2,266 open tasks have gone untouched for 14
  // days or more. A badge reading 2,012 is not an alert, it is wallpaper — nobody opens
  // a list of two thousand things to decide what to do next, so the whole view was
  // being ignored, which is worse than not having it.
  //
  // The threshold is the view's, not the badge's, so the sidebar keeps counting 14d+ (it
  // is what the tab is called) while the view lets someone stand further back. 90 days
  // is the default because that is where "quiet" stops being a scheduling artifact and
  // starts being a client who has not heard from us in a quarter.
  const [days, setDays] = useState(kind === 'stalled' ? 90 : 14);
  const list = kind === 'active' ? activeNowTasks(tracked, now) : stalledTasks(tracked, days, now);
  const title = kind === 'active' ? 'Active Now' : `Gone Quiet (${days}d+)`;
  const buckets = kind === 'stalled'
    ? [14, 30, 60, 90].map((d) => ({ d, n: stalledTasks(tracked, d, now).length }))
    : [];

  if (!list.length) {
    // "Nothing found" and "the data is stale" look identical on screen, so the empty
    // state for `active` names that possibility rather than implying a quiet team.
    const msg = kind === 'active'
      ? 'Nothing shows recent activity. That may be genuine, or it may mean the last sync is stale — check the debug panel.'
      : 'Every open task has been touched in the last 14 days.';
    return (
      <div>
        <PageHead title={title} count="nothing in view" />
        <div className="mb-5" />
        {kind === 'stalled' && <QuietBuckets buckets={buckets} days={days} onPick={setDays} />}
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
      <PageHead title={title} count={`${sorted.length} in view`} />
      <div className="mb-5" />
      {kind === 'stalled' && <QuietBuckets buckets={buckets} days={days} onPick={setDays} />}

      {/* Only the 3px left edge varies by kind, so it is a conditional utility rather
          than the inline style object this used to build. */}
      <div className={`mb-[14px] rounded-md border border-[var(--gl-line)] border-l-[3px]
        bg-[var(--gl-card)] gl-blur px-[14px] py-2.5 text-[12px] leading-[1.5] text-[var(--gl-sub)] ${
        kind === 'active' ? 'border-l-[var(--gl-green)]' : 'border-l-[var(--gl-red)]'}`}>
        {kind === 'active'
          ? `Work with evidence of activity — In Progress, touched in the last 3 days, or with time logged. Independent of due dates, because ${undatedPct}% of open tasks here have none.`
          : `Open tasks nobody has touched in over ${days} days, oldest first. These are the engagements that go quiet without anyone noticing.`}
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
                countColor={kind === 'active' ? 'var(--gl-green)' : 'var(--gl-red)'}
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
                        <div className="truncate text-[12px] font-medium text-[var(--gl-ink)]" title={t.name}>
                          {t.name}
                        </div>
                        {proj && (
                          <div className="truncate text-[10px] tracking-[0.1px] text-[var(--gl-sub)]">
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
                          <span className="text-[10px] font-semibold text-[var(--gl-red)]">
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

/**
 * The severity switcher. Every bucket carries its own count, so the shape of the problem
 * is visible before anything is clicked — "2,012 at 14 days, 604 at 90" is the sentence
 * a single number could never say.
 */
function QuietBuckets({ buckets, days, onPick }: {
  buckets: { d: number; n: number }[];
  days: number;
  onPick: (d: number) => void;
}) {
  return (
    <div className="mb-[14px] flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-[11px] text-[var(--gl-sub)]">Untouched for</span>
      {buckets.map((b) => (
        <button
          key={b.d}
          type="button"
          onClick={() => onPick(b.d)}
          className={`flex cursor-pointer appearance-none items-center gap-1.5
            rounded-[var(--radius)] border px-2.5 py-1 text-[12px] font-semibold
            transition-colors ${
            b.d === days
              ? 'border-[color-mix(in_oklab,var(--gl-red)_35%,transparent)] bg-[color-mix(in_oklab,var(--gl-red)_12%,transparent)] text-[var(--gl-red)]'
              : 'border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur text-[var(--gl-sub)] hover:bg-[var(--gl-soft)] hover:text-[var(--gl-ink)]'}`}
        >
          {b.d}d+
          <span className={b.d === days ? '' : 'text-[var(--gl-sub)]'}>{b.n}</span>
        </button>
      ))}
    </div>
  );
}
