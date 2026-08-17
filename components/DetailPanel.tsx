'use client';

// Port of openDetail / closeDetail (index.html:4089-4180) and the static #detail-panel
// markup at :540-600.
//
// Two guards carried over verbatim, both open-redirect protections (SEC-09 / B8): a
// CRM link and a "Open in Zoho" button are rendered ONLY when the URL parses as https
// on a genuine zoho.in/zoho.com host. Never render a broken or attacker-controlled
// link — no URL simply means plain text.
//
// Reassign is intentionally absent. The server returns 409 REASSIGN_DISABLED for any
// person_responsible write, because that field REPLACES the owner set and 76% of tasks
// here are co-owned. Showing a button that always fails would be worse than showing none.

import { useEffect, useState } from 'react';
import { progColor, statLabel } from '@/lib/format';
import { canWrite, isFullAccess } from '@/lib/roles';
import { toIsoDate } from '@/lib/zoho-date';
import type { CurrentUser, Task } from '@/lib/types';

interface Comment { added_by?: string; author?: string; content?: string; notes?: string; created_time?: string }

/** True only for https URLs on a real Zoho host. */
function safeZohoUrl(raw: string | undefined): string {
  if (!raw) return '';
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:' && (u.hostname.endsWith('.zoho.in') || u.hostname.endsWith('.zoho.com'))) return raw;
  } catch { /* not a URL — fall through to '' */ }
  return '';
}

export default function DetailPanel({
  task, user, crmUrl, onClose, onSave, onToggleUrgent,
}: {
  task: Task | null;
  user: CurrentUser;
  crmUrl?: string;
  onClose: () => void;
  onSave: (patch: { progress: number; status: string; description: string; dueDate: string }) => void;
  onToggleUrgent: (task: Task) => void;
}) {
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('open');
  const [notes, setNotes] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [commentsError, setCommentsError] = useState<string | null>(null);

  useEffect(() => {
    if (!task) return;
    setProgress(task.progress || 0);
    setStatus(String(task.status || 'open'));
    setNotes(task.description || '');
    // The portal hands dates back as MM-DD-YYYY; <input type="date"> only speaks ISO.
    setDueDate(toIsoDate(task.dueDate));
    setComments(null);
    setCommentsError(null);

    if (!task.zohoTaskId || !task.zohoProjectId) { setCommentsError('Save task to Zoho first'); return; }
    let cancelled = false;
    fetch(`/api/zoho/portal/${process.env.NEXT_PUBLIC_ZOHO_PORTAL || 'bngadvisorsprivateltd'}/projects/${task.zohoProjectId}/tasks/${task.zohoTaskId}/comments/`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => { if (!cancelled) setComments(d?.comments || []); })
      .catch(() => { if (!cancelled) setCommentsError('Could not load comments'); });
    return () => { cancelled = true; };
  }, [task]);

  if (!task) return <div id="detail-panel" />;

  // canWrite, not the old canWriteTask. That helper claimed a member could edit their
  // own task, which the server has never permitted — so these inputs rendered enabled
  // for a member and the save 403'd. Members are read-only here, as the hierarchy says.
  const canEdit = canWrite(user.role);
  const zohoUrl = safeZohoUrl(task.zohoUrl);
  const crm = safeZohoUrl(crmUrl);
  const isUrgent = String(task.priority || '').toLowerCase() === 'high';

  // `service` and `engPartner` are real fields on Task now, populated by the project
  // join in AppShell. They used to be reached through an inline
  // `task as Task & { service?: string }` cast here and again in MemberTaskBox — two
  // casts asserting a shape the type did not have, so nothing checked either one.
  const meta: { l: string; v: string; link?: string }[] = [
    // v27.12: the detail panel is where "whose work is this, and what kind" belongs.
    // Client is the CRM account; Project is the full Zoho project title.
    { l: 'Client',   v: task.account || '—', link: crm },
    { l: 'Service',  v: task.service || '—' },
    { l: 'Assignee', v: task.ownerName || '—' },
    { l: 'Project',  v: task.project || '—' },
    { l: 'Partner',  v: task.engPartner || '—' },
    { l: 'Priority', v: task.priority || '—' },
    { l: 'Status',   v: statLabel(String(task.status)) },
    { l: 'Progress', v: `${task.progress || 0}%` },
  ];

  return (
    <div id="detail-panel" className="open">
      <div className="dp-hdr">
        <div className="dp-title" id="dp-title">{task.name || 'Task'}</div>
        <div className="dp-close" onClick={onClose}>✕</div>
      </div>

      <div className="dp-body">
        <div className="dp-sec">
          <h4>Details</h4>
          <div className="dp-meta-grid" id="dp-meta">
            {meta.map((i) => (
              <div key={i.l} className="dp-mi">
                <div className="ml">{i.l}</div>
                <div className="mv">
                  {i.link
                    ? <a href={i.link} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)', textDecoration: 'none' }}>{i.v} ↗</a>
                    : i.v}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Due date moved out of the read-only meta grid and became editable. Every
            view in this dashboard is driven by this one field — the board columns,
            Today, Tomorrow, This Week, Overdue and the alert list all derive from it —
            so being able to see a task in the wrong column but not fix it was the
            sharpest gap in the panel. */}
        <div className="dp-sec">
          <h4>Due Date</h4>
          <input
            type="date" className="dp-status-sel" id="dp-due" value={dueDate} disabled={!canEdit}
            onChange={(e) => setDueDate(e.target.value)}
          />
          {!dueDate && (
            <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 4 }}>
              No due date — this task sits in the board&apos;s No Date column.
            </div>
          )}
        </div>

        <div className="dp-sec">
          <h4>Progress</h4>
          <div className="prog-edit">
            <input
              type="range" id="dp-slider" min={0} max={100} step={5}
              value={progress} disabled={!canEdit}
              onChange={(e) => setProgress(Number(e.target.value))}
            />
            <span id="dp-pct" style={{ color: progColor(progress) }}>{progress}%</span>
          </div>
        </div>

        <div className="dp-sec">
          <h4>Status</h4>
          <select
            className="dp-status-sel" id="dp-status" value={status} disabled={!canEdit}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="open">Open</option>
            <option value="inprogress">In Progress</option>
            <option value="review">In Review</option>
            <option value="blocked">Blocked</option>
            <option value="done">Done</option>
          </select>
        </div>

        <div className="dp-sec">
          <h4>Notes</h4>
          <textarea
            className="dp-notes" id="dp-notes" value={notes} disabled={!canEdit}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className="dp-sec">
          <h4>Comments <span id="dp-cmt-count">{comments ? comments.length : '…'}</span></h4>
          <div id="dp-comments">
            {commentsError
              ? <div style={{ fontSize: 12, color: 'var(--text3)' }}>{commentsError}</div>
              : comments === null
                ? <div style={{ fontSize: 12, color: 'var(--text3)' }}>Loading…</div>
                : comments.length
                  ? comments.map((c, i) => (
                      <div key={i} className="comment-item">
                        <div className="comment-author">{c.added_by || c.author || '?'}</div>
                        <div className="comment-text">{c.content || c.notes || ''}</div>
                        <div className="comment-time">{c.created_time || ''}</div>
                      </div>
                    ))
                  : <div style={{ fontSize: 12, color: 'var(--text3)' }}>No comments yet</div>}
          </div>
        </div>
      </div>

      <div className="dp-actions" id="dp-actions">
        {/* Greyed-out inputs with no explanation read as a bug. Say why, and point at
            the place the person genuinely can act — they have their own Zoho login and
            their own rights there; it is only this dashboard that is a viewer. */}
        {!canEdit && (
          <div style={{ fontSize: 11, color: 'var(--text3)', lineHeight: 1.5, width: '100%' }}>
            Read-only view. Update this task in Zoho Projects — use ↗ Open in Zoho.
          </div>
        )}
        {canEdit && task.zohoTaskId && (
          <button className="btn primary" onClick={() => onSave({ progress, status, description: notes, dueDate })}>⬆ Sync to Zoho</button>
        )}
        {zohoUrl && (
          <a className="btn" href={zohoUrl} target="_blank" rel="noopener noreferrer">↗ Open in Zoho</a>
        )}
        {/* v27.6: the urgent flag writes Zoho's native `priority`, so the signal is
            visible and filterable inside Zoho Projects itself rather than trapped in
            this dashboard. */}
        {isFullAccess(user.role) && task.zohoTaskId && (
          <button className="btn" onClick={() => onToggleUrgent(task)}>
            {isUrgent ? '⚪ Clear urgent' : '🔴 Mark urgent'}
          </button>
        )}
        <button className="btn" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
