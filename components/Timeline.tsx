'use client';

// Per-task activity timeline. Port of tlTime / auditLabel / renderTimeline
// (public/index.html:4590-4645, v27.54).
//
// Answers "is this task moving, or dead?" from the streams the app can honestly show:
// Zoho comments, a "last change recorded in Zoho" anchor, and edits made through THIS
// dashboard from our own audit log.
//
// What it refuses to do is as important. Zoho exposes no per-field history through any
// endpoint this app can call, so a change made directly in Zoho cannot appear here. The
// caveat says so rather than letting an incomplete list read as a complete one.
//
// Leak-safety: the audit log names people and is senior-gated on the server. Members
// never request it, and would be refused if they did — so audit rows cannot reach a
// member's flyout.

import { useEffect, useState } from 'react';
import { isFullAccess } from '@/lib/roles';
import type { CurrentUser, Task } from '@/lib/types';

export interface ZohoComment {
  content?: string;
  notes?: string;
  added_by?: string;
  author?: string;
  created_time?: string;
  created_time_long?: number | string;
}

interface AuditRow { ts?: string; actor?: string; method?: string; path?: string; fields?: string }

interface Event {
  ms: number | null;
  icon: string;
  who: string;
  text: string;
  /** Marks an actor as a login account rather than a verified person. */
  unverified?: boolean;
}

function tlTime(ms: number | null): string {
  if (!ms) return '';
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + ' '
    + d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

/** A raw audit row → something a person can read. */
function auditLabel(e: AuditRow): string {
  const f = String(e.fields || '');
  const m = e.method || '';
  if (String(e.path || '').includes('/comments/')) return 'Added a comment';
  if (f.includes('person_responsible')) return 'Reassigned the task';
  if (f.includes('end_date')) return 'Rescheduled the due date';
  if (f.includes('percent_complete')) return 'Updated progress';
  if (f.includes('priority')) return 'Changed priority';
  if (f.includes('status') || f.includes('custom_status')) return 'Updated status';
  if (m === 'POST' && !f) return 'Created / updated the task';
  return `${m || 'Edited'}${f ? ` (${f})` : ''}`;
}

export default function Timeline({
  user, task, comments,
}: {
  user: CurrentUser;
  task: Task;
  comments: ZohoComment[] | null;
}) {
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [auditErr, setAuditErr] = useState(false);
  const full = isFullAccess(user.role);

  // Reset during render rather than at the top of the effect: the audit list belongs to a
  // task, and an effect-based reset renders the PREVIOUS task's activity rows under the new
  // task's heading for one frame. See the longer note in DetailPanel.tsx.
  const [shownId, setShownId] = useState(task.zohoTaskId);
  if (task.zohoTaskId !== shownId) {
    setShownId(task.zohoTaskId);
    setAudit([]);
    setAuditErr(false);
  }

  useEffect(() => {
    if (!full || !task.zohoTaskId) return;
    let cancelled = false;
    fetch(`/api/audit?days=90&taskId=${encodeURIComponent(task.zohoTaskId)}`, {
      credentials: 'same-origin', headers: { Accept: 'application/json' },
    })
      .then(async (r) => {
        if (cancelled) return;
        if (r.ok) setAudit(((await r.json()).entries || []) as AuditRow[]);
        // 401/403 is the gate doing its job, not a fault worth reporting.
        else if (r.status !== 401 && r.status !== 403) setAuditErr(true);
      })
      .catch(() => { if (!cancelled) setAuditErr(true); });
    return () => { cancelled = true; };
  }, [task.zohoTaskId, full]);

  const events: Event[] = [];
  for (const c of comments || []) {
    const ms = Number(c.created_time_long || 0) || Date.parse(c.created_time || '') || null;
    events.push({
      ms, icon: '💬', who: c.added_by || c.author || '—',
      text: String(c.content || c.notes || '').replace(/<[^>]+>/g, '').slice(0, 160),
    });
  }
  if (task.lastUpdated) {
    const ms = typeof task.lastUpdated === 'number' ? task.lastUpdated : Date.parse(String(task.lastUpdated));
    events.push({ ms: Number.isFinite(ms) ? ms : null, icon: '✎', who: '', text: 'Last change recorded in Zoho' });
  }
  for (const e of audit) {
    events.push({ ms: Date.parse(e.ts || '') || null, icon: '🖉', who: e.actor || '—', text: auditLabel(e), unverified: true });
  }
  events.sort((a, b) => (b.ms || 0) - (a.ms || 0));

  const caveat = `Shows comments${full ? ' and edits made through this dashboard' : ''}. `
    + 'Changes made directly in Zoho are not listed — Zoho does not expose a per-field '
    + `history here.${auditErr ? ' (Edit history unavailable right now.)' : ''}`;

  return (
    <div id="dp-activity">
      {events.length === 0
        ? <div style={{ fontSize: 12, color: 'var(--gl-sub)' }}>No recorded activity for this task.</div>
        : events.map((ev, i) => (
          <div className="flex gap-[9px] border-b border-[var(--gl-line)] py-[7px] last-of-type:border-b-0" key={`${ev.ms}-${i}`}>
            <span className="w-[18px] shrink-0 text-center text-[13px] opacity-90">{ev.icon}</span>
            <div className="min-w-0 flex-1">
              <div className="text-[11.5px] text-[var(--gl-sub)] [&_b]:font-semibold [&_b]:text-[var(--gl-ink)]">
                {ev.who && <b>{ev.who}</b>}
                {ev.who && ev.unverified && (
                  <span className="text-[10px] text-[var(--gl-sub)]" title="Identifies the login account, not a verified person"> · account</span>
                )}
                {ev.who && ev.ms ? ' · ' : ''}
                <span className="font-[family-name:var(--mono)] text-[10.5px] text-[var(--gl-sub)]">{tlTime(ev.ms)}</span>
              </div>
              {ev.text && <div className="mt-0.5 break-words text-[12px] leading-[1.4] text-[var(--gl-sub)]">{ev.text}</div>}
            </div>
          </div>
        ))}
      <div className="mt-2.5 border-0 border-t border-dashed border-[var(--gl-line)] pt-2 text-[10.5px] italic leading-[1.4] text-[var(--gl-sub)]">{caveat}</div>
    </div>
  );
}
