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

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { ROSTER_TASKS_KEY, ZOHO_PORTAL_ID, ZOHO_V3_BASE } from '@/lib/cache';
import { kvDelete, kvGet, kvLock, kvPut } from '@/lib/redis';
import { ALL_ROSTER, isFullAccess } from '@/lib/roles';
import type { CurrentUser } from '@/lib/types';
import { getAccessToken, refreshAndPersist } from '@/lib/zoho';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// v2, not v1. The stored record gained fields (start date, subtask parentage,
// milestone/tasklist, actual hours) and a v1 payload read as v2 would look complete
// while every new field was undefined — a half-right set, which this file has already
// learned is worse than one that is plainly absent. A new key makes that impossible:
// the old value simply misses and the sweep rebuilds. Same reason ACC/CUR move with
// it — a part-built v1 accumulator must not be resumed into a v2 sweep.
const DATA_KEY = ROSTER_TASKS_KEY;
const ACC_KEY = 'roster_sweep:acc:v2';
const CUR_KEY = 'roster_sweep:cursor:v2';
const LOCK_KEY = 'roster_sweep:lock';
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
 */
const CHUNK_BUDGET_MS = 40_000;

// 48h, not 24h. The sweep is driven by whichever browser finds the index missing, so
// the TTL has to be long enough that it never expires in the middle of a working day
// and makes someone sit through a rebuild. 48h means a single sign-in on any given day
// keeps it permanently warm.
const DATA_TTL = 48 * 60 * 60;

// Slightly longer than one chunk takes. If a chunk dies mid-flight the lock expires on
// its own rather than wedging the sweep until someone clears the key by hand.
const LOCK_TTL = 120;

interface SweptTask {
  id: string; name: string; pid: string; pname: string;
  st: string; closed: boolean; due: string; pr: string;
  oz: string; oe: string; on: string;
  owners: { z: string; e: string; n: string }[];
  oc: number; lm: string | null; lh: unknown; pc: number;
  /**
   * start_date, which was being dropped. Worth having — a task that starts next month
   * is not the same as one that started in May — but do NOT reach for it to rescue the
   * undated majority. Measured on 191 roster rows, 24 Aug 2026: start_date is set on
   * exactly the rows that also carry end_date, and on ZERO rows where end_date is
   * empty. Zoho writes both or neither. The 89% of open roster tasks with no due date
   * (2,004 of 2,257) have no start date either; `ct` below is the only time signal
   * they have.
   */
  sd: string;
  /** Subtask depth and parent. The portal task list DOES include subtasks (probed:
   *  4 of the 200 rows on page 1, depth 1), and dropping `depth` stored them flat —
   *  a subtask rendered as a top-level task with no sign it belonged to anything.
   *  `pt` is parental_info.parent_task_id; '' at depth 0. */
  dp: number; pt: string;
  /**
   * Milestone and tasklist names, '' when Zoho's placeholder "None".
   *
   * Measured on the same 191 rows: tasklist 191/191, milestone 0/191 — this portal does
   * not use milestones at all. `ms` is kept because it costs nothing and an empty column
   * is the honest answer to "which milestone", but do not build a view that assumes it
   * is populated. `tl` is the real grouping the swept set previously had no way to
   * express.
   */
  ms: string; tl: string;
  /** budget_info.hourly_budget_info.actual_hours, "H:MM". Distinct from `lh` — this
   *  rolls up subtask time, log_hours does not. Sparse — non-zero on 9 of 191 rows, so
   *  treat "0:00" as "nothing booked", never as "no data". NOT accompanied by planned_hours:
   *  that field is total_work x 60 (36:00 -> "2160:00", probed), so it is a unit bug
   *  in Zoho's own output and storing it would put confident nonsense on a card. */
  ah: string;
  /**
   * created_time and billing_type, both present on 191/191 rows measured.
   *
   * `ct` matters more than it looks: with no due date and no start date on 89% of open
   * roster tasks, creation time is the ONLY thing that distinguishes a task raised this
   * morning from one that has sat open since May 2025. Any "how long has this been
   * outstanding" question has to be answered from it.
   *
   * `bt` is 'billable' | 'non_billable' | 'none' — Zoho's own spelling, and 'none' is a
   * real value here, not a missing one.
   */
  ct: string; bt: string;
}

/**
 * Optional shared-key auth, so the sweep can be driven from a terminal or an external
 * scheduler without a browser session. Nothing in the app relies on it — the sweep is
 * normally started by a signed-in client (see components/AppShell.tsx). Left in place
 * because recovering a broken index at 2am should not require signing in.
 */
function isKeyedCaller(request: NextRequest): boolean {
  const secret = (process.env.CRON_SECRET || '').trim();
  if (!secret) return false;
  const header = request.headers.get('authorization') || '';
  return header === `Bearer ${secret}` || request.headers.get('x-cron-key') === secret;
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
          return NextResponse.json(
            { ...d, tasks: openTasks, filtered: 'open', counts: { ...d.counts, returned: openTasks.length } },
            { status: 200, headers: { 'X-Cache': 'HIT' } });
        } catch (e) {
          console.error('[RosterTasks] cached payload unparseable:', (e as Error).message);
          return NextResponse.json({
            error: 'CACHE_CORRUPT',
            message: 'The stored sweep could not be parsed, so the open-only filter could not be applied. Re-run the sweep rather than trusting a partial result.',
          }, { status: 500 });
        }
      }
      return new NextResponse(cached, { status: 200, headers: { 'Content-Type': 'application/json', 'X-Cache': 'HIT' } });
    }
    const cur = await kvGet(CUR_KEY);
    return NextResponse.json({
      ready: false,
      message: 'No sweep has completed yet. Call /api/roster-tasks?sweep=1 repeatedly until complete:true.',
      progress: cur ? JSON.parse(cur) : null,
    }, { status: 503 });
  }

  // Only one sweep at a time. The sweep is now started by whichever browser notices
  // the index is missing, so a morning where three people sign in together would
  // otherwise fire three concurrent sweeps into a 100-request/2-minute budget.
  // The loser is told to wait rather than being failed — it is not an error, and the
  // client polls until the winner finishes.
  if (!(await kvLock(LOCK_KEY, LOCK_TTL))) {
    const cur = await kvGet(CUR_KEY);
    return NextResponse.json({
      ready: false, complete: false, locked: true,
      progress: cur ? JSON.parse(cur) : null,
      message: 'Another sweep is already running. Wait a few seconds and call again.',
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
      const owners = (t.owners_and_work?.owners || []) as Record<string, any>[];
      // Match on EMAIL only. Never on name: this portal has two people called Manish
      // (Thakur / Rajwani) and two called Vidhi, and one of the Manishes leads a team.
      // With reassign shipping, a name collision stops being a display bug and becomes
      // a wrong WRITE to Zoho.
      //
      // v27.20: keep EVERY roster owner, not the first. 76% of tasks in this portal
      // have more than one owner (mean 2.33, up to 6). .find() attributed a shared
      // task to whichever owner Zoho happened to list first, so a task co-owned by,
      // say, Manish Thakur and Krishna Hasnani would appear in exactly one swimlane
      // and silently vanish from the other person's board. Co-ownership is how this
      // firm actually works; the board must show it.
      const mineAll = owners.filter((o) => rosterEmails.has(String(o.email || '').toLowerCase()));
      if (!mineAll.length) continue;
      const mine = mineAll[0];  // retained for the legacy single-owner fields
      const st = t.status || {};
      acc[String(t.id)] = {
        id: String(t.id), name: t.name || '',
        pid: String(t.project?.id || ''), pname: t.project?.name || '',
        st: st.name || '', closed: !!st.is_closed_type,
        due: t.end_date || '', pr: t.priority || '',
        oz: String(mine.zpuid || ''), oe: String(mine.email || '').toLowerCase(),
        on: mine.full_name || mine.name || '',
        // Every roster owner of this task. The UI renders the task once per person,
        // so a shared task legitimately appears in several swimlanes.
        owners: mineAll.map((o) => ({
          z: String(o.zpuid || ''),
          e: String(o.email || '').toLowerCase(),
          n: o.full_name || o.name || '',
          // v28: this owner's ESTIMATE (owners_and_work.owners[].work_values, "HH:MM"),
          // but ONLY when a human set it. copy_task_duration is a PER-TASK flag: true
          // means work_values is Zoho's auto-derived duration×9h, which is not an
          // estimate of anything and would render as confident nonsense. Gate on the
          // flag rather than trying to spot bad values later.
          w: (t.owners_and_work && t.owners_and_work.copy_task_duration)
            ? '' : (o.work_values || ''),
        })),
        // Total owners including people outside the roster — lets the card show "+2"
        // so a partner can see the work is shared before reassigning it.
        oc: owners.length,
        // last_modified_time_long does NOT exist on v3 (probed 24 Aug 2026: 0 of 200
        // rows carry it), so this is always the ISO last_modified_time. The || is kept
        // because v1 does carry the _long form and this record is read by code that
        // predates the v3 move.
        lm: t.last_modified_time_long || t.last_modified_time || null,
        // v27.28: this read t.log_hours.log_hours — a key that DOES NOT EXIST on v3 —
        // so it stored '' for all 6,613 tasks, and aggregating those empty strings was
        // one step from reporting "your team does not log time in Zoho", a claim about
        // how the firm works derived entirely from an extraction bug.
        //
        // EIGHTH v1/v3 divergence, probed: the two versions disagree on FORMAT as well
        // as keys.
        //   v1: {billable_hours:"0.0",  non_billable_hours:"0.0"}   decimal, no total
        //   v3: {billable_hours:"00:00", non_billable_hours:"00:00", total_hours:"00:00"}  HH:MM
        // Store the raw object and let the renderer decide — no lossy guess here.
        lh: (t.log_hours && typeof t.log_hours === 'object')
          ? { b: t.log_hours.billable_hours ?? '', n: t.log_hours.non_billable_hours ?? '', t: t.log_hours.total_hours ?? '' }
          : (t.log_hours ?? ''),
        pc: t.completion_percentage ?? 0,
        sd: t.start_date || '',
        dp: t.depth ?? 0,
        pt: String(t.parental_info?.parent_task_id || ''),
        // Zoho writes the literal string "None" for a task in no milestone. Storing
        // that would render as a milestone called None on every card.
        ms: t.milestone?.name && t.milestone.name !== 'None' ? t.milestone.name : '',
        tl: t.tasklist?.name && t.tasklist.name !== 'None' ? t.tasklist.name : '',
        ah: t.budget_info?.hourly_budget_info?.actual_hours || '',
        ct: t.created_time || '',
        bt: t.billing_type || '',
      };
    }
    if (list.length < 200) { complete = true; break; }
  }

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
    await kvDelete(ACC_KEY);
    await kvDelete(CUR_KEY);
    await kvDelete(LOCK_KEY);
    console.log(`[RosterSweep] COMPLETE — ${tasks.length} tasks, ${projects.length} projects, ${page} pages`);
    return new NextResponse(payload, { status: 200, headers: { 'Content-Type': 'application/json', 'X-Cache': 'BUILT' } });
  }

  await kvPut(ACC_KEY, JSON.stringify(acc), 6 * 60 * 60);
  await kvPut(CUR_KEY, JSON.stringify({ nextPage: page, found: Object.keys(acc).length }), 6 * 60 * 60);
  // Released between chunks, not held across the whole sweep: each chunk is a separate
  // request, and holding a lock across a client's pause would deadlock on any tab that
  // was closed mid-sweep.
  await kvDelete(LOCK_KEY);
  const stalled = scanned === 0;
  return NextResponse.json({
    ready: false, complete: false, nextPage: page, resumeWarning: sweepResumeWarning,
    scannedThisChunk: scanned, rosterTasksSoFar: Object.keys(acc).length,
    // Named so a stalled sweep can be told from a merely time-boxed one in the logs.
    budgetHit,
    // Say plainly when nothing moved. "Chunk done" on a zero-progress chunk is a
    // success message for a failure.
    stalled, fetchError,
    message: stalled
      ? `NO PROGRESS — ${fetchError || 'the first page returned nothing'}. The cursor did not advance; retry after the rate window clears.`
      : budgetHit
        ? `Chunk closed on the ${CHUNK_BUDGET_MS / 1000}s time budget at page ${page}, with progress saved. Call again with ?sweep=1.`
        : "Chunk done. Call again with ?sweep=1 to continue. Wait ~2 min between chunks to stay under Zoho's rate window.",
  }, { status: stalled ? 503 : 200 });
}
