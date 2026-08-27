// Drives the portal sweep from the browser.
//
// WHY THE CLIENT DRIVES THIS. The sweep is ~5-7 chunks with a pause between them —
// roughly 15 minutes of wall clock — because Zoho allows 100 requests per endpoint per
// 2 minutes and a full pass is ~155 pages. No serverless function can hold that: the
// platform caps a single invocation well below it. So something outside the request
// has to carry the sequence, and the options were a scheduler or the client.
//
// The client won because a scheduler could not be relied on here (Vercel Hobby permits
// one cron a day, which cannot finish a multi-chunk sweep either) and because the
// client is the only party that actually knows whether anyone needs the data. An index
// rebuilt at 03:00 for nobody costs the same Zoho budget as one rebuilt when someone
// signs in.
//
// The server holds a lock (roster_sweep:lock), so several people signing in at once
// produce one sweep, not several. A client that loses the lock is told 202 and waits.

const CHUNK_PAUSE_MS = 20_000;   // between chunks; well inside Zoho's 2-min window
const LOCKED_RETRY_MS = 8_000;   // someone else is sweeping — poll for their result
// Hard stop. A chunk is bounded by a wall-clock budget rather than 25 pages (see
// CHUNK_BUDGET_MS in the route, 32s), so it covers ~10 pages on Vercel and a full
// 158-page sweep is ~18 passes, not ~7. 40 keeps better than 2x headroom for a slow day.
const MAX_CHUNKS = 40;
// Separate ceiling for the "someone else is sweeping" branch, which does NOT consume a
// chunk (see the 202 handler). Without one, `chunk--` made that branch a loop with no
// exit condition of its own: a lock the server never released — a wedged key, a chunk
// killed after taking it, a peer tab paused mid-sweep — left this polling every 8s for
// the life of the page, indefinitely, with the UI stuck on "Another session is building
// the index…". 60 waits is ~8 minutes, comfortably longer than a chunk plus the 120s
// lock TTL, and then it reports rather than hanging.
const MAX_LOCK_WAITS = 60;

export interface SweepProgress {
  /** 1-based chunk number this client has attempted. */
  chunk: number;
  /** Roster tasks accumulated so far, as last reported by the server. */
  found: number;
  /** True while waiting on another client's sweep. */
  waiting: boolean;
  message: string;
}

export interface SweepResult {
  ok: boolean;
  /** Set when the sweep could not finish; already human-readable. */
  error?: string;
  /**
   * True when the SERVER took the sequence over and this client stopped driving.
   *
   * ok is true in that case and the index is NOT ready yet — the caller should stop
   * waiting on the sweep and let its normal poll notice the new snapshot, rather than
   * treating the return as "done" and reading the index immediately.
   */
  handedOff?: boolean;
}

/**
 * Runs the sweep to completion, reporting progress as it goes.
 * Safe to call when a sweep is already running — it will wait for the other one.
 *
 * `handOff` STOPS DRIVING THE MOMENT THE SERVER SAYS IT WILL. The route continues itself
 * for privileged callers (see continueSweep in app/api/roster-tasks/route.ts), so once it
 * answers chaining:true there is nothing left for this client to do — and staying to
 * drive is actively worse than leaving, because the ~13 minutes of chunk pauses below need
 * the tab in the FOREGROUND: a background tab's timers are throttled to roughly one a
 * minute, which is how an 8h-stale board took two and a quarter hours to refresh on
 * 27 Aug 2026.
 *
 * It is opt-in rather than the default because the two callers want opposite things. The
 * self-heal has a usable board on screen and only needs the refresh to HAPPEN, so handing
 * off is strictly better. The missing-index path has nothing to show and a person watching
 * IndexBuilding, so it keeps driving and keeps reporting progress — the chain would finish
 * it either way, but a progress bar that stops moving reads as broken.
 */
export async function runSweep(
  onProgress: (p: SweepProgress) => void,
  signal?: AbortSignal,
  handOff = false,
): Promise<SweepResult> {
  let found = 0;
  let lockWaits = 0;

  for (let chunk = 1; chunk <= MAX_CHUNKS; chunk++) {
    if (signal?.aborted) return { ok: false, error: 'Cancelled.' };

    let r: Response;
    try {
      r = await fetch('/api/roster-tasks?sweep=1', { cache: 'no-store', signal });
    } catch (e) {
      if (signal?.aborted) return { ok: false, error: 'Cancelled.' };
      return { ok: false, error: `Network error while building the index: ${(e as Error).message}` };
    }

    // 202 — another client holds the lock. Not an error; wait and look again.
    if (r.status === 202) {
      const d = await r.json().catch(() => ({}));
      found = d?.progress?.found ?? found;
      if (++lockWaits > MAX_LOCK_WAITS) {
        return {
          ok: false,
          error: 'Another session has held the index build for several minutes without '
            + 'finishing. Wait for the scheduled sync, or check /api/health.',
        };
      }
      onProgress({ chunk, found, waiting: true, message: 'Another session is building the index…' });
      await sleep(LOCKED_RETRY_MS, signal);
      chunk--;   // that attempt did no work, so it does not count against MAX_CHUNKS
      continue;
    }

    const d = await r.json().catch(() => null);

    if (!r.ok && r.status !== 503) {
      return { ok: false, error: d?.message || d?.error || `Index build failed (HTTP ${r.status}).` };
    }
    if (!d) return { ok: false, error: 'The server returned something unreadable.' };

    if (d.ready || d.complete) {
      onProgress({ chunk, found: d.counts?.tasks ?? found, waiting: false, message: 'Index ready.' });
      return { ok: true };
    }

    // A chunk that scanned nothing did not advance the cursor. Say so and stop rather
    // than looping — "chunk done" on a zero-progress chunk is a success message for a
    // failure, which is the bug the server-side stall reporting was added to catch.
    if (d.stalled) {
      return { ok: false, error: d.message || 'The index build stopped making progress.' };
    }

    // HANDED OVER. Checked before the pause below, which is the whole point: the pause is
    // what needs a foreground tab, and there is no longer any reason to sit through it.
    if (handOff && d.chaining) {
      onProgress({
        chunk, found: d.rosterTasksSoFar ?? found, waiting: false,
        message: 'The server is finishing the refresh.',
      });
      return { ok: true, handedOff: true };
    }

    found = d.rosterTasksSoFar ?? found;
    onProgress({
      chunk, found, waiting: false,
      message: `Building task index — ${found.toLocaleString()} tasks so far…`,
    });

    await sleep(CHUNK_PAUSE_MS, signal);
  }

  return { ok: false, error: `The index did not finish after ${MAX_CHUNKS} passes. Check /api/health.` };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const id = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(id); resolve(); }, { once: true });
  });
}
