'use client';

// Port of renderActivityView (index.html:3912-3975) — the 'active' and 'stalled' tabs.
//
// Both answer questions a due-date view structurally cannot: 41% of open tasks here
// carry no due date at all, so "due today" shows nothing under every name while people
// are demonstrably working.

import { avatarProps, fmtDate, statClass, statLabel } from '@/lib/format';
import { activeNowTasks, daysSinceTouch, evidenceChips, isOpenTask, stalledTasks } from '@/lib/tasks';
import { matchMemberByName } from '@/lib/roles';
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
      <div className="tab-panel active">
        <div className="sec-hdr"><h2>{title}</h2><span className="cnt">0</span></div>
        <div className="empty">
          <div className="empty-icon">{kind === 'active' ? '🌙' : '✅'}</div>
          <div className="empty-title">{kind === 'active' ? 'No recent activity' : 'Nothing stalled'}</div>
          <div>{msg}</div>
        </div>
      </div>
    );
  }

  const sorted = kind === 'stalled'
    ? [...list].sort((a, b) => (daysSinceTouch(b, now) || 0) - (daysSinceTouch(a, now) || 0))
    : list;

  const byMember: Record<string, Task[]> = {};
  for (const t of sorted) {
    const m = matchMemberByName(t.ownerName);
    const key = m ? m.name : 'Unassigned / outside the team';
    (byMember[key] = byMember[key] || []).push(t);
  }

  const openCount = tracked.filter(isOpenTask).length;
  const undatedPct = Math.round(100 * tracked.filter((t) => isOpenTask(t) && !t.dueDate).length / Math.max(1, openCount));

  const bannerStyle: React.CSSProperties = {
    background: 'var(--bg2)', border: '1px solid var(--border)',
    borderLeft: `3px solid ${kind === 'active' ? 'var(--green)' : 'var(--red)'}`,
    borderRadius: 6, padding: '10px 14px', marginBottom: 14,
    fontSize: 12, color: 'var(--text2)', lineHeight: 1.5,
  };

  return (
    <div className="tab-panel active">
      <div className="sec-hdr"><h2>{title}</h2><span className="cnt">{sorted.length}</span></div>

      <div style={bannerStyle}>
        {kind === 'active'
          ? `Work with evidence of activity — In Progress, touched in the last 3 days, or with time logged. Independent of due dates, because ${undatedPct}% of open tasks here have none.`
          : 'Open tasks nobody has touched in over 14 days, oldest first. These are the engagements that go quiet without anyone noticing.'}
      </div>

      <div className="team-section-body">
        {Object.entries(byMember).map(([name, ts]) => {
          const { initials, style } = avatarProps(name, 26);
          return (
            <div key={name} className="member-task-box">
              <div className="mtb-header">
                <div className="avatar" style={style}>{initials}</div>
                <div className="mtb-info">
                  <div className="mtb-name">{name}</div>
                  <div className="mtb-role">{matchMemberByName(name)?.team || ''}</div>
                </div>
                <div className="mtb-counts">
                  <div className="mtb-pct" style={{ color: kind === 'active' ? 'var(--green)' : 'var(--red)' }}>{ts.length}</div>
                  <div className="mtb-sub">{kind === 'active' ? 'active' : 'quiet'}</div>
                </div>
              </div>
              <div className="mtb-tasks">
                {ts.map((t) => {
                  const proj = t.account || t.project || '';
                  const service = (t as Task & { service?: string }).service;
                  return (
                    <div key={t.zohoTaskId} className="mtb-task" onClick={() => onOpen(t.zohoTaskId)}>
                      <div className="mtb-task-main">
                        <div className="mtb-task-name" title={t.name}>{t.name}</div>
                        {proj && <div className="mtb-task-proj">{proj}{service ? ` · ${service}` : ''}</div>}
                        <div style={{ display: 'flex', gap: 4, marginTop: 3, flexWrap: 'wrap' }}>
                          {evidenceChips(t, now).map(([lbl, col]) => (
                            <span key={lbl} style={{
                              fontSize: 9, color: col, border: `1px solid ${col}55`,
                              padding: '1px 5px', borderRadius: 4, whiteSpace: 'nowrap',
                            }}>{lbl}</span>
                          ))}
                        </div>
                      </div>
                      <div className="mtb-task-meta">
                        {kind === 'stalled' && (
                          <span style={{ fontSize: 10, color: 'var(--red)', fontWeight: 600 }}>
                            {daysSinceTouch(t, now)}d quiet
                          </span>
                        )}
                        <span className={`t-status ${statClass(String(t.status))}`} style={{ fontSize: 10, padding: '1px 5px' }}>
                          {statLabel(String(t.status))}
                        </span>
                        <span className="t-due" style={{ fontSize: 10 }}>{t.dueDate ? fmtDate(t.dueDate) : 'no date'}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
