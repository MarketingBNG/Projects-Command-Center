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
}

/**
 * How long a supervising client waits between checks while the server's chain has it.
 *
 * The chain is BEST-EFFORT and measurably so: watched against production on 27 Aug 2026
 * with hop receipts in place, hops 1-4 were confirmed and hop 5 never left the invocation
 * that owed it, twice over, leaving the sweep parked at page 114. Four or five hops and a
 * silence is the usual shape.
 *
 * So a supervising client does not hand the sweep over and walk away, and it does not sit
 * on it either. Once a minute it asks for a chunk: while the chain is alive the server
 * answers 202 (the lock is held) and this costs nothing, and the moment the chain drops a
 * hop the lock is free, the call takes a chunk itself, and the server chains on from there.
 *
 * 60s is chosen against the browser rather than the server: a hidden tab's timers are
 * throttled to roughly one a minute, so this is the shortest cadence that behaves the same
 * whether or not anyone is looking at the board. It is also why supervising is nothing like
 * the old 20s driving loop, which needed the tab in front to keep time.
 */
const SUPERVISE_POLL_MS = 60_000;

/**
 * Runs the sweep to completion, reporting progress as it goes.
 * Safe to call when a sweep is already running — it will wait for the other one.
 *
 * `handOff` SUPERVISES THE SERVER'S CHAIN INSTEAD OF DRIVING THE SWEEP. The route continues
 * itself for privileged callers (see continueSweep in app/api/roster-tasks/route.ts), so
 * while that is working there is nothing for this client to do but check in — and driving
 * would be worse than checking in, because the 20s chunk pauses below need the tab in the
 * FOREGROUND: a hidden tab's timers are throttled to roughly one a minute, which is how an
 * 8h-stale board took two and a quarter hours to refresh on 27 Aug 2026.
 *
 * It does not, however, LEAVE. The chain drops about one hop in five (see
 * SUPERVISE_POLL_MS), so a client that walks away on chaining:true is a client that
 * abandons the refresh two chunks later. It waits a minute and asks again, which costs
 * nothing while the chain is alive and takes over the moment it is not.
 *
 * Opt-in rather than the default, because the two callers want different things. The
 * self-heal has a usable board on screen and only needs the refresh to happen. The
 * missing-index path has nothing to show and a person watching IndexBuilding, so it keeps
 * driving at full speed and keeps reporting progress — a progress bar that stops moving
 * for a minute at a time reads as broken.
 */
export async function runSweep(
  onProgress: (p: SweepProgress) => void,
  signal?: AbortSignal,
  handOff = false,
): Promise<SweepResult> {
  let found = 0;
  let lockWaits = 0;
  /**
   * The lowest snapshot age any response has reported, and the ONLY reliable way this
   * client can tell that a full sweep landed.
   *
   * ready:true only comes back to whoever runs the FINAL chunk, and under supervision that
   * is usually the server's chain rather than us. Once it completes, ?sweep=1 does not
   * report the finished snapshot — it starts a brand new sweep from page 1. So a loop that
   * waits for its own ready:true never sees one and sweeps for ever: observed against
   * production on 27 Aug 2026, page 153, then page 17, then round again.
   *
   * A snapshot's age only ever GROWS while a sweep runs, so an age that drops is a new
   * snapshot and nothing else. It does not matter who built it, which is exactly the
   * property needed here. warm-index.yml's recovery drive tests the same fact the same way.
   */
  let minAge = Infinity;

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
      // The same fresh-snapshot test as below, applied on the branch where we are WAITING.
      // This response carries snapshotAgeMin too, and noticing here is what avoids the
      // stray sweep: spot it now and we simply stop, spot it on the next 200 and we have
      // already started a new sweep from page 1 to find out.
      const waitAge: number | null = typeof d?.snapshotAgeMin === 'number' ? d.snapshotAgeMin : null;
      if (waitAge !== null) {
        if (waitAge < minAge - 1) {
          onProgress({ chunk, found, waiting: false, message: 'Index ready.' });
          return { ok: true };
        }
        minAge = Math.min(minAge, waitAge);
      }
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

    // SOMEONE ELSE FINISHED IT. See minAge — an age that falls is a fresh snapshot, and
    // continuing would only start sweeping again from page 1. Checked before everything
    // below so neither a lock wait nor a chunk can be spent on a sweep that is already done.
    const age: number | null = typeof d.snapshotAgeMin === 'number' ? d.snapshotAgeMin : null;
    if (age !== null) {
      if (age < minAge - 1) {
        onProgress({ chunk, found, waiting: false, message: 'Index ready.' });
        return { ok: true };
      }
      minAge = Math.min(minAge, age);
    }

    // A chunk that scanned nothing did not advance the cursor. Say so and stop rather
    // than looping — "chunk done" on a zero-progress chunk is a success message for a
    // failure, which is the bug the server-side stall reporting was added to catch.
    if (d.stalled) {
      return { ok: false, error: d.message || 'The index build stopped making progress.' };
    }

    // THE SERVER HAS IT — SUPERVISE, DO NOT DRIVE, AND DO NOT LEAVE.
    //
    // This returned {handedOff:true} for one afternoon, on the reasoning that a chain the
    // server is carrying needs nothing from us. Then hop receipts showed the chain losing
    // roughly one hop in five, which turned handing off into abandoning: the board stopped
    // driving, the chain died two chunks later, and nothing finished the sweep until a
    // scheduled run happened to land. Trusting the chain is what made that a regression
    // rather than an improvement.
    //
    // Checking here, before the 20s pause, is still the point of the flag — that pause is
    // the part that needs a foreground tab. We just wait a minute instead of leaving.
    if (handOff && d.chaining) {
      onProgress({
        chunk, found: d.rosterTasksSoFar ?? found, waiting: true,
        message: 'The server is finishing the refresh.',
      });
      await sleep(SUPERVISE_POLL_MS, signal);
      // Does not count as a chunk: the next call is a check, and while the chain is alive it
      // will be answered 202 without doing any work. Left counting, a healthy chain would
      // exhaust MAX_CHUNKS on checks alone and report a failure for a sweep that was fine.
      chunk--;
      continue;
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
