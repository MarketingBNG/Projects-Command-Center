'use client';

// The running timer, client side. Port of loadRunningTimer / setRunningTimer /
// startTimerForTaskId / stopTimer (public/index.html:5241-5296, v29.0).
//
// THE SERVER OWNS THE RUNNING BLOCK. On mount we ask it what is running rather than
// trusting anything local, so a refresh, a second tab, or moving from laptop to phone
// picks the same timer back up. Nothing about a running timer is stored in the browser.
//
// The clock is corrected against the server's. Every response carries `now`, and elapsed
// time is rendered from (server now + local tick) rather than the device's own clock: a
// laptop eleven minutes fast would otherwise display eleven minutes of work nobody did,
// and this store is meant to become billing input.
//
// The 1s interval is display only — it never writes. And it only exists while something
// is running, because a timer that ticks against nothing is a wakeup every second for
// the life of the tab.

import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import { useToast } from '@/components/Toast';
import type { Task } from '@/lib/types';

export interface RunningBlock {
  id: string;
  taskId: string | null;
  taskName: string | null;
  startMs: number;
}

interface TimerApi {
  running: RunningBlock | null;
  /** Elapsed ms on the running block, server-corrected. 0 when nothing runs. */
  elapsedMs: number;
  busy: boolean;
  start: (t: Task) => Promise<void>;
  stop: () => Promise<void>;
}

const Ctx = createContext<TimerApi>({
  running: null, elapsedMs: 0, busy: false,
  start: async () => {}, stop: async () => {},
});

export function useTimer() { return useContext(Ctx); }

/** hh:mm:ss. Padded so the banner does not reflow every time a digit is added. */
export function fmtElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}

export function TimerProvider({ children }: { children: React.ReactNode }) {
  const toast = useToast();
  const [running, setRunning] = useState<RunningBlock | null>(null);
  const [busy, setBusy] = useState(false);
  /** server now − local now. Added to every elapsed calculation. */
  const skew = useRef(0);
  // ELAPSED IS STATE, WRITTEN BY THE TICKER — it used to be derived in a useMemo as
  // `Date.now() + skew.current - running.startMs`, with `tick` in the dependency list
  // "purely to recompute this every second" and an eslint-disable to allow it. That render
  // broke two rules at once and both flags were fair: it read a clock during render
  // (react-hooks/purity) and it read a ref during render (react-hooks/refs), which is
  // exactly the pattern that makes a render non-idempotent.
  //
  // Both reads are legitimate inside the interval callback below, so the value is computed
  // there and stored. The seed comes from adopt(), which already knows the server's clock —
  // so a page reload over a running timer shows the true elapsed time on the FIRST frame
  // rather than 0:00 for a second, which the old code got right and this must not lose.
  const [elapsedRaw, setElapsedRaw] = useState(0);

  const adopt = useCallback((block: RunningBlock | null, serverNow?: number) => {
    if (typeof serverNow === 'number') skew.current = serverNow - Date.now();
    const live = block && block.startMs ? block : null;
    setRunning(live);
    // Seeded from the SERVER's clock when it gave us one, so the first painted frame is
    // already correct. Falls back to the local clock plus the skew we last measured.
    if (live) {
      setElapsedRaw(typeof serverNow === 'number'
        ? serverNow - live.startMs
        : Date.now() + skew.current - live.startMs);
    }
  }, []);

  // Ask the server what is running, once, on mount. A failure is silent: not knowing
  // about a timer is a missing banner, and an error toast on page load for something
  // nobody clicked is noise.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await fetch('/api/timer', { cache: 'no-store' });
        if (!r.ok) return;
        const j = await r.json();
        if (alive && j?.ok) adopt(j.running, j.now);
      } catch { /* offline, or no session — the banner simply stays absent */ }
    })();
    return () => { alive = false; };
  }, [adopt]);

  // Only ticks while something runs — a timer that ticks against nothing is a wakeup a
  // second for no reason. setState inside an interval callback is not a synchronous
  // setState in the effect body, which is the distinction the rule draws.
  useEffect(() => {
    if (!running) return;
    const h = setInterval(
      () => setElapsedRaw(Date.now() + skew.current - running.startMs), 1000);
    return () => clearInterval(h);
  }, [running]);

  const post = useCallback(async (body: Record<string, unknown>) => {
    const r = await fetch('/api/timer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify(body),
    });
    return { ok: r.ok, json: await r.json().catch(() => ({})) };
  }, []);

  const start = useCallback(async (t: Task) => {
    // In-flight lock. Two quick taps would otherwise be two starts; the database would
    // survive it (one open block is a constraint, not a hope) but the person would get a
    // confusing "another timer won" for their own second tap.
    if (busy) return;
    setBusy(true);
    try {
      const { json } = await post({
        action: 'start',
        taskId: String(t.zohoTaskId),
        taskName: t.name || '',
        projectId: t.zohoProjectId || '',
        account: t.account || '',
      });
      if (json?.ok) {
        adopt(json.running, json.now);
        toast(json.raced ? '▶ A timer was already running — showing that one' : '▶ Timer started');
      } else {
        toast(json?.message || 'Could not start the timer', 'error');
      }
    } catch {
      toast('Could not start the timer — check your connection', 'error');
    } finally {
      setBusy(false);
    }
  }, [busy, post, adopt, toast]);

  const stop = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { json } = await post({ action: 'stop' });
      if (json?.ok) { adopt(null, json.now); toast('⏹ Timer stopped — saved'); }
      else toast(json?.message || 'Could not stop the timer', 'error');
    } catch {
      toast('Could not stop the timer — check your connection', 'error');
    } finally {
      setBusy(false);
    }
  }, [busy, post, adopt, toast]);

  // Derived, so a stopped timer reads 0 without anything having to write it: `running`
  // going null is already the fact, and storing a second copy of it is how the two drift.
  const elapsedMs = running ? elapsedRaw : 0;

  const value = useMemo<TimerApi>(
    () => ({ running, elapsedMs, busy, start, stop }),
    [running, elapsedMs, busy, start, stop],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
