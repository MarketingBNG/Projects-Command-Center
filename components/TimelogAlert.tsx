'use client';

// ── v27.37: "you haven't logged time" alert ──────────────────────────────────
// The ask, verbatim: "if they dont log there should be an alert on their portal and
// it should reflect me also." Two renders from one dataset:
//   • every user sees their OWN missing-log warning
//   • partners and controllers additionally see who across the roster is missing
//
// THE INVARIANT that makes the second one fair: the partner list contains exactly the
// people who are each seeing their own banner. Nobody is named who has not already
// been told themselves, in the same words, for the same dates. That is why there is no
// "under 10 hours" list — it was in an earlier draft, and it was the one thing the
// partner could see that the person could not. It also isn't what was asked for: "if
// they dont log" is a binary, not a productivity threshold.
//
// WORDING IS LOAD-BEARING. The data supports exactly one sentence: "no Zoho time
// entries matched this person for these dates." It does NOT support "did not work."
// Approved leave, public holidays, part-time hours and mid-week joiners are all
// invisible here, so the copy stays at what is known and the reader is told to check
// before acting. The decision lives in lib/timelog.ts; this file only draws it.

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { FADE, when } from '@/lib/motion';
import { buildTimelogAlert, TIMELOG_COPY, type TimelogStatus } from '@/lib/timelog';
import type { CurrentUser } from '@/lib/types';

const wrap = (border: string): React.CSSProperties => ({
  background: 'var(--gl-card)', border: '1px solid var(--gl-line)', borderLeft: `3px solid ${border}`,
  borderRadius: 'var(--radius2)', padding: '12px 16px', marginBottom: 16,
  fontSize: 13, color: 'var(--gl-sub)', lineHeight: 1.6,
});

const inlineBtn: React.CSSProperties = {
  background: 'none', border: '1px solid var(--gl-line)', borderRadius: 6,
  padding: '2px 8px', color: 'var(--gl-sub)', cursor: 'pointer', fontSize: 12,
};

export default function TimelogAlert({ user, onManageLeave }: { user: CurrentUser; onManageLeave: () => void }) {
  const [status, setStatus] = useState<TimelogStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const still = useReducedMotion();

  // Two things that look like one. `busy` drives the button (disabled + "Rechecking…"),
  // and the ref is the re-entrancy guard. They were the same useState before, which
  // forced `busy` into load's dependency array — so load was rebuilt on every flip of
  // it, and the guard was reading a value from a closure that only happened to be fresh
  // because of that rebuild. A ref is read at call time, so the guard is correct and
  // load can be genuinely stable. Same split AppShell uses for the sweep (inFlight).
  const inFlight = useRef(false);

  const load = useCallback(async (force?: boolean) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const r = await fetch('/api/timelogs/week?days=7' + (force ? '&refresh=1' : ''), { headers: { Accept: 'application/json' } });
      // Clear on failure. Holding the last-good payload means a signed-out or expired
      // session keeps rendering someone's name from a stale read — and on a shared
      // machine, to the wrong person entirely.
      if (!r.ok) { setStatus(null); return; }
      const d = await r.json();
      // Never render an incomplete sweep. A truncated read under-reports hours and
      // would accuse people of not logging when they did — which is exactly what the
      // first live run of this endpoint did before the window bug was found.
      setStatus(d.complete ? d : null);
      if (!d.complete) console.warn('[timelog] sweep incomplete — alert suppressed');
    } catch (e) {
      setStatus(null);
      console.warn('[timelog] status unavailable:', (e as Error).message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, []);

  // No suppression needed now that `load` is stable. The old version carried an
  // eslint-disable comment INSIDE the effect body, so it applied to the wrong line and
  // suppressed nothing — the warning it was meant to hide was live the whole time.
  // An IIFE with a cancel flag rather than a bare `load()`. The setState inside lands
  // after an await, but the banner can outlive the fetch when a view changes, and the
  // effect body must not appear to set state synchronously.
  useEffect(() => {
    let alive = true;
    (async () => { if (alive) await load(); })();
    return () => { alive = false; };
  }, [load]);

  const full = user.role === 'partner' || user.role === 'controller';
  const a = buildTimelogAlert(status, user.email, full);

  const leaveBtn = <button style={inlineBtn} onClick={onManageLeave}>{TIMELOG_COPY.leaveButton}</button>;

  // These three arrive LATE — /api/timelogs/week is a network round trip, and on a cold
  // cache a sweep behind it — so they land on a view somebody is already reading. A
  // crossfade on FADE is the whole treatment: no travel, no height animation. Height
  // was tried and is wrong here, because "Rechecking…" swaps one of these blocks for
  // another of a different length and an opening box under the reader's cursor is worse
  // than a shifted one. Fading is enough to say new information appeared.
  //
  // One AnimatePresence over all three, so the partner list replacing the all-clear
  // line (or the reverse, after leave is recorded) crossfades instead of cutting.
  return (
    <AnimatePresence initial={false}>
      {a.mine && (
        <motion.div
          key="mine"
          data-volatile
          style={wrap('var(--gl-orange)')}
          initial={still ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={when(still, FADE)}
        >
          <b style={{ color: 'var(--gl-ink)' }}>{TIMELOG_COPY.mineTitle(a.mine.range)}</b><br />
          {TIMELOG_COPY.mineBody}{' '}
          {/* "I just logged it" — forces a rebuild past the 6h cache. Without this,
              someone who logs at 09:30 keeps reading an accusation until the cache
              expires, with no recourse. */}
          <button style={inlineBtn} disabled={busy} onClick={() => load(true)}>
            {busy ? 'Rechecking…' : TIMELOG_COPY.mineButton}
          </button>
          {a.mine.asOf && (
            <div style={{ fontSize: 11, color: 'var(--gl-sub)', marginTop: 6 }}>
              {TIMELOG_COPY.mineAsOf(a.mine.asOf)}
            </div>
          )}
        </motion.div>
      )}

      {a.missing && (
        <motion.div
          key="missing"
          data-volatile
          style={wrap('var(--gl-red)')}
          initial={still ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={when(still, FADE)}
        >
          <b style={{ color: 'var(--gl-ink)' }}>{TIMELOG_COPY.missingTitle(a.missing.range)}</b><br />
          <span style={{ color: 'var(--gl-red)' }}>{TIMELOG_COPY.missingCount(a.missing.people.length)}</span>{' '}
          {a.missing.people.join(', ')}
          <div style={{ fontSize: 11, color: 'var(--gl-sub)', marginTop: 6 }}>
            {TIMELOG_COPY.missingBody}{leaveBtn}{TIMELOG_COPY.missingBodyAfter}
            {a.missing.asOf && TIMELOG_COPY.missingAsOf(a.missing.asOf)}
            {a.missing.notAssessed.length > 0 && (
              <><br />{TIMELOG_COPY.notAssessed(a.missing.notAssessed)}</>
            )}
          </div>
        </motion.div>
      )}

      {a.allClear && (
        // Nobody missing — no alarm, but partners still need a way in to record leave
        // BEFORE someone is wrongly flagged. One quiet line, not a banner.
        <motion.div
          key="allclear"
          style={{ fontSize: 11.5, color: 'var(--gl-sub)', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}
          initial={still ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={when(still, FADE)}
        >
          <span>{TIMELOG_COPY.allClear(a.allClear.range)}</span> {leaveBtn}
          {a.allClear.notAssessed.length > 0 && (
            <span style={{ opacity: .8 }}>· not assessed: {a.allClear.notAssessed.map((n) => n.name).join(', ')}</span>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
