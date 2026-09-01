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
import { STATUS_TONE, duePillFor } from '@/components/ui/glass';
import { useNowMinute } from '@/lib/use-now';
import { motion, useReducedMotion } from 'motion/react';
import { MOVE, when } from '@/lib/motion';
import { decodeEntities, normStat, progColor, statLabel } from '@/lib/format';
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
  onSave: (patch: { progress: number; description: string; dueDate: string }) => void;
  onToggleUrgent: (task: Task) => void;
}) {
  const still = useReducedMotion();
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('open');
  const [notes, setNotes] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [commentsError, setCommentsError] = useState<string | null>(null);
  // The live re-read of THIS task (see /api/task/[id]). The board is served from a
  // sweep that can be ~45 min old, which is fine for a list and not fine for the record
  // someone is about to save over.
  const [live, setLive] = useState<{ status: string; progress: number; due: string; owner: string } | null>(null);
  const [liveNote, setLiveNote] = useState<string | null>(null);

  // ── THE FORM RESETS DURING RENDER, NOT IN AN EFFECT ─────────────────────────
  // All eight of these setState calls used to sit at the top of the effect below, keyed on
  // the task. That is the shape React's set-state-in-effect rule exists to catch, and here
  // it had teeth: opening task B while task A was on screen rendered ONCE with A's
  // progress, notes and due date still in the inputs, and corrected them a render later.
  // On a panel whose Save button writes those exact fields to Zoho, a frame showing the
  // previous task's values in an editable form is the worst possible flicker.
  //
  // Setting state during render is React's documented answer for resetting state when a
  // prop changes: the in-progress render is discarded and restarted with the new values
  // before anything commits, so the panel is never painted holding the wrong task's data.
  // `shownId` is what makes it fire once per task rather than every render.
  const taskId = task?.zohoTaskId ?? null;
  const [shownId, setShownId] = useState<string | null>(taskId);
  if (taskId !== shownId) {
    setShownId(taskId);
    setProgress(task?.progress || 0);
    setStatus(String(task?.status || 'open'));
    setNotes(task?.description || '');
    // The portal hands dates back as MM-DD-YYYY; <input type="date"> only speaks ISO.
    setDueDate(task ? toIsoDate(task.dueDate) : '');
    setComments(null);
    // Derivable from the task itself, so it is decided here rather than in the effect.
    // A task with no Zoho ids can never have comments, and saying so is not a fetch
    // result — the effect below now only reports what the NETWORK said.
    setCommentsError(task && (!task.zohoTaskId || !task.zohoProjectId)
      ? 'Save task to Zoho first' : null);
    setLive(null);
    setLiveNote(null);
  }

  // The effect keeps only the NETWORK work. Its setState calls all happen inside .then/
  // .catch, after an await, which is not what the rule objects to — and they genuinely
  // cannot be done during render.
  useEffect(() => {
    if (!task) return;
    if (!task.zohoTaskId || !task.zohoProjectId) return;   // reported above, during render
    let cancelled = false;
    fetch(`/api/zoho/portal/${process.env.NEXT_PUBLIC_ZOHO_PORTAL || 'bngadvisorsprivateltd'}/projects/${task.zohoProjectId}/tasks/${task.zohoTaskId}/comments/`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => { if (!cancelled) setComments(d?.comments || []); })
      .catch(() => { if (!cancelled) setCommentsError('Could not load comments'); });

    // Re-read this one task from Zoho. Deliberately NOT applied to the form inputs: the
    // panel's fields are what the user is about to write, and moving them under the
    // cursor mid-edit is how someone saves a value they never chose. The live answer is
    // SHOWN instead, next to the stale one, and adopting it is a click.
    fetch(`/api/task/${encodeURIComponent(task.zohoTaskId)}?project=${encodeURIComponent(task.zohoProjectId)}`,
      { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => {
        if (cancelled) return;
        if (d?.onRoster === false) {
          setLiveNote('No longer assigned to anyone on the roster — reassigned in Zoho.');
          return;
        }
        const t = d?.task;
        if (!t) return;
        setLive({
          status: String(t.st || ''),
          progress: Number(t.pc ?? 0),
          due: String(t.due || ''),
          owner: decodeEntities(t.on),   // live read, so not covered by fromSwept
        });
      })
      // Silent on failure, by design. The cached record is still perfectly usable and a
      // red banner over a working panel would train people to ignore banners.
      .catch(() => { /* keep the cached copy */ });

    return () => { cancelled = true; };
  }, [task]);

  // ABOVE the early return: a hook after a conditional return is called in a different
  // order on the render where `task` is null, which is what rules-of-hooks catches.
  const now = useNowMinute();

  // The closed state must still render the element with its id and WITHOUT .open:
  // AppShell's poll guard asks document.getElementById('detail-panel')?.classList
  // .contains('open'), so removing the node entirely would make "is a panel open?"
  // permanently false and let the 30s refresh redraw the board under the flyout.
  if (!task) return <div id="detail-panel" className="hidden" />;

  // canWrite, not the old canWriteTask. That helper claimed a member could edit their
  // own task, which the server has never permitted — so these inputs rendered enabled
  // for a member and the save 403'd. Members are read-only here, as the hierarchy says.
  const canEdit = canWrite(user.role);
  // For the header subline. From the shared minute clock, not Date.now() in the body -
  // see lib/use-now.ts.
  const headDue = duePillFor(task, now);
  const zohoUrl = safeZohoUrl(task.zohoUrl);
  const crm = safeZohoUrl(crmUrl);
  const isUrgent = String(task.priority || '').toLowerCase() === 'high';

  // `service` and `engPartner` are real fields on Task now, populated by the project
  // join in AppShell. They used to be reached through an inline
  // `task as Task & { service?: string }` cast here and again in MemberTaskBox — two
  // casts asserting a shape the type did not have, so nothing checked either one.
  // What the live read disagrees with, if anything. Compared against the CACHED record
  // (task.*), not against the form inputs — the question being answered is "has Zoho
  // moved since the sweep", not "have I typed something".
  //
  // Due dates are compared as ISO days. The cached record and the live one can spell the
  // same day differently (the sweep stores Zoho's timestamp, the panel's input is
  // date-only), and a format difference rendered as a change would cry wolf on every
  // task with a due date.
  const drift = live ? [
    live.status && live.status !== (task.zohoStatus || '')
      ? { l: 'Status', was: statLabel(String(task.status)), now: live.status } : null,
    live.progress !== (task.progress || 0)
      ? { l: 'Progress', was: `${task.progress || 0}%`, now: `${live.progress}%` } : null,
    toIsoDate(live.due) !== toIsoDate(task.dueDate)
      ? { l: 'Due', was: toIsoDate(task.dueDate) || 'none', now: toIsoDate(live.due) || 'none' } : null,
    live.owner && live.owner !== (task.ownerName || '')
      ? { l: 'Assignee', was: task.ownerName || 'none', now: live.owner } : null,
  ].filter(Boolean) as { l: string; was: string; now: string }[] : [];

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
    // Animated with motion, and deliberately NOT converted to a shadcn Sheet.
    //
    // A Sheet is an overlay: it would float over the board and dim it. This panel is a
    // flex sibling that PUSHES the content, which is the behaviour the app is built
    // around — you keep reading the list while editing a task, and the board reflows
    // rather than disappearing behind a scrim. Two things also depend on this element
    // existing in the layout, not in a portal: AppShell asks
    // document.getElementById('detail-panel')?.classList.contains('open') to decide
    // whether to pause the 30s refresh, and Shortcuts.tsx treats the same state as an
    // overlay so single-key shortcuts stop reaching the board.
    //
    // So: width + x, from 0 to 400. Animating width alone would reflow the board on
    // every frame; x alone would slide it in over the content it is supposed to be
    // making room for. Together the content moves once, smoothly, and lands where the
    // static layout would have put it.
    <motion.div
      id="detail-panel"
      // A FLOATING CARD, not a flush-edged column. The prototype detaches the flyout
      // from the viewport edge and gives it the same 24px radius and shadow as the rail,
      // so it reads as a thing laid over the page rather than a second pane bolted to it.
      // The margins are the prototype's: tight to the content on the left, generous on
      // the right so the shadow has somewhere to fall.
      className="open my-1 mb-6 ml-2 mr-7 flex flex-col overflow-hidden rounded-[24px]
        border border-[var(--gl-line)] bg-[var(--gl-card)] shadow-[var(--gl-shadow)] gl-blur"
      initial={still ? false : { width: 0, x: 24, opacity: 0 }}
      animate={{ width: 400, minWidth: 400, x: 0, opacity: 1 }}
      transition={when(still, MOVE)}
    >
      <div className="flex items-start gap-2.5 border-b border-[var(--gl-line)] px-5 pb-3.5 pt-[18px]">
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold leading-[1.4] text-[var(--gl-ink)]" id="dp-title">
            {task.name || 'Task'}
          </div>
          {/* Client and due date, in the header. Both were buried in the meta grid
              below; they are the two facts that say WHICH task this is, so they belong
              beside its name rather than four tiles down. */}
          <div className="mt-[3px] truncate text-[12px] text-[var(--gl-sub)]">
            {[task.account, headDue.text].filter(Boolean).join(' · ')}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close the task details"
          className="grid size-11 shrink-0 cursor-pointer appearance-none place-items-center
            rounded-full border-0 bg-transparent p-0 text-[var(--gl-sub)]
            hover:bg-[var(--gl-soft)] hover:text-[var(--gl-ink)]"
        >
          <span aria-hidden className="grid size-[30px] place-items-center rounded-full
            border border-[var(--gl-line)] text-[12px]">✕</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-5 pb-2 pt-[18px]">
        {/* Zoho has moved since the last sweep. Shown, never auto-applied — see the
            note in the effect above. */}
        {drift.length > 0 && (
          <div className="mb-[14px] rounded-[6px] border border-[var(--gl-amber)] bg-[var(--gl-amber)]/10 px-[12px] py-[10px]">
            <div className="mb-[6px] text-[11px] font-semibold uppercase tracking-wide text-[var(--gl-amber)]">
              Changed in Zoho since this board loaded
            </div>
            {drift.map((d) => (
              <div key={d.l} className="text-[12px] leading-[1.6] text-[var(--gl-sub)]">
                {d.l}: <span className="line-through opacity-60">{d.was}</span>{' '}
                <span className="font-semibold text-[var(--gl-ink)]">{d.now}</span>
              </div>
            ))}
            {canEdit && (
              <button
                type="button"
                className="mt-[8px] text-[11px] font-semibold text-[var(--gl-link)] underline"
                onClick={() => {
                  if (live) {
                    setProgress(live.progress);
                    // normStat, NOT live.status. The select's options are slugs
                    // ('inprogress'); live.status is Zoho's display name ('In
                    // Progress'). Assigning the display name matches no option, so the
                    // select renders blank and Save writes a status the portal has never
                    // heard of.
                    setStatus(normStat(live.status));
                    setDueDate(toIsoDate(live.due));
                  }
                }}
              >
                Use the current values
              </button>
            )}
          </div>
        )}
        {liveNote && (
          <div className="mb-[14px] rounded-[6px] border border-[var(--gl-line)] px-[12px] py-[10px]
            text-[12px] leading-[1.5] text-[var(--gl-sub)]">
            {liveNote}
          </div>
        )}
        <div className="mb-[18px]">
          <DpH4>Details</DpH4>
          <div className="grid grid-cols-2 gap-2" id="dp-meta">
            {/* Read-only, and now LOOKS read-only. These six tiles were drawn with
                `border border-[var(--gl-line)] bg-[var(--gl-soft)]` — byte-for-byte the
                styling of #dp-due and #dp-notes, the two fields in this panel that
                genuinely are editable. Six text labels wearing a text input's clothes
                invite a click that does nothing. Same tokens, different shape: no
                border, a flat inset panel and a rule down the left, so the editable
                fields below are the only bordered boxes in the flyout. */}
            {meta.map((i) => (
              <div key={i.l} className="min-w-0 rounded-r-xl border-l-2
                border-[var(--gl-line2)] bg-[var(--gl-soft)] px-3 py-2">
                <div className="mb-0.5 text-[12px] text-[var(--gl-sub)]">{i.l}</div>
                <div className="text-[13px] font-medium text-[var(--gl-ink)]">
                  {i.link
                    ? <a href={i.link} target="_blank" rel="noopener noreferrer" className="text-[var(--gl-link)] no-underline">{i.v} ↗</a>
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
            type="date" className="w-full rounded-xl border border-[var(--gl-line2)] bg-[var(--gl-soft)] px-3 py-2.5 text-[13px] text-[var(--gl-ink)] focus:border-[var(--gl-acc)] focus:outline-none" id="dp-due" value={dueDate} disabled={!canEdit}
            onChange={(e) => setDueDate(e.target.value)}
          />
          {!dueDate && (
            <div style={{ fontSize: 11, color: 'var(--gl-sub)', marginTop: 4 }}>
              No due date — this task sits in the board&apos;s No Date column.
            </div>
          )}
        </div>

        <div className="mb-[18px]">
          <DpH4>Progress</DpH4>
          {/* The slider's track and thumb are drawn in app/globals.css, not here.
              accent-color — which is what this used, and what the legacy
              `.prog-edit input[type=range]` rule used before it — is not sufficient
              against a pale accent: the browser picks the unfilled track itself and
              contrasts it against the accent, which turned the whole bar near-black on
              the light theme. See the note on the rule. */}
          <div className="flex items-center gap-3 rounded-xl border
            border-[var(--gl-line2)] bg-[var(--gl-soft)] px-3.5 py-2.5">
            <input
              type="range" id="dp-slider" min={0} max={100} step={5}
              className="flex-1"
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

        {/* READ-ONLY, for everyone, including a partner — and that is the fix, not an
            oversight. This select was editable and Save never sent it: saveDetail in
            AppShell.tsx takes the value and puts nothing on the wire, because Zoho's
            `custom_status` parameter wants the portal's status ID and this app only
            holds the slug. The old changeStatus() that sent the NAME was removed for
            exactly that reason — it returned 200, wrote nothing, and toasted "Status
            updated". Leaving the control enabled reinstated that lie one layer up: pick
            "Blocked", press Sync, read "Saved to Zoho", and the portal still says Open.
            An affordance is a promise, so this shows the current status and says where to
            change it.

            WHAT RE-ENABLING IT NEEDS, probed 24 Aug 2026 so nobody repeats the hunt:
              * The list is PORTAL-level, not per-project, and lives at
                  GET /api/v3/portal/{portalId}/tasks/statuses          -> 200
                It returns 22 rows of { id, name, STATUSID, STATUSNAME, value }. One
                fetch serves the whole app, so it caches like /api/projects/meta rather
                than costing a call per task. Every per-project spelling 404s:
                /projects/{pid}/tasks/customstatus, /projects/{pid}/taskstatus,
                /projects/{pid}/statuses, /portal/{p}/settings/taskstatus and the v1
                /restapi/.../customstatus/ forms were all tried and all return
                URL_RULE_NOT_CONFIGURED.
              * That list does NOT carry is_closed_type — only the status object ON a
                task does. So it cannot tell an open status from a closed one, and a
                dropdown built from it alone would happily offer "Cancelled" next to
                "Open" with nothing marking which one closes the task.
              * The write parameter is `custom_status=<id>`. STILL UNVERIFIED: confirming
                it needs a real status change and revert on a live task, because writing
                the SAME value back cannot distinguish "accepted" from "silently
                ignored" — which is precisely the bug this control had. Do not wire the
                dropdown until that write is probed, or the silent no-op returns. */}
        <div className="mb-[18px]">
          <DpH4>Status</DpH4>
          {/* NOT a disabled <select>, which is what this was. A disabled dropdown is a
              control that looks operable, cannot be focused, and announces nothing — and
              here it never was a control: the note above explains that the write is
              unverified and the field is deliberately read-only. So it renders as what it
              actually is, a value, and the sentence below says where to change it.
              statLabel is the shared spelling of these five, not a second copy. */}
          {/* A PILL, not a bordered box. The bordered box was the shape of the two
              fields above it that genuinely are editable, and this one is deliberately
              read-only - see the note above. The pill matches the status chips on every
              task row instead, which is what it actually is. */}
          <div
            id="dp-status"
            className="inline-flex items-center gap-2 rounded-full bg-[var(--gl-soft)]
              px-3.5 py-[7px] text-[12.5px] font-medium text-[var(--gl-sub)]"
          >
            <span className="size-2 rounded-full" style={{ background: STATUS_TONE[status] ?? 'var(--gl-mut)' }} />
            {statLabel(status)}
          </div>
          <div className="mt-1 text-[12px] leading-[1.5] text-[var(--gl-sub)]">
            Status is read-only here — change it in Zoho Projects (↗ Open in Zoho). This
            portal has fifteen statuses and Zoho identifies them by id, not by name.
          </div>
        </div>

        <div className="mb-[18px]">
          <DpH4>Notes</DpH4>
          <textarea
            className="w-full rounded-xl border border-[var(--gl-line2)] bg-[var(--gl-soft)] px-3 py-2.5 text-[13px] text-[var(--gl-ink)] focus:border-[var(--gl-acc)] focus:outline-none min-h-[70px] resize-y" id="dp-notes" value={notes} disabled={!canEdit}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className="mb-[18px]">
          <DpH4>Comments <span id="dp-cmt-count">{comments ? comments.length : '…'}</span></DpH4>
          <div id="dp-comments">
            {commentsError
              ? <div style={{ fontSize: 12, color: 'var(--gl-sub)' }}>{commentsError}</div>
              : comments === null
                ? <div style={{ fontSize: 12, color: 'var(--gl-sub)' }}>Loading…</div>
                : comments.length
                  ? comments.map((c, i) => (
                      <div key={i} className="mb-1.5 rounded-[var(--radius)] border border-[var(--gl-line)] bg-[var(--gl-soft)] p-2.5">
                        <div className="mb-0.5 text-[11px] font-semibold text-[var(--gl-link)]">{c.added_by || c.author || '?'}</div>
                        <div className="text-[12px] leading-[1.5] text-[var(--gl-sub)]">{c.content || c.notes || ''}</div>
                        <div className="mt-0.5 text-[10px] text-[var(--gl-sub)]">{c.created_time || ''}</div>
                      </div>
                    ))
                  : <div style={{ fontSize: 12, color: 'var(--gl-sub)' }}>No comments yet</div>}
          </div>
        </div>

        {/* v27.54: is this task moving, or dead? Comments + a last-change anchor +
            (partners only) edits made through this dashboard. */}
        <div className="mb-[18px]">
          <DpH4>Activity</DpH4>
          <Timeline user={user} task={task} comments={comments} />
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-t border-[var(--gl-line)] px-[18px] py-3.5" id="dp-actions">
        {/* Greyed-out inputs with no explanation read as a bug. Say why, and point at
            the place the person genuinely can act — they have their own Zoho login and
            their own rights there; it is only this dashboard that is a viewer. */}
        {!canEdit && (
          <div style={{ fontSize: 11, color: 'var(--gl-sub)', lineHeight: 1.5, width: '100%' }}>
            Read-only view. Update this task in Zoho Projects — use ↗ Open in Zoho.
          </div>
        )}
        {canEdit && task.zohoTaskId && (
          <ActionButton look="primary" onClick={() => onSave({ progress, description: notes, dueDate })}>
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
    </motion.div>
  );
}

/** .dp-sec h4 — the small uppercase heading above each section of the flyout. */
function DpH4({ children }: { children: React.ReactNode }) {
  return (
    <h4 className="mb-2 text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--gl-sub)]">
      {children}
    </h4>
  );
}
