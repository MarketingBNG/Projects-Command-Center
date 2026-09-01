'use client';

// Ports of openTaskModal (index.html:4246-4290) and the leave editor (:3218-3280).
// The flag modal that used to live here is gone — see the note below.
//
// Both go through the shared Overlay, which is shadcn's Dialog dressed in the app's
// own tokens. The backdrop blur and the card are unchanged; Escape-to-close, focus
// trapping and scroll lock are new. See components/modals/Overlay.tsx.

import { useEffect, useMemo, useState } from 'react';
import { useToast } from '../Toast';
import Overlay from './Overlay';
import { Field, ControlInput, TextField, TextAreaField, SelectField } from '@/components/ui/field';
import { ActionButton, ModalActions } from '@/components/ui/action';
import type { ProjectMetaRow } from '@/lib/types';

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
  show, projects, prefill, onClose, onSubmit,
}: {
  show: boolean;
  /** /api/projects/meta, already in memory in AppShell. */
  projects: Record<string, ProjectMetaRow>;
  /** Seed values when a leader opens this from a member's request (v27.69). */
  prefill?: { name?: string; due?: string } | null;
  onClose: () => void;
  onSubmit: (t: NewTask) => Promise<void>;
}) {
  const [form, setForm] = useState<NewTask>({ name: '', due: '', priority: '', description: '' });
  const [busy, setBusy] = useState(false);
  const [projQuery, setProjQuery] = useState('');
  const toast = useToast();

  // Adjusted during render on the open transition, not synced by an effect. Two things
  // changed to make that possible:
  //
  //   * The DEFAULT DUE DATE moved to the caller. This used to read
  //     `new Date().toISOString()` here, with a comment explaining it had to stay in an
  //     effect because it "would differ between passes" — which is precisely the impurity
  //     react-hooks/purity flags. AppShell now stamps today's IST date into `prefill` in
  //     the click handler that opens this dialog, where reading a clock is entirely
  //     legitimate. So the seed is a pure function of props.
  //   * `prefill` is still read only on the open transition, so re-seeding cannot
  //     overwrite what the leader has typed. That was the reason for the eslint-disable on
  //     the old dependency array; the guard is now structural rather than suppressed.
  const [wasShown, setWasShown] = useState(show);
  if (show !== wasShown) {
    setWasShown(show);
    if (show) {
      setForm({
        name: prefill?.name || '',
        due: prefill?.due || '',
        priority: '', description: '',
      });
      setProjQuery('');
    }
  }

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
    <Overlay id="task-modal" show={show} onClose={onClose} title="Create New Task">
      <div id="task-modal-body">
        <TextAreaField label="Task name" rows={2} value={form.name}
          onChange={(e) => set('name', e.target.value)} placeholder="Describe the task…" />

        {/* ── Project ──────────────────────────────────────────────────────────
            Search-first, not a <select>: the portal holds ~4,672 projects and a
            dropdown of that length is unusable. Nothing is pre-selected and nothing
            is guessed — putting a task in the wrong client's project is worse than
            asking. */}
        <Field label={<>Project {chosen ? '' : <span className="text-[var(--gl-red)]">*</span>}</>}>
          {chosen ? (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px',
              background: 'var(--gl-card)', border: '1px solid var(--gl-line)', borderRadius: 'var(--radius)',
            }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12, color: 'var(--gl-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {chosen.n}
                </div>
                <div style={{ fontSize: 11, color: 'var(--gl-sub)' }}>
                  {chosen.c || 'no client on record'}{chosen.a ? ' · archived' : ''}
                </div>
              </div>
              <ActionButton className="px-[9px] py-[3px] text-[11px]"
                onClick={() => { set('projectId', ''); setProjQuery(''); }}>Change</ActionButton>
            </div>
          ) : (
            <>
              <ControlInput
                type="text" value={projQuery} onChange={(e) => setProjQuery(e.target.value)}
                placeholder="Search by client or project name…"
              />
              {projQuery.trim() && (
                <div style={{
                  marginTop: 6, maxHeight: 168, overflowY: 'auto',
                  border: '1px solid var(--gl-line)', borderRadius: 'var(--radius)', background: 'var(--gl-card)',
                }}>
                  {matches.length === 0 ? (
                    <div style={{ padding: '8px 10px', fontSize: 12, color: 'var(--gl-sub)' }}>
                      No project matches that. Try the client name.
                    </div>
                  ) : (
                    <>
                      {matches.slice(0, PICKER_LIMIT).map(({ id, row }) => (
                        <div
                          key={id}
                          onClick={() => setForm((f) => ({ ...f, projectId: id }))}
                          style={{ padding: '6px 10px', cursor: 'pointer', borderBottom: '1px solid var(--gl-line)' }}
                        >
                          <div style={{ fontSize: 12, color: 'var(--gl-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {row.n}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--gl-sub)' }}>
                            {row.c || 'no client on record'}{row.a ? ' · archived' : ''}
                          </div>
                        </div>
                      ))}
                      {/* Stated, never silent. A truncated list that looks complete is
                          how someone picks the wrong project. */}
                      {matches.length > PICKER_LIMIT && (
                        <div style={{ padding: '6px 10px', fontSize: 11, color: 'var(--gl-sub)' }}>
                          {matches.length - PICKER_LIMIT} more match — keep typing to narrow it.
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
              {!Object.keys(projects).length && (
                <div style={{ marginTop: 6, fontSize: 11, color: 'var(--gl-amber)' }}>
                  The project list has not loaded yet. Give it a moment, or reload.
                </div>
              )}
            </>
          )}
        </Field>

        <TextField label="Due date" type="date" value={form.due}
          onChange={(e) => set('due', e.target.value)} />
        <SelectField
          label="Priority"
          value={form.priority}
          onChange={(v) => set('priority', v)}
          options={[
            { value: '', label: 'None' },
            { value: 'High', label: 'High' },
            { value: 'Medium', label: 'Medium' },
            { value: 'Low', label: 'Low' },
          ]}
        />
        <TextAreaField label="Description" rows={2} value={form.description}
          onChange={(e) => set('description', e.target.value)} placeholder="Optional context…" />
        <div style={{ fontSize: 11, color: 'var(--gl-sub)', lineHeight: 1.5 }}>
          The task is created unassigned. Reassignment is disabled dashboard-wide
          (it would strip the other owners off a co-owned task), so pick the owner in
          Zoho Projects.
        </div>
      </div>
      <ModalActions>
        <ActionButton onClick={onClose}>Cancel</ActionButton>
        <ActionButton look="primary" disabled={busy} onClick={submit}>
          {busy ? 'Saving…' : 'Create Task'}
        </ActionButton>
      </ModalActions>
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

  // Adjusted during render when `show` flips, not synced by an effect. Radix unmounts the
  // dialog's CONTENT on close but this component stays mounted holding the state, which is
  // why a reset was needed at all — and doing it in an effect meant the first render of a
  // reopened dialog showed the previous session's values. See the longer note in
  // components/SavedViews.tsx.
  const [leaveWasShown, setLeaveWasShown] = useState(show);
  if (show !== leaveWasShown) {
    setLeaveWasShown(show);
    if (show) setMsg('');
  }

  useEffect(() => {
    if (!show) return;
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
    <Overlay id="leave-modal" show={show} onClose={onClose} width={560} title="🌴 Leave list">
      <div style={{ fontSize: 12, color: 'var(--gl-sub)', lineHeight: 1.6, marginBottom: 12 }}>
        Anyone whose dates overlap the check window is excused — they won&apos;t be named for
        &ldquo;no time logged&rdquo;. One person per line:<br />
        <code style={{ color: 'var(--gl-sub)', fontFamily: 'var(--mono)' }}>email, start-date, end-date, reason</code>
        {' '}— dates as <code style={{ color: 'var(--gl-sub)', fontFamily: 'var(--mono)' }}>YYYY-MM-DD</code>. Example:<br />
        <code style={{ color: 'var(--gl-sub)', fontFamily: 'var(--mono)' }}>shreya@usaindiacfo.com, 2026-08-11, 2026-08-15, approved leave</code>
      </div>
      <textarea
        id="leave-ta" value={text} onChange={(e) => setText(e.target.value)}
        placeholder="email, 2026-08-11, 2026-08-15, approved leave"
        style={{
          width: '100%', minHeight: 160, background: 'var(--gl-canvas)', border: '1px solid var(--gl-line)',
          borderRadius: 'var(--radius)', color: 'var(--gl-ink)', fontFamily: 'var(--mono)',
          fontSize: 12, padding: 10, boxSizing: 'border-box',
        }}
      />
      <div id="leave-msg" style={{ fontSize: 12, color: 'var(--gl-amber)', minHeight: 18, margin: '8px 0' }}>{msg}</div>
      <ModalActions>
        <ActionButton onClick={onClose}>Cancel</ActionButton>
        <ActionButton look="primary" disabled={busy} onClick={save}>
          {busy ? 'Saving…' : 'Save leave list'}
        </ActionButton>
      </ModalActions>
    </Overlay>
  );
}
