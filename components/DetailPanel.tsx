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
import { ActionButton } from '@/components/ui/action';
import { CloseX } from './SettingsPanel';
import { progColor, statLabel } from '@/lib/format';
import { canWrite, isFullAccess } from '@/lib/roles';
import { toIsoDate } from '@/lib/zoho-date';
import Timeline from './Timeline';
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

  // The closed state must still render the element with its id and WITHOUT .open:
  // AppShell's poll guard asks document.getElementById('detail-panel')?.classList
  // .contains('open'), so removing the node entirely would make "is a panel open?"
  // permanently false and let the 30s refresh redraw the board under the flyout.
  if (!task) return <div id="detail-panel" className="hidden" />;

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
    // .open is KEPT as a marker class — it carries no styling now, but AppShell reads
    // it to decide whether a panel is open (see the note above).
    <div
      id="detail-panel"
      className="open flex w-[400px] min-w-[400px] flex-col overflow-hidden
        border-l border-[var(--border)] bg-[var(--bg2)]"
    >
      <div className="flex items-start gap-2 border-b border-[var(--border)] px-[18px] py-[14px]">
        <div className="flex-1 text-[14px] font-semibold leading-[1.4] text-[var(--text)]" id="dp-title">
          {task.name || 'Task'}
        </div>
        <CloseX onClick={onClose} />
      </div>

      <div className="flex-1 overflow-y-auto px-[18px] py-[14px]">
        <div className="mb-[18px]">
          <DpH4>Details</DpH4>
          <div className="grid grid-cols-2 gap-1.5" id="dp-meta">
            {meta.map((i) => (
              <div key={i.l} className="rounded-[var(--radius)] border border-[var(--border)]
                bg-[var(--bg3)] px-2.5 py-2">
                <div className="mb-0.5 text-[10px] text-[var(--text3)]">{i.l}</div>
                <div className="text-[13px] font-medium text-[var(--text)]">
                  {i.link
                    ? <a href={i.link} target="_blank" rel="noopener noreferrer" className="text-[var(--accent)] no-underline">{i.v} ↗</a>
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
        <div className="mb-[18px]">
          <DpH4>Due Date</DpH4>
          <input
            type="date" className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg3)] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none px-2.5 py-[7px] text-[13px] [&>option]:bg-[var(--bg3)]" id="dp-due" value={dueDate} disabled={!canEdit}
            onChange={(e) => setDueDate(e.target.value)}
          />
          {!dueDate && (
            <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 4 }}>
              No due date — this task sits in the board&apos;s No Date column.
            </div>
          )}
        </div>

        <div className="mb-[18px]">
          <DpH4>Progress</DpH4>
          {/* accent-[var(--accent)] replaces `.prog-edit input[type=range]{accent-color}`.
              accent-color is what tints the native range track and thumb; without it the
              slider reverts to the browser's blue, which is close enough to --accent to
              look almost right and be wrong. */}
          <div className="flex items-center gap-2 rounded-[var(--radius)] border
            border-[var(--border)] bg-[var(--bg3)] px-3 py-2">
            <input
              type="range" id="dp-slider" min={0} max={100} step={5}
              className="flex-1 accent-[var(--accent)]"
              value={progress} disabled={!canEdit}
              onChange={(e) => setProgress(Number(e.target.value))}
            />
            <span
              id="dp-pct"
              className="min-w-8 text-right font-[family-name:var(--mono)] text-[13px] font-semibold"
              style={{ color: progColor(progress) }}
            >
              {progress}%
            </span>
          </div>
        </div>

        <div className="mb-[18px]">
          <DpH4>Status</DpH4>
          <select
            className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg3)] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none px-2.5 py-[7px] text-[13px] [&>option]:bg-[var(--bg3)]" id="dp-status" value={status} disabled={!canEdit}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="open">Open</option>
            <option value="inprogress">In Progress</option>
            <option value="review">In Review</option>
            <option value="blocked">Blocked</option>
            <option value="done">Done</option>
          </select>
        </div>

        <div className="mb-[18px]">
          <DpH4>Notes</DpH4>
          <textarea
            className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg3)] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none min-h-[70px] resize-y px-2.5 py-2 text-[12px] transition-[border-color] duration-150" id="dp-notes" value={notes} disabled={!canEdit}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className="mb-[18px]">
          <DpH4>Comments <span id="dp-cmt-count">{comments ? comments.length : '…'}</span></DpH4>
          <div id="dp-comments">
            {commentsError
              ? <div style={{ fontSize: 12, color: 'var(--text3)' }}>{commentsError}</div>
              : comments === null
                ? <div style={{ fontSize: 12, color: 'var(--text3)' }}>Loading…</div>
                : comments.length
                  ? comments.map((c, i) => (
                      <div key={i} className="mb-1.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg3)] p-2.5">
                        <div className="mb-0.5 text-[11px] font-semibold text-[var(--accent)]">{c.added_by || c.author || '?'}</div>
                        <div className="text-[12px] leading-[1.5] text-[var(--text2)]">{c.content || c.notes || ''}</div>
                        <div className="mt-0.5 text-[10px] text-[var(--text3)]">{c.created_time || ''}</div>
                      </div>
                    ))
                  : <div style={{ fontSize: 12, color: 'var(--text3)' }}>No comments yet</div>}
          </div>
        </div>

        {/* v27.54: is this task moving, or dead? Comments + a last-change anchor +
            (partners only) edits made through this dashboard. */}
        <div className="mb-[18px]">
          <DpH4>Activity</DpH4>
          <Timeline user={user} task={task} comments={comments} />
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 border-t border-[var(--border)] px-[18px] py-3" id="dp-actions">
        {/* Greyed-out inputs with no explanation read as a bug. Say why, and point at
            the place the person genuinely can act — they have their own Zoho login and
            their own rights there; it is only this dashboard that is a viewer. */}
        {!canEdit && (
          <div style={{ fontSize: 11, color: 'var(--text3)', lineHeight: 1.5, width: '100%' }}>
            Read-only view. Update this task in Zoho Projects — use ↗ Open in Zoho.
          </div>
        )}
        {canEdit && task.zohoTaskId && (
          <ActionButton look="primary" onClick={() => onSave({ progress, status, description: notes, dueDate })}>
            ⬆ Sync to Zoho
          </ActionButton>
        )}
        {/* asChild so this stays a real <a>: it must remain middle-clickable and
            open-in-new-tab-able, which a button with an onClick would not be. */}
        {zohoUrl && (
          <ActionButton asChild>
            <a href={zohoUrl} target="_blank" rel="noopener noreferrer">↗ Open in Zoho</a>
          </ActionButton>
        )}
        {/* v27.6: the urgent flag writes Zoho's native `priority`, so the signal is
            visible and filterable inside Zoho Projects itself rather than trapped in
            this dashboard. */}
        {isFullAccess(user.role) && task.zohoTaskId && (
          <ActionButton onClick={() => onToggleUrgent(task)}>
            {isUrgent ? '⚪ Clear urgent' : '🔴 Mark urgent'}
          </ActionButton>
        )}
        <ActionButton onClick={onClose}>Close</ActionButton>
      </div>
    </div>
  );
}

/** .dp-sec h4 — the small uppercase heading above each section of the flyout. */
function DpH4({ children }: { children: React.ReactNode }) {
  return (
    <h4 className="mb-2 text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--text3)]">
      {children}
    </h4>
  );
}
