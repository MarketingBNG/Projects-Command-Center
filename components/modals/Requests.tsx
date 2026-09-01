'use client';

// The member task-request queue, both halves. Port of submitRequestTask /
// openRequestsModal / renderRequestsList / createFromRequest / dismissRequest
// (public/index.html:4883-4956, v27.69 QA M3).
//
// Why it exists: members are read-only in Zoho, so the old "Request a Task" button
// opened the real Add-Task form and every save died with a 403 and a misleading error.
// An affordance that can only fail is worse than no affordance. Now a member's request
// goes to a server-side queue and a leader turns it into a real task, which they ARE
// authorised to do.
//
// The requester is taken from the SESSION on the server, never from the body here, so
// nobody can file a request as someone else.

import { useEffect, useState } from 'react';
import { useToast } from '../Toast';
import Overlay from './Overlay';
import { TextField, TextAreaField, SelectField } from '@/components/ui/field';
import { ActionButton, ModalActions } from '@/components/ui/action';
import { fmtDate } from '@/lib/format';

export interface TaskRequestRow {
  id: string;
  ts: string;
  requester: { email: string | null; name: string | null; team: string | null };
  name: string;
  due: string;
  priority: string;
  notes: string;
}

/** Members: ask a leader for a task. Never touches Zoho. */
export function RequestTaskModal({ show, onClose }: { show: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ name: '', due: '', priority: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  // Adjusted during render when `show` flips, not synced by an effect. Radix unmounts the
  // dialog's CONTENT on close but this component stays mounted holding the state, which is
  // why a reset was needed at all — and doing it in an effect meant the first render of a
  // reopened dialog showed the previous session's values. See the longer note in
  // components/SavedViews.tsx.
  const [wasShown, setWasShown] = useState(show);
  if (show !== wasShown) {
    setWasShown(show);
    if (show) setForm({ name: '', due: '', priority: '', notes: '' });
  }

  const submit = async () => {
    if (!form.name.trim()) { toast('Task description is required', 'warn'); return; }
    setBusy(true);
    try {
      const r = await fetch('/api/task-request', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form),
      });
      const j = await r.json().catch(() => ({}));
      if (j.ok) { toast('Request sent to your team leader ✓', 'success'); onClose(); }
      else toast('Could not send request: ' + (j.message || j.error || 'please try again'), 'error');
    } catch (e) {
      toast('Could not send request: ' + (e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Overlay id="request-modal" show={show} onClose={onClose} title="Request a task">
      <div>
        <div style={{ fontSize: 11.5, color: 'var(--gl-sub)', marginBottom: 10, lineHeight: 1.5 }}>
          This goes to your team leader, who creates the real task in Zoho. Nothing is
          written to Zoho by this form.
        </div>
        <TextField label="What needs doing *" value={form.name} autoFocus
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          placeholder="Short description of the task" />
        <TextField label="Wanted by" type="date" value={form.due}
          onChange={(e) => setForm((f) => ({ ...f, due: e.target.value }))} />
        <SelectField
          label="Priority"
          value={form.priority}
          onChange={(v) => setForm((f) => ({ ...f, priority: v }))}
          options={[
            { value: '', label: '—' },
            { value: 'High', label: 'High' },
            { value: 'Medium', label: 'Medium' },
            { value: 'Low', label: 'Low' },
          ]}
        />
        <TextAreaField label="Notes" rows={2} value={form.notes}
          onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
          placeholder="Optional context…" />
      </div>
      <ModalActions>
        <ActionButton onClick={onClose}>Cancel</ActionButton>
        <ActionButton look="primary" disabled={busy} onClick={submit}>
          {busy ? 'Sending…' : 'Send request'}
        </ActionButton>
      </ModalActions>
    </Overlay>
  );
}

/** Leaders: review the queue and turn a request into a real task. */
export function RequestsModal({
  show, onClose, onCreate, onChanged,
}: {
  show: boolean;
  onClose: () => void;
  /** Opens the real Add-Task form seeded from this request. */
  onCreate: (rq: TaskRequestRow) => void;
  /** Fired after a dismiss so the sidebar badge can refresh. */
  onChanged: () => void;
}) {
  const [rows, setRows] = useState<TaskRequestRow[] | null>(null);

  const load = async () => {
    setRows(null);
    try {
      const r = await fetch('/api/task-request', { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      setRows(j.requests || []);
    } catch {
      setRows([]);
    }
  };

  // The load is async, so its setState lands after an await — but it needs a cancel flag
  // regardless: without one, a queue that arrives after the dialog closed writes to an
  // unmounted tree. The IIFE is also what keeps the call out of the effect body's
  // synchronous path.
  useEffect(() => {
    if (!show) return;
    let alive = true;
    (async () => { if (alive) await load(); })();
    return () => { alive = false; };
  }, [show]);

  const dismiss = async (id: string) => {
    try { await fetch('/api/task-request?id=' + encodeURIComponent(id), { method: 'DELETE' }); } catch { /* refreshed below either way */ }
    await load();
    onChanged();
  };

  return (
    <Overlay id="requests-modal" show={show} onClose={onClose} width={620}
      title="Task requests from your team">
      <div>
        {rows === null ? (
          <div style={{ padding: 16, color: 'var(--gl-sub)' }}>Loading…</div>
        ) : rows.length === 0 ? (
          // Deliberately tighter than the shared <Empty>: that one pads 50px vertically,
          // which inside a 620px modal pushes the footer actions off screen.
          <div className="px-2 py-6 text-center text-[var(--gl-sub)]">
            <div className="mb-2.5 text-[42px]">📥</div>
            <div className="mb-1.5 text-[15px] font-semibold text-[var(--gl-sub)]">No open requests</div>
            <div>When a team member requests a task, it appears here for you to turn into a real task.</div>
          </div>
        ) : (
          <div className="mb-3 flex max-h-[56vh] flex-col gap-2.5 overflow-y-auto">
            {rows.map((rq) => (
              <div key={rq.id} className="flex items-start justify-between gap-3
                rounded-[var(--radius)] border border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur px-3 py-2.5">
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-[var(--gl-ink)]">{rq.name}</div>
                  <div className="mt-0.5 text-[11.5px] text-[var(--gl-sub)]">
                    from <b>{rq.requester?.name || '—'}</b>
                    {rq.due ? ` · wants by ${fmtDate(rq.due)}` : ''}
                    {rq.priority ? ` · ${rq.priority}` : ''}
                  </div>
                  {rq.notes && (
                    <div className="mt-[5px] whitespace-pre-wrap text-[12px] text-[var(--gl-sub)]">
                      {rq.notes}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <ActionButton look="primary" onClick={() => onCreate(rq)}>Create task</ActionButton>
                  <ActionButton onClick={() => dismiss(rq.id)}>Dismiss</ActionButton>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <ModalActions>
        <ActionButton onClick={onClose}>Close</ActionButton>
      </ModalActions>
    </Overlay>
  );
}
