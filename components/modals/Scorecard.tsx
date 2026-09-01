'use client';

// The scorecard, and the escape hatch beside it. Port of openScorecard / scLoad / scExplain
// and friends (public/index.html, v30).
//
// FOUR HONESTY RULES ARE ENFORCED HERE, not merely intended. Each exists because the opposite
// behaviour would make the number a lie, and a performance number people can catch lying once
// is finished:
//
//   1. A null pillar renders "—" WITH a plain-English reason, and never as 0. "We could not
//      work this out" and "you scored nothing" are opposite statements.
//   2. The integrity score always shows its own arithmetic — which behaviours cost what, and
//      whether a category was capped. A score nobody can reconstruct is a score nobody accepts.
//   3. A FAILED flags fetch is never rendered as "no flags". A green all-clear that is really a
//      network error is a failure disguised as a clean result.
//   4. Forward-built baselines, excluded co-owned tasks, and flags carried over from an earlier
//      period are each disclosed, because each one makes a number mean something other than
//      what it appears to mean.
//
// The Explain flow is the point of the whole engine: an explained date change costs 1 instead
// of 8. The copy says so plainly, because a person who does not know that has no reason to use it.

import { useCallback, useEffect, useState } from 'react';
import Overlay from './Overlay';
import { useToast } from '@/components/Toast';

interface Pillars {
  integrityScore?: number | null;
  integrityBreakdown?: Record<string, number>;
  integrityCapped?: Record<string, { counted: number; uncapped: number }>;
  onTimePct?: number | null;
  efficiencyPct?: number | null;
  estimateAccuracyPct?: number | null;
  firstPassYieldPct?: number | null;
  timesheetCoveragePct?: number | null;
  planAdherencePct?: number | null;
  minutesLogged?: number;
  coverageExcludedReason?: string;
}

interface Meta {
  /** Why coverage is withheld — nobody tracking yet, or the person cannot log time. */
  coverage_excluded_reason?: string;
  closed_total?: number;
  standard_times_configured?: number;
  closed_shared?: number;
  with_standard_time?: number;
  baseline_missing?: number;
  baseline_observed_at_golive?: number;
  penalty_carried_from_earlier?: number;
  working_days?: number;
  zoho_identity_matched?: boolean;
}

interface Flag {
  id: string;
  ownerEmail: string;
  eventType: string;
  severity: string | null;
  oldValue: string | null;
  newValue: string | null;
  taskName: string;
  projectName: string;
  resolvedAt: string | null;
  reasonGivenAt: string | null;
}

/** Why a pillar has no number. Never "0", never blank. */
function whyNull(key: string, m: Meta): string {
  if (!m) return 'Not enough data yet.';
  if (key === 'efficiencyPct') {
    if (!m.standard_times_configured) return 'No standard times agreed yet — there is nothing to compare against.';
    if (m.closed_shared && !m.with_standard_time) return 'Shared tasks are left out (we only count your own hours on them).';
    return 'No finished task matched an agreed standard time.';
  }
  if (key === 'estimateAccuracyPct') return 'You have not estimated any of the tasks you finished.';
  if (key === 'onTimePct') return m.baseline_missing ? 'The tasks you finished had no due date to judge against.' : 'Nothing finished in this period.';
  if (key === 'firstPassYieldPct') return 'Nothing finished in this period.';
  if (key === 'effectivenessPct') return 'Needs both on-time and rework data.';
  if (key === 'timesheetCoveragePct') return m.coverage_excluded_reason || 'No working days in this period.';
  if (key === 'planAdherencePct') return 'You did not commit to any tasks in this period.';
  return 'Not enough data yet.';
}

/** Plain English for what pulled the integrity score down. */
const PENALTY_WORDS: Record<string, string> = {
  date_shift_no_reason: 'moved a date without saying why',
  date_shift_with_reason: 'moved a date (explained)',
  date_shift_repeat: 'moved the same date 3+ times',
  silent_overdue: 'went past due untouched',
  zero_log_close: 'closed with no time logged',
  retro_log: 'logged time more than a day late',
  unscheduled: 'left a new task with no dates',
  overrun_unflagged: 'went over estimate without flagging',
};

function integrityWhy(s: Pillars): string {
  const bd = s?.integrityBreakdown || {};
  const keys = Object.keys(bd);
  if (!keys.length) return 'Nothing counted against you in this period.';
  const capped = s?.integrityCapped || {};
  const parts = keys.sort((a, b) => bd[b] - bd[a])
    .map((k) => `${bd[k]} × ${PENALTY_WORDS[k] || k}${capped[k] ? ' (capped)' : ''}`);
  return parts.join(' · ')
    + (Object.keys(capped).length ? ' — capped so one issue cannot swamp the score.' : '');
}

const FLAG_LABELS: Record<string, string> = {
  date_shift: 'Date moved',
  silent_overdue: 'Overdue, untouched',
  unscheduled: 'No dates set',
  rework: 'Reopened after closing',
  zero_log_close: 'Closed with no time logged',
  retro_log: 'Time logged late',
  overrun: 'Over the estimate',
};

function PillarCard({ label, k, value, meta }: {
  label: string; k: keyof Pillars & string; value: number | null | undefined; meta: Meta;
}) {
  const na = value === null || value === undefined;
  return (
    <div className="rounded-[var(--radius2)] border border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur p-3">
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--gl-sub)]">
        {label}
      </div>
      {na ? (
        <>
          <div className="text-2xl font-bold text-[var(--gl-sub)]">—</div>
          <div className="mt-1 text-[11px] leading-snug text-[var(--gl-sub)]">{whyNull(k, meta)}</div>
        </>
      ) : (
        <div className="text-2xl font-bold text-[var(--gl-ink)]">{value}%</div>
      )}
    </div>
  );
}

export default function Scorecard({
  show, onClose, email, selfEmail,
}: {
  show: boolean;
  onClose: () => void;
  /** Whose scorecard. The server decides whether the viewer may see it. */
  email: string;
  selfEmail: string;
}) {
  const toast = useToast();
  const [days, setDays] = useState(7);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pillars, setPillars] = useState<Pillars>({});
  const [meta, setMeta] = useState<Meta>({});
  const [flags, setFlags] = useState<Flag[]>([]);
  // Tracked SEPARATELY from "no flags". Rendering an all-clear when the call failed is the one
  // thing this product must not do.
  const [flagsFailed, setFlagsFailed] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [explaining, setExplaining] = useState<string | null>(null);

  const target = (email || selfEmail || '').toLowerCase();
  const isMe = target === (selfEmail || '').toLowerCase();

  const load = useCallback(async () => {
    setLoading(true); setErr(null); setFlagsFailed(false);
    try {
      const [rs, rf] = await Promise.all([
        fetch(`/api/scorecard?email=${encodeURIComponent(target)}&days=${days}`, { cache: 'no-store' }),
        fetch('/api/integrity?days=30', { cache: 'no-store' }),
      ]);
      if (rs.ok) {
        const j = await rs.json();
        setPillars(j.scorecard || {});
        // The reason lives on the scorecard, but whyNull() reads meta — fold it in rather
        // than teaching every card about two objects.
        setMeta({ ...(j.meta || {}), coverage_excluded_reason: j.scorecard?.coverageExcludedReason });
      } else {
        const j = await rs.json().catch(() => ({}));
        setErr(j?.message || `HTTP ${rs.status}`);
      }
      if (rf.ok) {
        const j = await rf.json();
        setFlags((j.events || []).filter((e: Flag) => String(e.ownerEmail || '').toLowerCase() === target));
        setTruncated(!!j.truncated);
      } else {
        setFlagsFailed(true);
      }
    } catch {
      setErr('Could not reach the server.');
    } finally {
      setLoading(false);
    }
  }, [target, days]);

  // Adjusted during render when `show` flips, not synced by an effect. Radix unmounts the
  // dialog's CONTENT on close but this component stays mounted holding the state, which is
  // why a reset was needed at all — and doing it in an effect meant the first render of a
  // reopened dialog showed the previous session's values. See the longer note in
  // components/SavedViews.tsx.
  const [wasShown, setWasShown] = useState(show);
  if (show !== wasShown) {
    setWasShown(show);
    if (show) setExplaining(null);
  }

  useEffect(() => {
    if (!show) return;
    let alive = true;
    (async () => { if (alive) await load(); })();
    return () => { alive = false; };
  }, [show, load]);

  const open = flags.filter((e) => e.resolvedAt === null);
  const needsReason = (e: Flag) =>
    e.reasonGivenAt == null && (e.eventType === 'date_shift' || e.eventType === 'overrun');
  const needs = flags.filter(needsReason);

  // Shown only when they actually apply — a banner that is always there stops being read.
  const banners: string[] = [];
  if (meta.zoho_identity_matched === false) {
    banners.push('No Zoho tasks are recorded against this account in the period shown. If that is unexpected it is worth checking — otherwise there is nothing to do.');
  }
  if (meta.baseline_observed_at_golive) {
    banners.push(`${meta.baseline_observed_at_golive} of the ${meta.closed_total || 0} tasks finished had their due date recorded when tracking started, not when they were first planned — on-time for those is indicative only.`);
  }
  if (meta.closed_shared) {
    banners.push(`${meta.closed_shared} shared task${meta.closed_shared === 1 ? ' is' : 's are'} left out of Efficiency: the standard time covers the whole task but only your own hours are counted, so including them would flatter the number.`);
  }
  if (meta.penalty_carried_from_earlier) {
    banners.push(`${meta.penalty_carried_from_earlier} of the open flags started before this period. They keep counting until they are resolved — clearing them lifts the score.`);
  }
  // NOT a banner. The coverage CARD now carries this reason itself (see whyNull), so a banner
  // repeated it word for word — and two copies of the same sentence reads as two separate
  // problems. One statement, in the place the reader is already looking.


  return (
    <Overlay id="sc-modal" show={show} onClose={onClose} width={620} title="📊 Scorecard">
      {explaining ? (
        <ExplainForm
          eventId={explaining}
          onBack={() => setExplaining(null)}
          onSaved={() => { setExplaining(null); void load(); }}
          toast={toast}
        />
      ) : (
        <div className="max-h-[68vh] overflow-y-auto">
          <div className="mb-3 flex items-center gap-2 text-[13px] text-[var(--gl-sub)]">
            <span>{isMe ? 'You' : target}</span>
            <span className="ml-auto flex gap-1">
              {[7, 30, 90].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                    days === d
                      ? 'border-[var(--gl-acc)] bg-[var(--gl-pill-bg)] text-[var(--gl-pill-fg)]'
                      : 'border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur text-[var(--gl-sub)]'}`}
                >
                  {d}d
                </button>
              ))}
            </span>
          </div>

          {loading ? (
            <div className="py-4 text-[13px] text-[var(--gl-sub)]">Loading…</div>
          ) : err ? (
            <div className="py-4 text-[13px] text-[var(--gl-red)]">{err}</div>
          ) : (
            <>
              {/* The integrity score, with its own arithmetic beneath it. Not decoration:
                  a score whose derivation is hidden is a score nobody accepts. */}
              <div className="mb-2 rounded-[var(--radius2)] border border-[var(--gl-line)]
                bg-[var(--gl-card)] gl-blur p-3">
                <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.05em]
                  text-[var(--gl-sub)]">Integrity</div>
                <div className="text-3xl font-bold text-[var(--gl-ink)]">
                  {pillars.integrityScore ?? '—'}
                </div>
                <div className="mt-1 text-[11px] leading-snug text-[var(--gl-sub)]">
                  {integrityWhy(pillars)}
                </div>
              </div>

              <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2">
                <PillarCard label="On time" k="onTimePct" value={pillars.onTimePct} meta={meta} />
                <PillarCard label="Efficiency (vs standard)" k="efficiencyPct" value={pillars.efficiencyPct} meta={meta} />
                <PillarCard label="Estimate accuracy" k="estimateAccuracyPct" value={pillars.estimateAccuracyPct} meta={meta} />
                <PillarCard label="Finished without rework" k="firstPassYieldPct" value={pillars.firstPassYieldPct} meta={meta} />
                <PillarCard label="Time coverage" k="timesheetCoveragePct" value={pillars.timesheetCoveragePct} meta={meta} />
              </div>

              <div className="mt-3 text-[12px] text-[var(--gl-sub)]">
                Finished {meta.closed_total || 0} · {Math.round((pillars.minutesLogged || 0) / 6) / 10}h logged
                · {meta.working_days || 0} working days
              </div>

              {banners.map((b) => (
                <div key={b} className="mt-2 border-l-2 border-[var(--gl-acc)] bg-[var(--gl-card)] gl-blur
                  py-1.5 pl-2.5 text-[12px] leading-snug text-[var(--gl-sub)]">
                  {b}
                </div>
              ))}

              {needs.length > 0 && isMe && !flagsFailed && (
                <div className="mt-2 border-l-2 border-[var(--gl-acc)] bg-[var(--gl-card)] gl-blur py-1.5
                  pl-2.5 text-[12px] leading-snug text-[var(--gl-sub)]">
                  <b>{needs.length} date change{needs.length === 1 ? '' : 's'} need
                  {needs.length === 1 ? 's' : ''} a reason.</b>{' '}
                  Saying why costs almost nothing on your score — leaving it unexplained costs a lot more.
                </div>
              )}

              <div className="mb-2 mt-4 text-[12px] font-bold uppercase tracking-[0.05em]
                text-[var(--gl-sub)]">
                Open flags{truncated ? ' (showing the most recent)' : ''}
              </div>

              {open.length ? open.slice(0, 25).map((e) => (
                <div key={e.id} className="flex items-center gap-2 border-b border-[var(--gl-line)] py-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 overflow-hidden text-ellipsis
                      whitespace-nowrap text-[13px] text-[var(--gl-ink)]">
                      <span className={`shrink-0 rounded px-1.5 py-px text-[10px] font-bold ${
                        e.severity === 'breach' ? 'bg-[color-mix(in_oklab,var(--gl-red)_15%,transparent)] text-[var(--gl-red)]'
                          : e.severity === 'warn' ? 'bg-[color-mix(in_oklab,var(--gl-amber)_15%,transparent)] text-[var(--gl-amber)]'
                            : 'bg-[var(--gl-soft)] text-[var(--gl-sub)]'}`}>
                        {FLAG_LABELS[e.eventType] || e.eventType}
                      </span>
                      {e.taskName || 'Task'}
                    </div>
                    <div className="text-[11px] text-[var(--gl-sub)]">
                      {e.projectName || ''}
                      {e.eventType === 'date_shift' && e.oldValue ? ` · ${e.oldValue} → ${e.newValue || ''}` : ''}
                      {e.reasonGivenAt ? ' · explained ✓' : ''}
                    </div>
                  </div>
                  {needsReason(e) && isMe && (
                    <button type="button" className="btn shrink-0" onClick={() => setExplaining(e.id)}>
                      Explain
                    </button>
                  )}
                </div>
              )) : flagsFailed ? (
                // Rule 3, in the one place it matters.
                <div className="border-l-2 border-[var(--gl-orange)] bg-[var(--gl-card)] gl-blur py-1.5 pl-2.5
                  text-[12px] leading-snug text-[var(--gl-sub)]">
                  ⚠ The flags could not be loaded just now, so this list is incomplete. It does{' '}
                  <b>not</b> mean there are none — try again shortly.
                </div>
              ) : (
                <div className="py-2 text-[13px] text-[var(--gl-sub)]">No open flags.</div>
              )}

              <div className="mt-3 border-l-2 border-[var(--gl-line2)] bg-[var(--gl-card)] gl-blur py-1.5 pl-2.5
                text-[12px] text-[var(--gl-sub)]">
                A dash (—) means we could not work that number out yet. It is not a zero.
              </div>
            </>
          )}
        </div>
      )}
    </Overlay>
  );
}

/** The reason form. Two taps and optional text, because prose is what stops people answering. */
function ExplainForm({
  eventId, onBack, onSaved, toast,
}: {
  eventId: string;
  onBack: () => void;
  onSaved: () => void;
  toast: (m: string, k?: 'success' | 'error' | 'warn') => void;
}) {
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [code, setCode] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [codesFailed, setCodesFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await fetch('/api/integrity/reason', { cache: 'no-store' });
        const j = await r.json().catch(() => ({}));
        if (!alive) return;
        if (r.ok && j?.codes) setCodes(j.codes); else setCodesFailed(true);
      } catch { if (alive) setCodesFailed(true); }
    })();
    return () => { alive = false; };
  }, []);

  const save = async () => {
    if (busy) return;
    if (!code) { toast('Pick a reason first.', 'warn'); return; }
    // Mirrors the server rule. 'other' with nothing written is a dismissal, not a reason, and
    // the register exists to be answerable.
    if (code === 'other' && !text.trim()) { toast('Add a short note with "Other".', 'warn'); return; }
    setBusy(true);
    try {
      const r = await fetch('/api/integrity/reason', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId, reasonCode: code, reasonText: text }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j?.ok) { toast('Recorded.'); onSaved(); }
      else toast(j?.message || 'Could not save that.', 'error');
    } catch {
      toast('Could not reach the server.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="mb-2 text-[13px] font-semibold text-[var(--gl-ink)]">Why did this move?</div>
      {codesFailed ? (
        <div className="py-2 text-[13px] text-[var(--gl-red)]">Could not load the reasons.</div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(codes).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={code === k}
              onClick={() => setCode(k)}
              className={`rounded-md border px-2 py-1 text-[12px] font-semibold ${
                code === k
                  ? 'border-[var(--gl-acc)] bg-[var(--gl-pill-bg)] text-[var(--gl-pill-fg)]'
                  : 'border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur text-[var(--gl-sub)]'}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value.slice(0, 500))}
        placeholder="Anything worth adding (optional — required if you pick Other)"
        className="mt-2 h-20 w-full rounded-md border border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur
          p-2 text-[13px] text-[var(--gl-ink)]"
      />
      {/* The sentence that makes the mechanism work. Someone who does not know an explanation
          is cheaper than silence has no reason to type one. */}
      <div className="mt-2 border-l-2 border-[var(--gl-acc)] bg-[var(--gl-card)] gl-blur py-1.5 pl-2.5
        text-[12px] leading-snug text-[var(--gl-sub)]">
        An explained change is treated as honest re-planning. This is not a penalty — leaving it
        unexplained is what costs you.
      </div>
      <div className="mt-3 flex justify-end gap-2 border-t border-[var(--gl-line)] pt-3">
        <button type="button" className="btn" onClick={onBack}>Back</button>
        <button type="button" className="btn primary" onClick={save} disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}
