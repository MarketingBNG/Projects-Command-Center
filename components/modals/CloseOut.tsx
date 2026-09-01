'use client';

// The day close-out. Port of openCloseOut / setOutcome / setPlan / updateCoCapacity /
// submitCloseOut (public/index.html:5325-5410, v29.1).
//
// Two questions, one submit: what happened to today's tracked work (done / carried /
// blocked), and how long tomorrow's tasks are expected to take. It is one dialog because
// they are one habit — reviewing the day is what makes the next day's estimate honest,
// and splitting them into two screens is how the second one stops being filled in.
//
// Reads /api/day for today's blocks rather than deriving them from the board: the board
// knows which tasks exist, but only the timer store knows which ones were actually
// worked, and for how long.
//
// Nothing here reaches Zoho. Phase 3.

import { useCallback, useEffect, useMemo, useState } from 'react';
import Overlay from './Overlay';
import { useToast } from '@/components/Toast';
import { DAILY_CAPACITY_HOURS, estHoursForEmail } from '@/lib/capacity';
import { fmtMinutes, MAX_PLAN_MINUTES, OUTCOMES } from '@/lib/timer';
import { isTomorrow } from '@/lib/format';
import type { Task } from '@/lib/types';

/** The IST calendar date `offsetDays` from now, independent of the browser's zone. */
export function istDateIso(offsetDays = 0): string {
  const d = new Date(Date.now() + 5.5 * 3600000 + offsetDays * 86400000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

type Outcome = 'done' | 'carry' | 'blocked';
const OUTCOME_LABEL: Record<Outcome, string> = {
  done: '✓ Done', carry: '→ Carry', blocked: '✕ Blocked',
};
const OUTCOME_ON: Record<Outcome, string> = {
  done: 'border-[var(--gl-green)] bg-[var(--gl-green)] text-white',
  carry: 'border-[var(--gl-acc)] bg-[var(--gl-pill-bg)] text-[var(--gl-pill-fg)]',
  blocked: 'border-[var(--gl-red)] bg-[var(--gl-red)] text-white',
};

interface DayRow { taskId: string; name: string; minutes: number; outcome: string }

export default function CloseOut({
  show, onClose, own, email,
}: {
  show: boolean;
  onClose: () => void;
  /** The viewer's own tasks — tomorrow's are the ones planned here. */
  own: Task[];
  email: string;
}) {
  const toast = useToast();
  const today = istDateIso(0);
  const tomorrow = istDateIso(1);

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rows, setRows] = useState<DayRow[]>([]);
  const [loggedMinutes, setLoggedMinutes] = useState(0);
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [plan, setPlan] = useState<Record<string, number>>({});

  const tomorrowTasks = useMemo(() => own.filter((t) => isTomorrow(t.dueDate)), [own]);

  // Reload every time it opens. A close-out looked at yesterday's numbers is worse than
  // no close-out, and the dialog is unmounted while closed so there is nothing stale to
  // keep — but the timer may well have run since it was last opened.
  // The two flags are set during render on the open transition; only the fetch stays in
  // the effect. Setting them in the effect body meant one render of the reopened dialog
  // showed the PREVIOUS close-out's numbers with no loading state, which on a screen that
  // asks "did you do this today" is a genuinely misleading frame.
  const [wasShown, setWasShown] = useState(show);
  if (show !== wasShown) {
    setWasShown(show);
    if (show) { setLoading(true); setLoadError(null); }
  }

  useEffect(() => {
    if (!show) return;
    let alive = true;
    (async () => {
      try {
        const r = await fetch(`/api/day?date=${today}`, { cache: 'no-store' });
        const j = await r.json().catch(() => ({}));
        if (!alive) return;
        if (!j?.ok) {
          // Said plainly rather than shown as an empty day: "no time logged today" and
          // "we could not read today" are opposite facts, and guessing between them is
          // how someone closes out a day that never got saved.
          setLoadError(j?.message || 'Could not load today’s tracked time.');
          setRows([]); setLoggedMinutes(0);
          return;
        }
        // One row per task, not per block: someone switching back and forth all morning
        // has six blocks on one task and needs to answer for it once.
        const byTask: Record<string, DayRow> = {};
        for (const b of (j.blocks || []) as Record<string, unknown>[]) {
          const k = String(b.taskId || '—');
          if (!byTask[k]) {
            byTask[k] = { taskId: k, name: String(b.taskName || 'Task'), minutes: 0, outcome: '' };
          }
          byTask[k].minutes += Number(b.minutes || 0);
          if (b.outcome) byTask[k].outcome = String(b.outcome);
        }
        const list = Object.values(byTask);
        setRows(list);
        setLoggedMinutes(Number(j.loggedMinutes || 0));
        // An outcome already recorded stays selected, so re-opening the dialog shows what
        // was said last time instead of asking again from blank.
        const pre: Record<string, Outcome> = {};
        for (const r2 of list) {
          if (OUTCOMES.has(r2.outcome)) pre[r2.taskId] = r2.outcome as Outcome;
        }
        setOutcomes(pre);
      } catch {
        if (alive) setLoadError('Could not load today’s tracked time — check your connection.');
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [show, today]);

  // Tomorrow's inputs start at whatever estimate Zoho already holds for this person, so
  // the common case is confirming a number rather than typing one.
  // The plan seed is DERIVED — one estimate per tomorrow-task, from the roster's standard
  // times — so it is computed during render rather than written into state by an effect.
  // `planSeedKey` makes it re-seed exactly when the dialog opens or the task set changes,
  // which is what the effect's dependency array was expressing.
  const planSeedKey = `${show}:${email}:${tomorrowTasks.map((t) => t.zohoTaskId).join(',')}`;
  const [seededFor, setSeededFor] = useState<string | null>(null);
  if (show && planSeedKey !== seededFor) {
    setSeededFor(planSeedKey);
    const seed: Record<string, number> = {};
    for (const t of tomorrowTasks) {
      seed[t.zohoTaskId] = Math.round(estHoursForEmail(t, email) * 60);
    }
    setPlan(seed);
  }

  const capMin = DAILY_CAPACITY_HOURS * 60;
  const planned = Object.values(plan).reduce((s, m) => s + (m || 0), 0);
  const over = planned > capMin;
  const unallocated = Math.max(0, capMin - loggedMinutes);

  const submit = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await fetch('/api/day', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          date: today,
          outcomes: Object.entries(outcomes).map(([taskId, outcome]) => ({ taskId, outcome })),
          planDate: tomorrow,
          plan: tomorrowTasks.map((t) => ({
            taskId: String(t.zohoTaskId),
            taskName: t.name || '',
            etMinutes: plan[t.zohoTaskId] || 0,
          })),
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (j?.ok) { toast('🌙 Day closed out — saved'); onClose(); }
      else toast(j?.message || 'Could not save the close-out', 'error');
    } catch {
      toast('Could not save — check your connection', 'error');
    } finally {
      setBusy(false);
    }
  }, [busy, today, tomorrow, outcomes, plan, tomorrowTasks, toast, onClose]);

  return (
    <Overlay id="closeout-modal" show={show} onClose={onClose} width={560}
      title={`🌙 Close out — ${today}`}>
      <div className="max-h-[60vh] overflow-y-auto">
        <div className="mb-2.5 flex flex-wrap items-center gap-2 text-xs font-bold
          uppercase tracking-[0.05em] text-[var(--gl-sub)]">
          Today · <span className="normal-case">{fmtMinutes(loggedMinutes)}</span> logged ·{' '}
          <span className="font-semibold normal-case text-[var(--gl-orange)]">
            {fmtMinutes(unallocated)} unallocated
          </span>
        </div>

        {loading ? (
          <div className="py-2.5 text-[13px] text-[var(--gl-sub)]">Loading today’s time…</div>
        ) : loadError ? (
          <div className="py-2.5 text-[13px] text-[var(--gl-red)]">{loadError}</div>
        ) : rows.length === 0 ? (
          <div className="py-2.5 text-[13px] text-[var(--gl-sub)]">No time logged today.</div>
        ) : rows.map((r) => (
          <div key={r.taskId} className="flex items-center gap-2.5 border-b
            border-[var(--gl-line)] py-2">
            <div className="min-w-0 flex-1">
              <div className="overflow-hidden text-ellipsis whitespace-nowrap
                text-[13px] text-[var(--gl-ink)]">{r.name}</div>
              <div className="text-[11px] text-[var(--gl-sub)]">{fmtMinutes(r.minutes)} logged</div>
            </div>
            <div className="flex shrink-0 gap-1">
              {(['done', 'carry', 'blocked'] as Outcome[]).map((o) => (
                <button
                  key={o}
                  type="button"
                  aria-pressed={outcomes[r.taskId] === o}
                  onClick={() => setOutcomes((prev) => ({ ...prev, [r.taskId]: o }))}
                  className={`rounded-md border px-2 py-[3px] text-[11px] font-semibold ${
                    outcomes[r.taskId] === o
                      ? OUTCOME_ON[o]
                      : 'border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur text-[var(--gl-sub)]'}`}
                >
                  {OUTCOME_LABEL[o]}
                </button>
              ))}
            </div>
          </div>
        ))}

        <div className="mb-2.5 mt-4 flex flex-wrap items-center gap-2 text-xs font-bold
          uppercase tracking-[0.05em] text-[var(--gl-sub)]">
          Tomorrow — commit your hours
          {/* The bar is the point of this section: a plan that adds up to eleven hours is
              not a plan, and it has to be visible while the numbers are being typed. */}
          <span className="inline-block h-1.5 w-20 overflow-hidden rounded-[3px]
            bg-[var(--gl-line)] align-middle">
            <span
              className={`block h-full ${over ? 'bg-[var(--gl-red)]' : 'bg-[var(--gl-green)]'}`}
              style={{ width: `${Math.min(100, Math.round((planned / capMin) * 100))}%` }}
            />
          </span>
          <b className={`normal-case ${over ? 'text-[var(--gl-red)]' : ''}`}>{fmtMinutes(planned)}</b>
          <span className="normal-case">/ {DAILY_CAPACITY_HOURS}h</span>
        </div>

        {tomorrowTasks.length === 0 ? (
          <div className="py-2.5 text-[13px] text-[var(--gl-sub)]">
            Nothing scheduled for tomorrow yet — add dates in Zoho, or leave this blank.
          </div>
        ) : tomorrowTasks.map((t) => (
          <div key={t.zohoTaskId} className="flex items-center gap-2.5 border-b
            border-[var(--gl-line)] py-2">
            <div className="min-w-0 flex-1">
              <div className="overflow-hidden text-ellipsis whitespace-nowrap
                text-[13px] text-[var(--gl-ink)]">{t.account || t.name}</div>
              <div className="overflow-hidden text-ellipsis whitespace-nowrap
                text-[11px] text-[var(--gl-sub)]">
                {t.account ? t.name : (t.project || '')}
              </div>
            </div>
            <label className="shrink-0 text-[11px] text-[var(--gl-sub)]">
              <input
                type="number" min={0} max={MAX_PLAN_MINUTES} step={15}
                value={plan[t.zohoTaskId] ?? 0}
                onChange={(e) => setPlan((prev) => ({
                  ...prev,
                  // Clamped here as well as on the server: the input's own max attribute
                  // is advisory, and a typed 99999 should not silently become a day.
                  [t.zohoTaskId]: Math.max(0, Math.min(MAX_PLAN_MINUTES, parseInt(e.target.value, 10) || 0)),
                }))}
                className="mr-1 w-16 rounded-md border border-[var(--gl-line)]
                  bg-[var(--gl-card)] gl-blur px-1.5 py-1 text-xs text-[var(--gl-ink)]"
                aria-label={`Minutes planned for ${t.name}`}
              />
              min
            </label>
          </div>
        ))}
      </div>

      <div className="mt-3.5 flex justify-end gap-2 border-t border-[var(--gl-line)] pt-3.5">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" onClick={submit} disabled={busy}>
          {busy ? 'Saving…' : 'Submit'}
        </button>
      </div>
    </Overlay>
  );
}
