// THE fix for the rate limit and the frozen scope. Port of _worker.js:1410-1646.
//
// Why this exists. The browser scanned SEED_PROJECT_IDS (99 projects, frozen at the
// original import) one call each, per load, against a 100-request/2-minute endpoint
// ceiling. Consequences, all measured:
//   • RATE_LIMITED mid-scan, so every figure on screen was computed on a truncated
//     set — "showing partial results".
//   • Work belonging to the roster that sits in any of the other ~6,900 projects was
//     invisible, permanently.
//
// There is no cheaper route. Every filter this API advertises is silently ignored —
// owner, owner_id, assignee, owners, status, is_completed, my_tasks all return the
// identical unfiltered rows with HTTP 200. So: sweep the portal-level task list
// server-side, keep only tasks owned by the roster, and serve that from the store.
// The browser then makes ZERO Zoho calls and no rate limit is reachable from the UI.
//
// Resumable by design. A single sweep is ~158 pages, which would blow both the
// platform's execution budget and Zoho's rate window in one request. Each call advances
// as far as it can inside CHUNK_BUDGET_MS, stores a cursor, and returns; repeat until
// complete. The budget is wall-clock rather than a page count because the 60s platform
// limit is wall-clock — see the note on PAGES_PER_CHUNK.

import { after, NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import {
  LAST_DATA_OK_KEY, ROSTER_BUILT_KEY, ROSTER_TASKS_KEY, ZOHO_PORTAL_ID, ZOHO_V3_BASE,
} from '@/lib/cache';
import { conditional, isKeyedCaller } from '@/lib/http';
import { kvDelete, kvGet, kvLock, kvPut } from '@/lib/redis';
import { ALL_ROSTER, isFullAccess } from '@/lib/roles';
import type { CurrentUser } from '@/lib/types';
import { toSweptTask, type SweptTask } from '@/lib/swept-task';
import { getAccessToken, refreshAndPersist } from '@/lib/zoho';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// v3, not v2 (and v2, not v1 before it). The stored record gained fields — v2 added start
// date, subtask parentage, milestone/tasklist and actual hours; v3 adds completed_on and
// department for the integrity engine — and an older payload read as the current version
// would look complete while every new field was undefined. A half-right set is worse than
// one that is plainly absent, which this file has learned twice. A new key makes it
// impossible: the old value simply misses and the sweep rebuilds. ACC/CUR move with it for
// the same reason — a part-built v2 accumulator must not be resumed into a v3 sweep, or
// half the tasks carry a completion date and half do not, with nothing to say which.
const DATA_KEY = ROSTER_TASKS_KEY;
const ACC_KEY = 'roster_sweep:acc:v3';
// Just the completion time of the last FULL sweep, kept apart from the snapshot itself
// so a caller can ask "how fresh is the board" without pulling several megabytes of
// tasks to read one timestamp. Written only on complete:true — a part-built sweep must
// not be able to make the board look fresher than it is.
const BUILT_KEY = ROSTER_BUILT_KEY;
const CUR_KEY = 'roster_sweep:cursor:v3';
const LOCK_KEY = 'roster_sweep:lock';
/**
 * The hop receipt. A chained chunk stamps its own chain number here the moment it has the
 * lock and is about to do work, and the invocation that dispatched it waits to see that
 * stamp before it lets go. See continueSweep for why a fetch alone is not evidence.
 *
 * Short TTL: it is a handshake, not state. Nothing reads it after the hop is confirmed,
 * and a stale value must never be able to confirm a later hop — which is also why the
 * value is the chain NUMBER and not a flag.
 */
const HOP_KEY = 'roster_sweep:hop';
const HOP_TTL = 120;
// A CEILING, not a target. What actually ends a chunk is the time budget below.
//
// 25 pages was tuned on localhost, where a request may run as long as it likes. On
// Vercel it does not fit: measured 24 Aug 2026, 25 pages takes ~80s against a 60s
// platform limit, so every chunk was killed mid-flight with a 504 FUNCTION_INVOCATION
// _TIMEOUT. That is the worst possible failure here — the accumulator is only written
// AFTER the loop, so a killed chunk discards every page it just fetched, spends the
// Zoho rate budget for nothing, and leaves the lock held for its full 120s TTL. The
// sweep could never finish in production, and the board sat on "Building the task
// index" forever. It looked fine locally, which is exactly why it shipped.
const PAGES_PER_CHUNK = 25;

/**
 * Stop fetching and SAVE at this point, whatever page we are on.
 *
 * 40s against maxDuration = 60 leaves room for the slowest single page (~5s observed)
 * plus the three Redis writes that persist progress. The budget is checked before each
 * fetch, never after, so the chunk returns of its own accord instead of being killed —
 * the difference between "resume from page 76" and "lose everything since page 51".
 *
 * This adapts where a page count cannot: Zoho's per-page latency varies by an order of
 * magnitude, so any fixed page count is either wasteful on a fast day or fatal on a
 * slow one.
 *
 * DOWN FROM 40s ON 27 AUG 2026, to buy the chain its headroom back. The old figure left
 * ~12s of the 60s for everything after the loop, and everything after the loop is what
 * dispatches the next chunk. It was enough early in a sweep and not enough late in one:
 * the accumulator is written to Upstash on every chunk and it GROWS, from a few hundred
 * kB at page 20 to several MB by page 130, so the later the chunk the longer the write
 * and the less of the invocation is left. Measured live that day, hops landed cleanly
 * from page 69 to 128 and then stopped dead twice — at page 61 and at page 128 — with no
 * lock held and nothing driving. A chain that survives the easy half of every sweep and
 * dies in the hard half is the shape this number produces.
 *
 * 32s leaves ~28s for the overshoot of the last page, the three Redis writes and the hop.
 * It costs ~3 more chunks per sweep, which the chain pays for in seconds and which the
 * runner does not pay for at all.
 */
const CHUNK_BUDGET_MS = 32_000;

// 48h, not 24h. The sweep is driven by whichever browser finds the index missing, so
// the TTL has to be long enough that it never expires in the middle of a working day
// and makes someone sit through a rebuild. 48h means a single sign-in on any given day
// keeps it permanently warm.
const DATA_TTL = 48 * 60 * 60;

// Slightly longer than one chunk takes. If a chunk dies mid-flight the lock expires on
// its own rather than wedging the sweep until someone clears the key by hand.
const LOCK_TTL = 120;


// Optional shared-key auth, so the sweep can be driven from a terminal or an external
// scheduler without a browser session. Nothing in the app relies on it — the sweep is
// normally started by a signed-in client (see components/AppShell.tsx). Kept because
// recovering a broken index at 2am should not require signing in.
//
// The local copy of this predicate is gone: it was one of three verbatim duplicates,
// compared a secret with === and accepted a bare x-cron-key header. isKeyedCaller in
// lib/http.ts is now the single definition — constant-time, Authorization only.

// ── SELF-CONTINUATION ─────────────────────────────────────────────────────────
// A full sweep is ~14 chunks, and each chunk is one request that returns as soon as it
// hits its 40s budget. Something has to call the endpoint again, fourteen times.
//
// That something used to be the GitHub Actions runner in warm-index.yml: fourteen curls
// with a 20s sleep between them, so the job sat there for ~13 minutes doing nothing but
// waiting. GitHub bills wall-clock, so a 30-minute cadence cost ~14,400 minutes a month
// against a 2,000-minute allowance on the Free plan — the sweep would have gone dark for
// three weeks of every month.
//
// The waiting does not need a runner. A chunk can start the next chunk itself, and then
// one trigger completes the whole sweep. The driver's fourteen calls become one, and the
// billed 13 minutes become about one.
//
// `after()` is Next's supported way to do work once the response has been sent — a bare
// un-awaited fetch is liable to be cut off when the function returns, which is exactly
// the failure this needs to avoid.
//
// FOUR GUARDS, because a route that calls itself is a route that can loop forever
// against Zoho's ~100-request/2-minute budget:
//   1. privileged callers only — the scheduled job, or a full-access session, which is
//      the same set the sweep gate itself admits. A member's page load cannot reach here
//      at all, so it cannot spawn a background chain. See the note at the `canChain`
//      line for why a partner's self-heal was let in on 27 Aug 2026 and what stops it
//      being a page load.
//   2. a chain counter in the query string, hard-capped. Fourteen chunks is a normal
//      sweep; MAX_CHAIN is double that and then it stops, whatever it thinks it needs.
//   3. never chain after a failure or a zero-progress chunk. A stalled sweep that
//      re-invokes itself is a rate-limit loop with no exit.
//   4. a pause before the next call, so the chain paces itself rather than sprinting
//      through Zoho's window.
//
// warm-index.yml keeps its loop. If the chain works the runner's first call already
// finds ready:true and exits in a second; if the platform drops the self-call, the loop
// finishes the sweep exactly as it does today. This cannot be worse than the status quo.
const MAX_CHAIN = 40;
/**
 * Pacing between chunks — SPENT BY THE CHILD, NOT THE PARENT.
 *
 * This used to be a sleep inside the parent's after() block, immediately before the hop
 * was dispatched, and that is the single change that mattered on 27 Aug 2026. A chunk
 * that has already spent its budget plus its Redis writes has ~12s of the invocation
 * left; sleeping 5 of those before even starting the hop meant the platform was killing
 * the invocation, and the hop with it, whenever the writes ran long — which is exactly
 * what happens late in a sweep, when the accumulator is megabytes. The pause was being
 * charged to the one invocation that could least afford it.
 *
 * A pause is still wanted, so the CHILD takes it: it sleeps before its first Zoho fetch,
 * against a full 60s budget and before its own chunk clock starts. Same spacing between
 * Zoho calls, paid by the party with the room for it.
 *
 * 2s, not 5. Zoho allows ~100 requests per 2 minutes; a 32s chunk is ~12 pages, so
 * back-to-back chunks run ~40 requests per 2 minutes with this pause. The margin was
 * never the reason for the number.
 */
const CHAIN_PAUSE_MS = 2_000;

// DISPATCH, DO NOT WAIT (26 Aug 2026). The hop used to `await` the next chunk's full
// response, and the next chunk takes as long as this one did. By the time a hop is
// dispatched this invocation has already spent ~45s of its 60s (CHUNK_BUDGET_MS plus
// the Redis writes plus CHAIN_PAUSE_MS), so awaiting a ~45s reply could only ever end
// one way: the platform kills the invocation mid-await. The `catch` never runs — the
// whole function is gone — so a chain that died left no trace in the logs at all, and
// warm-index.yml had already exited on `chaining:true` and reported success.
//
// Measured effect: sweeps advanced ~12 pages per 30-minute cron instead of chaining,
// so a 158-page refresh took ~2 hours rather than ~13 minutes and the board sat two
// hours stale while every check was green (runs 32928015399 stopped at page 20 and
// 32930902432 at page 72, 46 minutes apart).
//
// WAITING ON A TIMER WAS THE WHOLE PROBLEM, and two attempts at tuning it missed why.
//
// The next chunk takes ~35s to answer, and this invocation cannot wait that long, so the
// hop was raced against a short window — 3s, then 8s — and then let go. But a timer
// expiring tells you nothing about whether the request arrived. The moment after() returns,
// the platform is free to freeze this instance, and an in-flight request that the receiving
// invocation has not accepted yet dies with it. A cold start on the other side is enough.
//
// Measured against production on 27 Aug 2026, after the budget and pause changes in
// 7d364f7: hops landed 27 -> 37 -> 46 -> 53 -> 60 and then stopped dead, no lock held,
// nothing driving, for seven minutes. Before that change: 69 -> 77 -> 102 -> 116 -> 128,
// stop. And 61, stop. Four or five hops, then silence — not a budget cliff, which would
// fail at the same place every time, but a delivery that is not guaranteed and eventually
// is not delivered.
//
// SO THE CHILD SIGNS FOR IT. A chained chunk stamps its chain number into HOP_KEY as soon
// as it holds the lock, and this invocation polls for that stamp rather than watching a
// clock. A receipt is proof the hop is running on another invocation, which is the only
// fact that makes it safe to let go; when it does not appear, the hop is genuinely lost
// and worth sending again, which a timer could never tell us.
//
// The fetch is still not awaited to completion — it cannot be, it is 35s away — and still
// not aborted, since cancelling it is the one thing that could take the hop down with us.
/**
 * How long to wait for the receipt before treating a hop as lost.
 *
 * 7s, twice, fits the ~19s this invocation has left after a 32s chunk and its writes. The
 * child signs before it does any work, so this only has to cover the network plus a cold
 * start, and 7s covers both several times over.
 */
const HOP_RECEIPT_MS = 7_000;
/** Gap between receipt polls. ~18 Redis reads at 50ms each, which is nothing. */
const HOP_POLL_MS = 500;
/**
 * Sends, and one resend. Two is the useful number: a lost hop is a dropped connection
 * rather than a broken deployment, so the second almost always lands — and a third would
 * spend this invocation's last seconds on the case where something is actually wrong, when
 * the scheduled run and its recovery drive are already the answer to that.
 */
const HOP_ATTEMPTS = 2;

function continueSweep(request: NextRequest, chain: number) {
  const secret = (process.env.CRON_SECRET || '').trim();
  if (!secret) return;                       // nothing to authenticate the next hop with
  const next = new URL(request.url);
  next.searchParams.set('sweep', '1');
  next.searchParams.set('chain', String(chain + 1));
  // ?restart=1 IS A ONE-SHOT AND MUST NOT BE INHERITED. It clears the accumulator and the
  // cursor, so a hop that carries it forward restarts the sweep from page 1 — and then so
  // does its own hop, and the sweep can never finish. Measured 27 Aug 2026: a single
  // ?sweep=1&restart=1 trigger left the cursor pinned at page 17 for eight minutes while
  // the chain swept the same first pages over and over, spending Zoho's budget to stand
  // still. warm-index.yml's restart input has always documented itself as applying to the
  // first call only, on the stated grounds that "the route's own self-continuation does
  // not carry the flag forward" — which was simply not true of this function, and the one
  // path nobody exercises is the recovery path, so nothing caught it.
  next.searchParams.delete('restart');
  // Same reasoning, no live caller: ?open=1 is a read-side filter and means nothing on a
  // sweep hop. Deleted rather than trusted not to appear, because both flags reach here
  // from whatever URL the trigger happened to use.
  next.searchParams.delete('open');
  const want = String(chain + 1);
  after(async () => {
    // NO PAUSE HERE. The spacing is the child's to take — see CHAIN_PAUSE_MS. Every
    // millisecond spent in this block is spent on the invocation that has least left.
    for (let attempt = 1; attempt <= HOP_ATTEMPTS; attempt++) {
      // Not awaited: the reply is a whole chunk away. Errors are swallowed because the
      // receipt below is what decides the outcome, and a throw here would only fail a
      // response that has already been sent.
      fetch(next.toString(), {
        headers: { Authorization: `Bearer ${secret}` },
        cache: 'no-store',
      }).then(
        (r) => console.log(`[RosterSweep] chain ${want} -> HTTP ${r.status}`),
        (e) => console.log(`[RosterSweep] chain ${want} fetch failed: ${(e as Error).message}`),
      );

      const deadline = Date.now() + HOP_RECEIPT_MS;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, HOP_POLL_MS));
        if ((await kvGet(HOP_KEY)) === want) {
          console.log(`[RosterSweep] chain ${want} CONFIRMED on attempt ${attempt}`);
          return;
        }
      }
      console.log(`[RosterSweep] chain ${want} no receipt after ${HOP_RECEIPT_MS}ms (attempt ${attempt})`);
    }
    // Said plainly, because this is the line that explains a stalled sweep. The board is
    // not stuck: warm-index.yml's recovery drive picks it up on the next scheduled run,
    // and a partner opening the board triggers one too.
    console.log(`[RosterSweep] chain ${want} LOST after ${HOP_ATTEMPTS} attempts — leaving it to the scheduled recovery`);
  });
}

export async function GET(request: NextRequest) {
  const url = new URL(request.url);

  const keyed = isKeyedCaller(request);
  let viewer: CurrentUser | null = null;
  if (!keyed) {
    const session = await getSession();
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'SESSION_EXPIRED' }, { status: 401 });
    }
    viewer = session.user;
  }

  const doSweep = url.searchParams.get('sweep') === '1';

  // v27.72: the sweep burns Zoho's ~100-request/2-minute budget for the whole firm, so
  // triggering it is a privileged action even though it only reads. Anyone signed in
  // could otherwise loop ?sweep=1 and hold every colleague's board at "0 tasks" — a
  // whole-board denial of service from an account with no write permission at all.
  //
  // Reading the cached snapshot stays open to every roster user; only building it is
  // gated, to a partner/controller or the scheduled job.
  //
  // NOTE: this makes the scheduled sweep load-bearing. Before v27.72 a cold index
  // rebuilt itself the moment anyone signed in; now, if the index expires and no senior
  // signs in, a member meets the "Building the task index" screen and cannot clear it.
  // .github/workflows/warm-index.yml is what keeps that from happening — if that job is
  // not running, this gate is the reason the board looks stuck.
  if ((doSweep || url.searchParams.get('restart') === '1') && !keyed && !isFullAccess(viewer?.role ?? null)) {
    return NextResponse.json({
      error: 'FORBIDDEN',
      message: 'Only a partner/controller or the scheduled job may trigger a sweep.',
    }, { status: 403 });
  }

  if (!doSweep) {
    const cached = await kvGet(DATA_KEY);
    if (cached) {
      // ?open=1 filters ON THE WIRE. ~24% of swept tasks are closed; shipping them
      // and hiding them in the browser wastes payload and invites a counting bug the
      // first time someone sums the wrong array.
      //
      // "Open" means is_closed_type === false, NOT status.name === 'Open'. Counted on
      // the live index 24 Aug 2026, this portal has FIFTEEN statuses, not the eight
      // this comment used to claim: Open, In Progress, On Hold, In Review, Client
      // Review, Working Draft, Delayed, Info Received, Approved By Client, UAT Done,
      // Testing (all open) and Completed, Closed, Cancelled, Not To Be Done (all
      // closed). Matching on the name would drop 232 open tasks across the ten
      // non-"Open" open statuses — most of the live work. Zoho's own is_closed_type is
      // the only answer that stays right when someone adds a sixteenth status.
      //
      // SEVENTH v1/v3 divergence: v1's task payload does NOT carry is_closed_type at
      // all (probed: status "Open" -> undefined), which is why the browser had to
      // guess openness from name and progress. The swept set replaces that guess
      // with Zoho's own answer.
      if (url.searchParams.get('open') === '1') {
        // v27.31: this used to swallow the parse error and fall through to returning
        // the FULL cached payload — a caller that asked for open tasks would silently
        // receive closed ones too, with nothing to say the filter had not been
        // applied. Wrong data returned as if correct is the worst of the failure
        // modes in this file. It fails loudly instead.
        try {
          const d = JSON.parse(cached);
          const openTasks = (d.tasks || []).filter((t: SweptTask) => !t.closed);
          // Conditional: this is the 1.36 MB the board re-fetches every 30s, and it only
          // changes when a sweep completes. See lib/http.ts for why the validator hashes
          // the FILTERED body rather than reusing the sweep's build stamp.
          return conditional(
            request,
            JSON.stringify({ ...d, tasks: openTasks, filtered: 'open', counts: { ...d.counts, returned: openTasks.length } }),
            { 'X-Cache': 'HIT' });
        } catch (e) {
          console.error('[RosterTasks] cached payload unparseable:', (e as Error).message);
          return NextResponse.json({
            error: 'CACHE_CORRUPT',
            message: 'The stored sweep could not be parsed, so the open-only filter could not be applied. Re-run the sweep rather than trusting a partial result.',
          }, { status: 500 });
        }
      }
      return conditional(request, cached, { 'X-Cache': 'HIT' });
    }
    const cur = await kvGet(CUR_KEY);
    return NextResponse.json({
      ready: false,
      message: 'No sweep has completed yet. Call /api/roster-tasks?sweep=1 repeatedly until complete:true.',
      progress: cur ? JSON.parse(cur) : null,
    }, { status: 503 });
  }

  // SIGN FOR THE HOP, FIRST THING. A chained chunk stamps its own chain number so the
  // invocation that dispatched it can stop waiting — see HOP_RECEIPT_MS for the hops that
  // were lost while that invocation watched a clock instead.
  //
  // BEFORE THE LOCK, and before the token and the accumulator read, because what the
  // dispatcher needs to know is that the request was DELIVERED to another invocation, and
  // that is true here. Waiting until the chunk was under way would have meant signing after
  // a cold start plus a multi-megabyte accumulator read — several seconds on a late chunk,
  // spent out of the few the dispatcher has left, which is the same mistake in a new place.
  // If the lock then turns out to be held, something else is sweeping and the chain has
  // nothing to add; the receipt is about delivery, not about who does the work.
  const hopChain = Number(url.searchParams.get('chain') || '0');
  if (hopChain > 0) await kvPut(HOP_KEY, String(hopChain), HOP_TTL);

  // Only one sweep at a time. The sweep is now started by whichever browser notices
  // the index is missing, so a morning where three people sign in together would
  // otherwise fire three concurrent sweeps into a 100-request/2-minute budget.
  // The loser is told to wait rather than being failed — it is not an error, and the
  // client polls until the winner finishes.
  if (!(await kvLock(LOCK_KEY, LOCK_TTL))) {
    const cur = await kvGet(CUR_KEY);
    // Reported here too: the caller stands down on this branch, so this is its only
    // chance to notice that the sweep it is standing down for is not finishing.
    const lockedBuilt = await kvGet(BUILT_KEY);
    return NextResponse.json({
      ready: false, complete: false, locked: true,
      snapshotAgeMin: lockedBuilt ? Math.round((Date.now() - Number(lockedBuilt)) / 60000) : null,
      // Said explicitly: THIS call is not chaining, but the sweep holding the lock is
      // carrying its own chain, so the caller should stand down rather than start
      // driving. Without this the field is simply absent here, and warm-index.yml read
      // an absent `chaining` as false and fell back to polling for thirteen minutes
      // against a sweep that needed no help.
      chaining: false, heldByAnother: true,
      progress: cur ? JSON.parse(cur) : null,
      message: 'Another sweep is already running and is continuing itself. Nothing to do.',
    }, { status: 202 });
  }

  // v27.33: the sweep was the ONE long-running Zoho path with no self-heal. It took a
  // token once and never refreshed, so when the stored access token expired every
  // page returned 401 and the sweep stalled indefinitely.
  let token = (await getAccessToken()).token;
  if (!token) token = await refreshAndPersist();  // mint on demand
  if (!token) {
    await kvDelete(LOCK_KEY);   // never hold the lock across a failure
    return NextResponse.json({
      error: 'NO_ZOHO_TOKEN',
      message: 'No access token, and the refresh token could not mint one. Check /api/health.',
    }, { status: 503 });
  }

  const rosterEmails = new Set(ALL_ROSTER.map((r) => r.email.toLowerCase()));

  // ?restart=1 discards a part-built sweep. Needed when the stored shape changes:
  // resuming would otherwise mix old and new records and produce a set that is
  // half-right, which is worse than one that is plainly incomplete.
  const restart = url.searchParams.get('restart') === '1';
  let sweepResumeWarning: string | null = null;  // v27.31: surfaced, never swallowed
  let cursor = 1;
  let acc: Record<string, SweptTask> = {};

  if (restart) {
    await kvDelete(ACC_KEY);
    await kvDelete(CUR_KEY);
    console.log('[RosterSweep] restart requested — cursor and accumulator cleared');
  } else {
    // v27.31: a corrupt cursor or accumulator used to be swallowed, silently
    // restarting the sweep from page 1 with an empty set — indistinguishable from a
    // fresh start, and it would have quietly discarded hours of work.
    let resumeWarning: string | null = null;
    try { const c = await kvGet(CUR_KEY); if (c) cursor = JSON.parse(c).nextPage || 1; }
    catch (e) { resumeWarning = 'cursor unreadable — restarting from page 1'; console.error('[RosterSweep]', resumeWarning, (e as Error).message); }
    try { const a = await kvGet(ACC_KEY); if (a) acc = JSON.parse(a); }
    catch (e) { resumeWarning = 'accumulator unreadable — previous chunks LOST'; console.error('[RosterSweep]', resumeWarning, (e as Error).message); }
    if (resumeWarning) sweepResumeWarning = resumeWarning;
  }

  const pageUrl = (p: number) => `${ZOHO_V3_BASE}/portal/${ZOHO_PORTAL_ID}/tasks?per_page=200&page=${p}`;
  const authHeaders = () => ({ Authorization: `Zoho-oauthtoken ${token}`, Accept: 'application/json' });

  let page = cursor, scanned = 0, complete = false, fetchError: string | null = null;

  // THE CHAIN'S PACING, TAKEN HERE. A chunk reached by a hop waits before its first Zoho
  // call so consecutive chunks do not run straight into each other's rate window. It is
  // done in the CHILD, before the chunk clock starts, because this invocation has its
  // whole 60s ahead of it and the parent that dispatched us had ~12s behind it — see
  // CHAIN_PAUSE_MS for the hops this cost when the parent paid for it instead. `chain`
  // is 0 on a trigger call, which needs no spacing because nothing preceded it.
  if (hopChain > 0) {
    await new Promise((r) => setTimeout(r, CHAIN_PAUSE_MS));
  }

  const chunkStart = Date.now();
  let budgetHit = false;

  for (let i = 0; i < PAGES_PER_CHUNK; i++, page++) {
    // Checked BEFORE the fetch. Everything gathered so far is already in `acc` and is
    // written below; being killed by the platform instead would throw all of it away.
    if (Date.now() - chunkStart > CHUNK_BUDGET_MS) { budgetHit = true; break; }

    let r = await fetch(pageUrl(page), { headers: authHeaders() });

    // v27.29: a failed fetch used to break silently, so the endpoint replied "Chunk
    // done. Call again" with scanned=0 and an UNCHANGED cursor — a stalled sweep that
    // reported progress. Observed live: three consecutive chunks all returning
    // nextPage:1, scanned:0, which reads as work happening. Rate limits are normal
    // here, so this path is common, not exceptional.
    if (r.status === 401) {
      // Token died mid-sweep. Mint a fresh one and retry this page once before giving
      // up — a 155-page sweep will routinely outlive a 55-minute token.
      console.log('[RosterSweep] 401 on page', page, '— refreshing token and retrying');
      const fresh = await refreshAndPersist();
      if (fresh) {
        token = fresh;
        const retry = await fetch(pageUrl(page), { headers: authHeaders() });
        if (retry.ok) { r = retry; }
        else { fetchError = `HTTP ${retry.status} on page ${page} after token refresh`; break; }
      } else {
        fetchError = `HTTP 401 on page ${page} and the refresh token could not mint a new one`;
        break;
      }
    }
    if (!r.ok) {
      fetchError = `HTTP ${r.status} on page ${page}` +
        (r.status === 400 ? ' (Zoho rate limit — wait ~2 min and call again)' : '');
      break;
    }

    const body = await r.json().catch(() => null);
    const list = (Array.isArray(body) ? body : (body?.tasks || [])) as Record<string, any>[];
    if (!list.length) { complete = true; break; }
    scanned += list.length;

    for (const t of list) {
      // ONE mapper, shared with the live single-task read — see lib/swept-task.ts for
      // why (and for the field-by-field reasoning that used to live here). It returns
      // null when nobody on the roster owns the task, which is the common case: this is
      // a portal-wide list and the roster is 17 of 94 users.
      const rec = toSweptTask(t, rosterEmails);
      if (rec) acc[rec.id] = rec;
    }
    if (list.length < 200) { complete = true; break; }
  }

  // ZOHO WAS REACHED. Stamped on every chunk that actually read rows, not only on
  // completion: a 14-chunk sweep is 14 proofs that the token works and Zoho is answering, and
  // /api/health should say so throughout rather than only at the end. Written before the
  // completion branch below so both paths get it.
  //
  // This is the fix for health reporting "STALE for 141 minutes", climbing, while this very
  // sweep was reading 158 pages successfully — /api/zoho was the only writer, so a board
  // nobody had opened looked like a board that could not reach Zoho.
  if (scanned > 0) await kvPut(LAST_DATA_OK_KEY, String(Date.now()), DATA_TTL);

  if (complete) {
    const tasks = Object.values(acc);
    const projects = [...new Set(tasks.map((t) => t.pid).filter(Boolean))];
    const payload = JSON.stringify({
      ready: true, built: new Date().toISOString(), resumeWarning: sweepResumeWarning,
      pagesSwept: page, tasks, projects,
      // Both numbers, each named — 76% of tasks are co-owned, so "tasks" and
      // "assignments" are genuinely different figures and quoting one as the other is
      // exactly the denominator error this project keeps making.
      counts: {
        tasks: tasks.length,                                                   // DISTINCT tasks
        assignments: tasks.reduce((s, t) => s + (t.owners?.length || 1), 0),   // task×rosterOwner pairs
        shared: tasks.filter((t) => (t.owners?.length || 1) > 1).length,
        open: tasks.filter((t) => !t.closed).length,
        projects: projects.length,
        rosterSize: ALL_ROSTER.length,
      },
    });
    await kvPut(DATA_KEY, payload, DATA_TTL);
    await kvPut(BUILT_KEY, String(Date.now()), DATA_TTL);
    await kvDelete(ACC_KEY);
    await kvDelete(CUR_KEY);
    await kvDelete(LOCK_KEY);
    console.log(`[RosterSweep] COMPLETE — ${tasks.length} tasks, ${projects.length} projects, ${page} pages`);
    return new NextResponse(payload, { status: 200, headers: { 'Content-Type': 'application/json', 'X-Cache': 'BUILT' } });
  }

  // How stale the board is WHILE this sweep runs. warm-index.yml checks it on the
  // trigger call: mid-sweep is normal, but a snapshot older than a couple of cron
  // cycles means the chain is not landing and each cron is doing one chunk of fourteen
  // — the failure that used to report success. /api/health cannot see this, because it
  // watches last_data_ok (any successful Zoho call) and not the snapshot's build time.
  const builtRaw = await kvGet(BUILT_KEY);
  const snapshotAgeMin = builtRaw ? Math.round((Date.now() - Number(builtRaw)) / 60000) : null;

  await kvPut(ACC_KEY, JSON.stringify(acc), 6 * 60 * 60);
  await kvPut(CUR_KEY, JSON.stringify({ nextPage: page, found: Object.keys(acc).length }), 6 * 60 * 60);
  // Released between chunks, not held across the whole sweep: each chunk is a separate
  // request, and holding a lock across a client's pause would deadlock on any tab that
  // was closed mid-sweep.
  await kvDelete(LOCK_KEY);
  const stalled = scanned === 0;

  // Guards 1-3. `chain` is absent on the trigger call, so the first chunk starts the
  // chain at 1 and each hop increments it.
  //
  // A PARTNER'S SWEEP CHAINS TOO, from 27 Aug 2026, and guard 1 above says the opposite
  // for a reason worth reading before widening it back.
  //
  // The reason it was keyed-only: "a page load must not be able to spawn a background
  // chain". That is still right about a page LOAD, and it is no longer what this is. The
  // only browser-driven sweep that reaches here is the self-heal in AppShell, which
  // already requires a full-access role, fires once per stale snapshot, and exists
  // precisely because the board is behind and nobody else is fixing it.
  //
  // What it buys is the tab. runSweep drove all ~14 chunks from the browser with 20s
  // pauses — about 13 minutes during which the tab has to stay in the FOREGROUND, because
  // a background tab's timers are throttled to roughly one a minute. Measured 27 Aug 2026:
  // a partner opened an 8h-stale board at 07:48, the self-heal started, and the cursor
  // then sat on page 77 for over seven minutes with no lock held at all — the sweep did
  // not finish until 10:02, two and a quarter hours later, because the driving tab was not
  // in front. Handing the sequence to the server removes the tab from the critical path
  // entirely: one trigger, and the chain finishes it in ~13 minutes whatever the browser
  // does next.
  //
  // The other three guards are unchanged and are what keep this bounded: the sweep gate
  // above admits only full-access roles or the scheduled job, the lock admits one sweep at
  // a time, a stalled or failed chunk never chains, and MAX_CHAIN stops it regardless.
  // continueSweep authenticates each hop with CRON_SECRET, so the chain runs keyed from
  // the first hop on and needs no session behind it.
  const chain = hopChain;
  const canChain = keyed || isFullAccess(viewer?.role ?? null);
  const chaining = canChain && !stalled && !fetchError && chain < MAX_CHAIN;
  if (chaining) continueSweep(request, chain);

  return NextResponse.json({
    ready: false, complete: false, nextPage: page, resumeWarning: sweepResumeWarning,
    snapshotAgeMin,
    scannedThisChunk: scanned, rosterTasksSoFar: Object.keys(acc).length,
    // Named so a stalled sweep can be told from a merely time-boxed one in the logs.
    budgetHit,
    // Say plainly when nothing moved. "Chunk done" on a zero-progress chunk is a
    // success message for a failure.
    stalled, fetchError,
    // Reported so a caller can tell whether it still needs to poll, and so a broken
    // chain is visible in the response rather than only in the logs.
    chaining, chain,
    message: stalled
      ? `NO PROGRESS — ${fetchError || 'the first page returned nothing'}. The cursor did not advance; retry after the rate window clears.`
      : budgetHit
        ? `Chunk closed on the ${CHUNK_BUDGET_MS / 1000}s time budget at page ${page}, with progress saved. Call again with ?sweep=1.`
        : "Chunk done. Call again with ?sweep=1 to continue. Wait ~2 min between chunks to stay under Zoho's rate window.",
  }, { status: stalled ? 503 : 200 });
}
