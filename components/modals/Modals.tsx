'use client';

// Ports of openTaskModal (index.html:4246-4290) and the leave editor (:3218-3280).
// The flag modal that used to live here is gone — see the note below.
//
// Both use the shared .overlay/.modal classes so the blur, the scale(.95)→scale(1)
// transition and the backdrop are unchanged. `show` is a class, not a mount/unmount —
// removing the element instead of toggling the class would skip the transition.

import { useEffect, useMemo, useState } from 'react';
import { useToast } from '../Toast';
import type { ProjectMetaRow } from '@/lib/types';

function Overlay({ id, show, onClose, children, width }: {
  id: string; show: boolean; onClose: () => void; children: React.ReactNode; width?: number;
}) {
  return (
    <div className={`overlay${show ? ' show' : ''}`} id={id} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" style={width ? { width } : undefined}>{children}</div>
    </div>
  );
}

// ── Flag for review: REMOVED ─────────────────────────────────────────────────
// FlagModal lived here. Its only trigger was a button gated on isMember() in
// DetailPanel, and a member cannot write to Zoho at all (WRITE_ROLES in lib/roles.ts),
// so submitting it always returned 403. Unreachable for everyone who can write, broken
// for everyone who could see it. Escalation happens in Zoho Projects, where a member
// has their own rights, rather than through a dashboard that is a viewer for them.

// ── Create / request a task ──────────────────────────────────────────────────
export interface NewTask {
  name: string; due: string; priority: string; description: string;
  /** Zoho project id. Required for a real create — Zoho has nowhere to put a task
   *  without one, which is why this form used to fail unconditionally. */
  projectId?: string;
}

/** Rows shown by the project picker, at most this many at a time. The map holds ~4,672
 *  projects; rendering them all would freeze the modal and help nobody, so the picker
 *  is search-first and says so when it truncates. */
const PICKER_LIMIT = 8;

export function TaskModal({
  show, projects, onClose, onSubmit,
}: {
  show: boolean;
  /** /api/projects/meta, already in memory in AppShell. */
  projects: Record<string, ProjectMetaRow>;
  onClose: () => void;
  onSubmit: (t: NewTask) => Promise<void>;
}) {
  const [form, setForm] = useState<NewTask>({ name: '', due: '', priority: '', description: '' });
  const [busy, setBusy] = useState(false);
  const [projQuery, setProjQuery] = useState('');
  const toast = useToast();

  useEffect(() => {
    // new Date() in an effect, not in render — it would differ between passes.
    if (show) {
      setForm({ name: '', due: new Date().toISOString().split('T')[0], priority: '', description: '' });
      setProjQuery('');
    }
  }, [show]);

  const set = (k: keyof NewTask, v: string) => setForm((f) => ({ ...f, [k]: v }));

  // Active projects first: work does continue on archived ones, but a new task almost
  // never belongs to one, and burying live projects under them would make the picker
  // feel wrong. Matches on client name as well as project title — people here think in
  // clients, and the project title is mostly "service + client" anyway.
  const matches = useMemo(() => {
    const q = projQuery.trim().toLowerCase();
    if (!q) return [];
    const hits: { id: string; row: ProjectMetaRow }[] = [];
    for (const [id, row] of Object.entries(projects)) {
      if ((row.n || '').toLowerCase().includes(q) || (row.c || '').toLowerCase().includes(q)) {
        hits.push({ id, row });
        if (hits.length > 200) break;   // enough to sort meaningfully, cheap to scan
      }
    }
    return hits.sort((a, b) => (a.row.a - b.row.a) || a.row.n.localeCompare(b.row.n));
  }, [projQuery, projects]);

  const chosen = form.projectId ? projects[form.projectId] : undefined;

  const submit = async () => {
    if (!form.name.trim()) { toast('Give the task a name', 'warn'); return; }
    if (!form.projectId) { toast('Pick the project this task belongs to', 'warn'); return; }
    setBusy(true);
    try {
      // The "[Requested] " prefix branch is gone with the member mode. getAlertTasks
      // still recognises that prefix, so any such task already in Zoho keeps showing on
      // the Alerts tab — this modal simply no longer creates one.
      await onSubmit(form);
      toast('Task created', 'success');
      onClose();
    } catch (e) {
      toast('Could not save: ' + (e as Error).message, 'error');
    } finally { setBusy(false); }
  };

  return (
    <Overlay id="task-modal" show={show} onClose={onClose}>
      <h3 id="task-modal-title">Create New Task</h3>
      <div id="task-modal-body">
        <div className="form-row">
          <label>Task name</label>
          <textarea rows={2} value={form.name} onChange={(e) => set('name', e.target.value)}
            placeholder="Describe the task…" />
        </div>

        {/* ── Project ──────────────────────────────────────────────────────────
            Search-first, not a <select>: the portal holds ~4,672 projects and a
            dropdown of that length is unusable. Nothing is pre-selected and nothing
            is guessed — putting a task in the wrong client's project is worse than
            asking. */}
        <div className="form-row">
          <label>Project {chosen ? '' : <span style={{ color: 'var(--red)' }}>*</span>}</label>
          {chosen ? (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px',
              background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 'var(--radius)',
            }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {chosen.n}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text3)' }}>
                  {chosen.c || 'no client on record'}{chosen.a ? ' · archived' : ''}
                </div>
              </div>
              <button className="btn" style={{ padding: '3px 9px', fontSize: 11 }}
                onClick={() => { set('projectId', ''); setProjQuery(''); }}>Change</button>
            </div>
          ) : (
            <>
              <input
                type="text" value={projQuery} onChange={(e) => setProjQuery(e.target.value)}
                placeholder="Search by client or project name…"
              />
              {projQuery.trim() && (
                <div style={{
                  marginTop: 6, maxHeight: 168, overflowY: 'auto',
                  border: '1px solid var(--border)', borderRadius: 'var(--radius)', background: 'var(--bg2)',
                }}>
                  {matches.length === 0 ? (
                    <div style={{ padding: '8px 10px', fontSize: 12, color: 'var(--text3)' }}>
                      No project matches that. Try the client name.
                    </div>
                  ) : (
                    <>
                      {matches.slice(0, PICKER_LIMIT).map(({ id, row }) => (
                        <div
                          key={id}
                          onClick={() => setForm((f) => ({ ...f, projectId: id }))}
                          style={{ padding: '6px 10px', cursor: 'pointer', borderBottom: '1px solid var(--border)' }}
                        >
                          <div style={{ fontSize: 12, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {row.n}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text3)' }}>
                            {row.c || 'no client on record'}{row.a ? ' · archived' : ''}
                          </div>
                        </div>
                      ))}
                      {/* Stated, never silent. A truncated list that looks complete is
                          how someone picks the wrong project. */}
                      {matches.length > PICKER_LIMIT && (
                        <div style={{ padding: '6px 10px', fontSize: 11, color: 'var(--text3)' }}>
                          {matches.length - PICKER_LIMIT} more match — keep typing to narrow it.
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
              {!Object.keys(projects).length && (
                <div style={{ marginTop: 6, fontSize: 11, color: 'var(--yellow)' }}>
                  The project list has not loaded yet. Give it a moment, or reload.
                </div>
              )}
            </>
          )}
        </div>

        <div className="form-row">
          <label>Due date</label>
          <input type="date" value={form.due} onChange={(e) => set('due', e.target.value)} />
        </div>
        <div className="form-row">
          <label>Priority</label>
          <select value={form.priority} onChange={(e) => set('priority', e.target.value)}>
            <option value="">None</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
          </select>
        </div>
        <div className="form-row">
          <label>Description</label>
          <textarea rows={2} value={form.description} onChange={(e) => set('description', e.target.value)}
            placeholder="Optional context…" />
        </div>
        <div style={{ fontSize: 11, color: 'var(--text3)', lineHeight: 1.5 }}>
          The task is created unassigned. Reassignment is disabled dashboard-wide
          (it would strip the other owners off a co-owned task), so pick the owner in
          Zoho Projects.
        </div>
      </div>
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy} onClick={submit}>
          {busy ? 'Saving…' : 'Create Task'}
        </button>
      </div>
    </Overlay>
  );
}

// ── Leave list (partner / controller only) ───────────────────────────────────
// Anyone whose dates overlap the check window is excused — they won't be named for
// "no time logged". The server re-validates every row and is the real boundary; this
// parses only so the editor can report errors before saving.
export function LeaveModal({ show, onClose }: { show: boolean; onClose: () => void }) {
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    if (!show) return;
    setMsg('');
    fetch('/api/timelogs/leave', { headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : { leave: [] }))
      .then((d) => setText((d.leave || [])
        .map((L: { email: string; from: string; to: string; reason?: string }) =>
          `${L.email}, ${L.from}, ${L.to}${L.reason ? ', ' + L.reason : ''}`).join('\n')))
      .catch(() => setMsg('Could not load the current list.'));
  }, [show]);

  const save = async () => {
    const leave = text.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
      const [email, from, to, ...rest] = line.split(',').map((s) => s.trim());
      return { email, from, to, reason: rest.join(', ') };
    });
    const bad = leave.filter((L) => !/^\d{4}-\d{2}-\d{2}$/.test(L.from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(L.to || ''));
    if (bad.length) { setMsg(`${bad.length} line(s) have a date that is not YYYY-MM-DD — fix them first.`); return; }

    setBusy(true);
    try {
      const r = await fetch('/api/timelogs/leave', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ leave }),
      });
      const d = await r.json();
      if (!r.ok) { setMsg(d.message || d.error || 'Save failed.'); return; }
      // The server stored `count`, which may be fewer than the lines submitted — it
      // drops rows it cannot trust. Report its number, not ours.
      toast(`Saved ${d.count} leave entr${d.count === 1 ? 'y' : 'ies'}`, 'success');
      onClose();
    } catch (e) {
      setMsg('Save failed: ' + (e as Error).message);
    } finally { setBusy(false); }
  };

  return (
    <Overlay id="leave-modal" show={show} onClose={onClose} width={560}>
      <h3>🌴 Leave list</h3>
      <div style={{ fontSize: 12, color: 'var(--text3)', lineHeight: 1.6, marginBottom: 12 }}>
        Anyone whose dates overlap the check window is excused — they won&apos;t be named for
        &ldquo;no time logged&rdquo;. One person per line:<br />
        <code style={{ color: 'var(--text2)', fontFamily: 'var(--mono)' }}>email, start-date, end-date, reason</code>
        {' '}— dates as <code style={{ color: 'var(--text2)', fontFamily: 'var(--mono)' }}>YYYY-MM-DD</code>. Example:<br />
        <code style={{ color: 'var(--text2)', fontFamily: 'var(--mono)' }}>shreya@usaindiacfo.com, 2026-08-11, 2026-08-15, approved leave</code>
      </div>
      <textarea
        id="leave-ta" value={text} onChange={(e) => setText(e.target.value)}
        placeholder="email, 2026-08-11, 2026-08-15, approved leave"
        style={{
          width: '100%', minHeight: 160, background: 'var(--bg)', border: '1px solid var(--border)',
          borderRadius: 'var(--radius)', color: 'var(--text)', fontFamily: 'var(--mono)',
          fontSize: 12, padding: 10, boxSizing: 'border-box',
        }}
      />
      <div id="leave-msg" style={{ fontSize: 12, color: 'var(--yellow)', minHeight: 18, margin: '8px 0' }}>{msg}</div>
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save leave list'}</button>
      </div>
    </Overlay>
  );
}
