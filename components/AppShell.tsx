'use client';

// The #app flex shell: sidebar | main(topbar + eod + content) | detail panel.
//
// The layout chain here is load-bearing and matches globals.css exactly:
//   #app{display:flex;height:100vh} > #main{flex:1;display:flex;flex-direction:column}
//   > #content{flex:1;overflow-y:auto}
// html,body carry overflow:hidden, so #content is the only scroller. Do not insert a
// wrapper element between these three.

import { signOut } from 'next-auth/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DetailPanel from './DetailPanel';
import EodBanner from './EodBanner';
import TimerBanner from './TimerBanner';
import StaleBanner from './StaleBanner';
import DemoBanner from './DemoBanner';
import { IndexBuilding, IndexFailed } from './IndexBuilding';
import SettingsPanel from './SettingsPanel';
import TabPanels from './TabPanels';
import Topbar, { type SyncState } from './Topbar';
import { useAmbienceLoad } from './ThemeProvider';
import { LeaveModal, TaskModal, type NewTask } from './modals/Modals';
import Shortcuts from './Shortcuts';
import RescheduleModal from './modals/Reschedule';
import { RequestsModal, RequestTaskModal, type TaskRequestRow } from './modals/Requests';
import { isPushPending, loadPriorityOrder } from '@/lib/priority-client';
import { applyPending, type PendingMap } from '@/lib/reschedule';
import { useToast } from './Toast';
import { useStore } from '@/lib/store';
import { canWrite, getOwnTasks, getTrackedTasks, isFullAccess } from '@/lib/roles';
import { getAlertTasks, viewCounts, zohoTaskUrl } from '@/lib/tasks';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import CommandPalette from './CommandPalette';
import WhatChanged from './WhatChanged';
import { FADE, when } from '@/lib/motion';
import { decodeEntities, fmtDate, normStat } from '@/lib/format';
import { loadSettings, readTaskCache, writeTaskCache } from '@/lib/client-cache';
import { runSweep, type SweepProgress } from '@/lib/sweep';
import { BOARD_REFRESH_TRIGGER_MS } from '@/lib/freshness';
import { istTodayIso, toIsoDate, toZohoDate } from '@/lib/zoho-date';
import type { CurrentUser, ProjectMetaRow, Task } from '@/lib/types';
import { getMockTasks, sampleDataAllowed } from '@/lib/mock-tasks';

// DEFAULT_POLL_MIN (15) was here. v27.50 replaced the default with a 30s visible-tab
// poll; an explicit pollMinutes in settings still overrides it, so nothing that was
// configured is ignored.
/** Near-real-time poll of the cached snapshot while the tab is visible. */
const LIVE_REFRESH_MS = 30_000;
const PORTAL = 'bngadvisorsprivateltd';

export default function AppShell({ user }: { user: CurrentUser }) {
  const { state, dispatch } = useStore();
  // Every animation in this file is gated on it: tools/visual/shoot.mjs runs the browser
  // with reducedMotion 'reduce', so an ungated transition caught mid-flight lands in the
  // screenshot and reads as a regression on every run.
  const still = useReducedMotion();
  const toast = useToast();
  const [sync, setSync] = useState<SyncState>('warn');
  const [syncText, setSyncText] = useState('Syncing…');
  // First moment we saw a snapshot with NO build time. Almost always a rebuild in
  // flight, so the UI stays calm for REBUILD_GRACE_MS before it escalates — see
  // lib/freshness.ts. Held here, not in the store: it is a property of this tab's
  // session, not of the data.
  const [unknownSince, setUnknownSince] = useState<number | null>(null);
  // A ref, not state: loadTasks reads it inside a callback that must not be re-created
  // every time a pin changes, or the poll interval would be torn down and rebuilt.
  const pendingRef = useRef<PendingMap>({});
  // The last snapshot validator we hold, for the conditional poll in loadTasks. A ref
  // for the same reason pendingRef is: loadTasks must not be re-created when it changes,
  // or the poll interval would be torn down and rebuilt on every fetch.
  const etagRef = useRef<string | null>(null);
  const [projectMeta, setProjectMeta] = useState<Record<string, ProjectMetaRow>>({});
  const inFlight = useRef(false);
  const [building, setBuilding] = useState<SweepProgress | null>(null);
  const [buildError, setBuildError] = useState<string | null>(null);
  /** True while the board is showing the fixture rather than real work. Drives DemoBanner. */
  const [sample, setSample] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [taskModal, setTaskModal] = useState(false);
  const [requestModal, setRequestModal] = useState(false);
  const [reschedule, setReschedule] = useState<{ task: Task; iso: string } | null>(null);
  /** Progress of a running bulk write, so the bar can say "7 of 20" instead of freezing. */
  const [bulkBusy, setBulkBusy] = useState<{ done: number; total: number } | null>(null);
  const [requestsModal, setRequestsModal] = useState(false);
  const [requestCount, setRequestCount] = useState(0);
  // Set when a leader clicks "Create task" on a member's request: seeds the Add-Task
  // form, and marks that request resolved once the task is actually created.
  const [fromRequest, setFromRequest] = useState<TaskRequestRow | null>(null);
  /** What the Add-Task form opens with. Stamped HERE, in the click handler, rather than
   *  inside the modal: the default due date needs today's IST date, and reading a clock
   *  during a component's render is an impure render (react-hooks/purity). An event
   *  handler is the right place for it, and it also means the modal's seed is a pure
   *  function of its props. */
  const [taskPrefill, setTaskPrefill] = useState<{ name?: string; due?: string } | null>(null);

  /** The one way the Add-Task dialog opens, so the prefill can never be forgotten. */
  const openTaskModal = useCallback((rq: TaskRequestRow | null) => {
    setFromRequest(rq);
    setTaskPrefill({ name: rq?.name || '', due: rq?.due || istTodayIso() });
    setTaskModal(true);
  }, []);
  const [leaveModal, setLeaveModal] = useState(false);

  // Reads the index. Returns 'missing' when no sweep has ever completed, which is a
  // distinct state from "the team has no tasks" and must never render as an empty list.
  const loadTasks = useCallback(async (): Promise<'ok' | 'missing' | 'error' | 'unchanged'> => {
    try {
      // CONDITIONAL, and the ETag is tracked HERE rather than left to the browser.
      // `cache: 'no-store'` is deliberate — the board must never be served from the HTTP
      // cache without asking the server — but it also stops the browser managing the
      // validator for us, so it would never send If-None-Match on its own. Holding the
      // tag in a ref keeps both properties: every poll reaches the server, and an
      // unchanged snapshot costs a 304 with no body instead of 1.36 MB.
      //
      // NOT SENT WHILE A PIN IS OUTSTANDING. applyPending both re-applies local edits
      // and EXPIRES them after PEND_RECONCILE_MAX_MS, and it only runs on the 200 path.
      // A 304 would therefore hold a pin past its expiry — harmless in practice, since
      // an unchanged snapshot is exactly the case the pin exists to paper over, but it
      // is a behaviour difference and not one worth introducing silently. Pins last
      // seconds to minutes and only exist just after a reschedule, so full fetches
      // resume for that window and the saving is unaffected in the steady state.
      const hasPins = Object.keys(pendingRef.current).length > 0;
      const r = await fetch('/api/roster-tasks?open=1', {
        cache: 'no-store',
        headers: (etagRef.current && !hasPins) ? { 'If-None-Match': etagRef.current } : undefined,
      });
      if (r.status === 503) return 'missing';
      // NOTHING CHANGED. The whole point: no body to parse, and no dispatch, so the
      // ~2,274-row tree is not reconciled twice a minute for no reason. The freshness
      // pill still updates, because it derives from snapshotBuilt which is already in
      // state and re-read against the wall clock by Topbar's own ticker.
      if (r.status === 304) {
        setSample(false);
        setSync('ok');
        setSyncText('');
        return 'unchanged';
      }
      if (!r.ok) {
        setSync('fail'); setSyncText(`Sync failed — HTTP ${r.status}`);
        return 'error';
      }
      etagRef.current = r.headers.get('ETag');
      const d = await r.json();
      const raw: Task[] = (d.tasks || []).map(fromSwept);
      // Re-apply any due date written from here that the snapshot has not caught up to.
      // The index only changes when a sweep runs, so without this a reschedule would be
      // silently reverted by the next 30s poll — see lib/reschedule.ts.
      const pinned = applyPending(raw, pendingRef.current);
      pendingRef.current = pinned.pending;
      dispatch({ type: 'setPendingDue', pending: pinned.pending });
      const tasks = pinned.tasks;
      // v27.55: the pill used to read `Synced <browser clock>` here — the time WE fetched,
      // which went green on every pull of a cached copy however old it was, directly
      // contradicting the banner underneath it. The only honest number is when the SWEEP
      // built the snapshot, so that is what is stored and what both now render from.
      const builtMs = d.built ? Date.parse(d.built) : null;
      const built = Number.isFinite(builtMs as number) ? (builtMs as number) : null;
      // The rebuild-grace latch, set where the fact arrives. A snapshot with no build time
      // is almost always a sweep in flight, so freshnessDisplay keeps the banner calm for
      // REBUILD_GRACE_MS from the FIRST such response — hence `?? Date.now()` rather than a
      // fresh stamp each poll, which would hold it calm forever.
      setUnknownSince((prev) => (built ? null : prev ?? Date.now()));
      dispatch({
        type: 'setTasks', tasks, hasRealData: true, lastSync: Date.now(),
        snapshotBuilt: built,
      });
      writeTaskCache(tasks);
      setSample(false);   // real work is on screen; the banner must not outlive the fixture
      setSync('ok');
      setSyncText('');   // Topbar derives the text from the snapshot's real age.
      return 'ok';
    } catch (e) {
      setSync('fail'); setSyncText('Sync failed — network');
      console.error('[Sync]', (e as Error).message);
      return 'error';
    }
  }, [dispatch]);

  // Builds the index if it is missing, then loads it. The build is ~15 minutes of
  // mostly waiting (Zoho's rate window, not our slowness), so it reports progress
  // rather than showing a spinner — a silent 15-minute wait reads as broken.
  const fetchAndRender = useCallback(async () => {
    // The auto-poll fires every 15 min and a build takes about as long, so without
    // this guard a poll landing mid-build would start a second one from the same tab.
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await runFetch();
    } finally {
      inFlight.current = false;
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadTasks]);

  const runFetch = useCallback(async () => {
    // WARM FROM THE LOCAL CACHE FIRST, so the board is not blank while the fetch runs.
    // This used to be its own mount effect, which set state synchronously inside an
    // effect body — the thing React's set-state-in-effect rule objects to, and it did
    // cost a wasted render pass before the real load even started. Here it is a plain
    // statement at the head of an async function: it still runs before the first fetch
    // resolves, so the board warms just as fast, and there is no second render to reach
    // a conclusion this one already had.
    if (!state.hasRealData) {
      const cached = readTaskCache();
      if (cached?.length) {
        dispatch({ type: 'setTasks', tasks: cached, hasRealData: false, lastSync: null });
        setSyncText('Showing cached data…');
      }
    }

    const first = await loadTasks();
    if (first !== 'missing') return;

    // SAMPLE DATA, in development only. The alternative on a machine with no Zoho token is
    // "Building task index…" forever, which tells a new joiner nothing about what the app is.
    // Confined to localhost (see sampleDataAllowed) and always announced by DemoBanner — the
    // live build's silent fallback is the one thing the handover brief asks us to change.
    if (sampleDataAllowed(window.location.hostname)) {
      const mock = getMockTasks();
      dispatch({ type: 'setTasks', tasks: mock, hasRealData: false, lastSync: Date.now(), snapshotBuilt: Date.now() });
      setSample(true);
      setSync('warn');
      setSyncText('Sample data');
      return;
    }

    setSync('warn');
    setBuilding({ chunk: 0, found: 0, waiting: false, message: 'Building task index…' });
    const result = await runSweep((p) => {
      setBuilding(p);
      setSyncText(p.waiting ? 'Waiting for another session…' : `Building index — ${p.found.toLocaleString()} tasks`);
    });
    setBuilding(null);

    if (!result.ok) {
      setSync('fail');
      setSyncText('Index build failed');
      setBuildError(result.error || 'The task index could not be built.');
      return;
    }
    setBuildError(null);
    await loadTasks();
    // dispatch is in here because the sample-data branch above dispatches directly. It comes
    // from useReducer and is stable, so this adds a dependency without adding a re-render.
    // hasRealData only gates the cache warm-up, which is a first-load concern; it flips
    // false -> true once and never back, so it does not churn this callback.
  }, [loadTasks, dispatch, state.hasRealData]);

  // The auto-poll. v27.50 made this near-real-time: every 30s while the tab is VISIBLE,
  // paused when hidden, and an immediate refresh the moment you switch back. The read is
  // cheap — the cached snapshot, not a Zoho call — so a completed sweep shows within
  // ~30s of you looking at it. The freshness ceiling is unchanged; this only shortens
  // the gap between the data being ready and you seeing it.
  //
  // The guards matter more than the interval. Re-rendering the list under an open dialog
  // or flyout moves things the user is reading, and mid-drag it destroys the drag. A
  // configured pollMinutes still wins if someone set one, so the setting is not ignored.
  useEffect(() => {
    const configuredMin = Number(loadSettings().pollMinutes);
    const everyMs = configuredMin > 0 ? configuredMin * 60 * 1000 : LIVE_REFRESH_MS;

    // Modals are Radix dialogs now, so this probes what Radix puts in the DOM. It used
    // to look for '.overlay.show', the class the old hand-rolled shell toggled; that
    // class no longer exists on anything, so leaving it would pin this to false and let
    // the 30s poll re-render the board under an open dialog — the exact thing the note
    // above forbids. data-state is matched explicitly because Radix keeps the node
    // mounted briefly while the exit animation runs.
    // isPushPending() is the third guard and the least visible one: while a drag-reorder
    // is still being saved, the local order is authoritative and the server's copy is
    // older. A poll landing in that window would re-render the list from the stale copy,
    // so the row you just dragged jumps back and then forward again when the push lands.
    // lib/priority-client.ts documents the same window from the other side.
    const busy = () => document.querySelector('[data-slot="dialog-overlay"][data-state="open"]') !== null
      || document.getElementById('detail-panel')?.classList.contains('open') === true
      || isPushPending();

    fetchAndRender();
    const id = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (busy()) return;
      fetchAndRender();
    }, everyMs);

    const onVisible = () => {
      if (document.visibilityState === 'visible' && !busy()) fetchAndRender();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible); };
  }, [fetchAndRender]);

  // The shared priority order. Refreshed on the same cadence as the board so a
  // teammate's reorder shows up here; loadPriorityOrder() itself declines to answer
  // while one of OUR pushes is still in flight, so a poll can never undo a drag the
  // user just made. See lib/priority-client.ts.
  useEffect(() => {
    let alive = true;
    const pull = async () => {
      const order = await loadPriorityOrder();
      if (alive && order) dispatch({ type: 'setPriorityOrder', order });
    };
    pull();
    const id = setInterval(pull, 60_000);
    return () => { alive = false; clearInterval(id); };
  }, [dispatch]);

  // Leaders: the open-request count behind the sidebar badge. Members never call it —
  // the endpoint returns an empty list for them, and asking would just be noise.
  const loadRequestCount = useCallback(async () => {
    if (!canWrite(user.role)) return;
    try {
      const r = await fetch('/api/task-request', { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      setRequestCount((j.requests || []).length);
    } catch { /* the badge simply stays as it was */ }
  }, [user.role]);

  // An async IIFE with a cancel flag, not a bare `loadRequestCount()`. Two reasons: the
  // rule cannot see that the setState inside happens after an await, and — the real bug —
  // there was no cleanup, so a badge update could land on an unmounted tree if the user
  // signed out mid-flight. Same shape as the priority-order pull below.
  useEffect(() => {
    let alive = true;
    (async () => { if (alive) await loadRequestCount(); })();
    return () => { alive = false; };
  }, [loadRequestCount]);

  // The rebuild-grace latch USED to live here, as
  //   useEffect(() => { state.snapshotBuilt ? setUnknownSince(null)
  //                                         : setUnknownSince(p => p ?? Date.now()) },
  //             [state.snapshotBuilt]);
  // It is now set inside loadTasks, at the moment the snapshot's build time is actually
  // read. That removes a synchronous setState from an effect body, and it is the more
  // honest place for it: "when did we first see a snapshot with no build time" is a fact
  // about an arriving response, not something to re-derive by watching state change.

  // Self-healing refresh (BOARD_REFRESH_TRIGGER_MS). The stale banner has always told
  // people "it refreshes when a partner opens the board", and until now nothing made
  // that true — the threshold sat in lib/freshness.ts with no caller, so the only thing
  // that actually rebuilt the index was the twice-daily GitHub Action. A promise the UI
  // makes and the code does not keep is the same failure the freshness module exists to
  // prevent, one level up.
  //
  // Only full-access roles kick it: the sweep spends the portal's shared Zoho budget,
  // so it is a partner action, and the banner says as much to everyone else.
  //
  // No progress UI on purpose. IndexBuilding is for a MISSING index, where there is
  // nothing to show; here the board already holds a usable copy and the honest thing is
  // to leave it on screen. The pill keeps reporting the real age throughout.
  const selfHealFor = useRef<number | null>(null);
  useEffect(() => {
    if (!isFullAccess(user.role)) return;
    const built = state.snapshotBuilt;
    // null means "no build time yet" — a rebuild in flight. That is the rebuild-grace
    // effect's business, not ours; sweeping on top of it would be the second sweep.
    if (!built) return;
    if (Date.now() - built < BOARD_REFRESH_TRIGGER_MS) return;
    // Once per snapshot. Keyed on the build time rather than a boolean so a NEW stale
    // snapshot gets its own attempt, while a failed sweep does not retry against the
    // same one every 30s poll and hammer Zoho. The scheduled sync is the backstop, and
    // the banner escalates on its own if that fails too.
    if (selfHealFor.current === built) return;
    selfHealFor.current = built;

    const ac = new AbortController();
    (async () => {
      // runSweep is safe to call while another client holds the lock — it waits.
      //
      // handOff:true — SUPERVISE the server's chain rather than driving the sweep from
      // here. Driving ties the refresh to this tab staying in front, because the chunk
      // pauses are 20s and a hidden tab's timers are throttled to roughly one a minute:
      // that is how a board opened 8h stale at 07:48 on 27 Aug 2026 did not finish
      // refreshing until 10:02. Supervising checks in once a minute instead, which behaves
      // the same whether or not anyone is looking, and picks the sweep up itself on the
      // roughly one hop in five that the chain loses. See lib/sweep.ts.
      const r = await runSweep(() => {}, ac.signal, true);
      if (!ac.signal.aborted && r.ok) await loadTasks();
    })();
    return () => ac.abort();
  }, [state.snapshotBuilt, user.role, loadTasks]);

  // Project map: client / service / partner / CRM link for every project. Cheap and
  // cached server-side for 12h, so one fetch per session is enough.
  useEffect(() => {
    fetch('/api/projects/meta')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.meta) setProjectMeta(d.meta); })
      .catch(() => { /* the join below is skipped; rows fall back to the project name */ });
  }, []);

  // ── The project join ────────────────────────────────────────────────────────
  // `account` and `project` used to be assigned the SAME value (s.pname) in fromSwept,
  // which made every `t.account || t.project` fallback in the views unreachable and the
  // board's two-field search scan one string twice. /api/projects/meta was already
  // building client/service/partner for all 4,672 projects and caching it 12h, and the
  // client read exactly one field off it (the CRM url). Both halves of that waste are
  // the same missing join, so it is done here, once:
  //   project = the Zoho project title (unchanged)
  //   account = the CRM account, when the map knows it — otherwise the title, as before
  // Kept OUT of fromSwept deliberately. fromSwept feeds writeTaskCache, and caching a
  // task with a client name stamped on it would serve a stale client after a CRM
  // rename. This is a pure view-layer join over data that is already in memory.
  const joined = useMemo(() => {
    if (!Object.keys(projectMeta).length) return state.tasks;
    return state.tasks.map((t) => {
      const m = projectMeta[String(t.zohoProjectId)];
      if (!m) return t;
      // Decoded here as well as in fromSwept: these three come from the CRM via
      // /api/projects/meta, not from the swept record, so they are a second source of
      // the same encoded-name problem.
      return {
        ...t,
        account: m.c ? decodeEntities(m.c) : t.account,
        service: decodeEntities(m.s),
        engPartner: decodeEntities(m.p),
      };
    });
  }, [state.tasks, projectMeta]);

  const tracked = useMemo(() => getTrackedTasks(joined, user), [joined, user]);
  const alertCount = useMemo(
    () => (isFullAccess(user.role) ? getAlertTasks(tracked).length : 0),
    [tracked, user.role]);

  // From `joined`, not state.tasks — the detail panel is where Client / Service /
  // Partner are actually read, and those only exist after the project join.
  const selected = state.selectedTaskId
    ? joined.find((t) => t.zohoTaskId === state.selectedTaskId) || null
    : null;

  // "N tasks in view" was the size of the whole tracked set, printed under every view
  // whatever that view showed — 2,274 above a Board whose own header line said 123, and
  // above My Work's 23. The count of the view someone is actually looking at, and the
  // total, are both worth knowing; they are not the same number and the subtitle used to
  // claim the total was the one on screen.
  //
  // viewCounts is the shared definition (lib/tasks.ts) the sidebar badges come from, so
  // the topbar can no longer disagree with the badge on the row that is highlighted.
  const ownForCounts = useMemo(() => getOwnTasks(tracked, user), [tracked, user]);
  const counts = useMemo(
    () => viewCounts(tracked, ownForCounts, { alertCount, boardFilter: state.boardFilter, user }),
    [tracked, ownForCounts, alertCount, state.boardFilter, user]);
  const inView = counts[state.activeTab];

  // ── AMBIENCE, `work` MODE ──────────────────────────────────────────────────
  // Reported UP to ThemeProvider rather than read down from it: that provider sits above
  // StoreProvider (app/page.tsx mounts the store behind the auth gate), so it cannot see
  // tasks. See the note in ThemeProvider.tsx.
  //
  // THE DENOMINATOR IS THE DAY, NOT THE PORTAL. The first version of this divided
  // overdue by every tracked task, which sounds like "how much of the work is late" and
  // is in fact unusable here: 2,274 tracked against 103 overdue is a ratio of 0.045, and
  // 41% of those tasks have no due date at all and can never be late. The ratio could not
  // reach 0.18 on any realistic day, so three of the mode's four states were unreachable
  // and the veil was permanently Calm. Measured on the live index before changing it.
  //
  // Overdue over (overdue + today's list) is the question the veil is actually asking:
  // of the work in play right now, how much of it is already behind. 103 late against 73
  // on today's list is Heavy, and it should be.
  //
  // Both numbers come from `counts`, the same viewCounts() every badge reads, so the veil
  // cannot disagree with the figures on screen.
  const pressing = counts.overdue + counts.today;
  useAmbienceLoad(
    pressing ? counts.overdue / pressing : 0,
    // "Day closed" means nothing due today AND nothing late — not merely an empty Today
    // list, which was the old test and would have painted the day green while 103 tasks
    // sat overdue. On an empty snapshot it stays false: a day with no data is not a day
    // that closed.
    tracked.length > 0 && counts.today === 0 && counts.overdue === 0,
  );

  const subtitle = !state.tasks.length
    ? 'Loading…'
    // On All Tasks the two numbers are the same number, and "2274 in this view · 2274
    // tracked" reads as though one of them is wrong.
    : inView === undefined || inView === tracked.length
      ? `${tracked.length} tasks tracked`
      : `${inView} in this view · ${tracked.length} tracked`;

  // ── Zoho writes ────────────────────────────────────────────────────────────
  // Each goes through /api/zoho, where the server re-checks the role. A failure is
  // surfaced, never swallowed: a write that silently did nothing is the failure mode
  // this dashboard has been bitten by before.
  const zohoPost = async (path: string, params: URLSearchParams) => {
    const r = await fetch(`/api/zoho${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      throw new Error(d.message || d.error || `HTTP ${r.status}`);
    }
    return r.json().catch(() => ({}));
  };

  // No `status` in the patch, deliberately. It used to be accepted here and then
  // dropped on the floor — Zoho's custom_status takes the portal's status ID and this
  // app holds only the slug, which is why changeStatus() was removed. Taking a field
  // and not sending it made "Saved to Zoho" a false statement about the one thing the
  // user had just changed, so the control is read-only now (see DetailPanel) and the
  // signature no longer pretends otherwise.
  const saveDetail = async (patch: {
    progress: number; description: string; dueDate: string;
  }) => {
    if (!selected) return;
    const params = new URLSearchParams();
    params.set('percent_complete', String(patch.progress));
    if (patch.description) params.set('description', patch.description);

    // ── Due date ──────────────────────────────────────────────────────────────
    // Sent ONLY when it actually changed. Every view in this app is due-date driven —
    // the board columns, Today, Tomorrow, This Week, Overdue and the alert list all
    // derive from this one field — so re-posting an unchanged date on every save would
    // put the highest-consequence field in the app on the wire for no reason.
    //
    // NOT YET PROBED against a live write, which the standing rule in ARCHITECTURE.md
    // says to state rather than hide. `end_date` in MM-DD-YYYY is what parseDate()
    // already reads back from this portal, so it is an inference from observed data,
    // not a guess from documentation. If Zoho rejects it the toast below shows Zoho's
    // own message and NOTHING has been written — this endpoint applies the whole form
    // or none of it. Verify once against a real task, then delete this paragraph.
    const wantIso = (patch.dueDate || '').trim();
    const haveIso = toIsoDate(selected.dueDate);
    if (wantIso && wantIso !== haveIso) {
      const zd = toZohoDate(wantIso);
      if (!zd) { toast(`"${wantIso}" is not a valid date`, 'error'); return; }
      params.set('end_date', zd);
    }

    try {
      await zohoPost(`/portal/${PORTAL}/projects/${selected.zohoProjectId}/tasks/${selected.zohoTaskId}/`, params);
      toast('Saved to Zoho', 'success');
      fetchAndRender();
    } catch (e) {
      toast('Could not save: ' + (e as Error).message, 'error');
    }
  };

  // changeStatus() was here. It sent custom_status=<status NAME>; Zoho's parameter takes
  // the status ID, so the call succeeded, wrote nothing, and toasted "Status updated"
  // anyway. Removed with the kanban drag that was its only caller — see the header of
  // components/views/Week.tsx for what restoring it would need.

  // FIRST WRITE ON v3, not the v1 proxy — see app/api/task/[id]/priority/route.ts for
  // the contract and why this one went first. The value sent is lowercase because that
  // is what v3 validates; v1 required "High" and rejects lowercase, which is the reason
  // these move one at a time rather than by swapping a base URL.
  const toggleUrgent = async (task: Task) => {
    const nowUrgent = String(task.priority || '').toLowerCase() !== 'high';
    // Both ids are optional on Task (a locally-created task has neither until Zoho
    // accepts it), and the route refuses anything non-numeric anyway — so say so here
    // rather than sending a URL with "undefined" in it.
    if (!task.zohoTaskId || !task.zohoProjectId) {
      toast('This task has no Zoho id yet — save it to Zoho first.', 'error');
      return;
    }
    try {
      const r = await fetch(
        `/api/task/${encodeURIComponent(task.zohoTaskId)}/priority?project=${encodeURIComponent(task.zohoProjectId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ priority: nowUrgent ? 'high' : 'none' }),
        });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        throw new Error(d.message || d.error || `HTTP ${r.status}`);
      }
      // Best-effort Cliq ping. The Zoho write has already succeeded by this point, so
      // a webhook failure must never be reported as a failed flag.
      fetch('/api/notify/urgent', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskName: task.name, project: task.account, owner: task.ownerName,
          due: task.dueDate, urgent: nowUrgent,
        }),
      }).catch(() => {});
      toast(nowUrgent ? 'Marked urgent in Zoho' : 'Urgent flag cleared', 'success');
      fetchAndRender();
    } catch (e) {
      toast('Could not update Zoho: ' + (e as Error).message, 'error');
    }
  };

  // postComment() and the whole flag-for-review flow were removed here. The only
  // button that reached them was gated on isMember() in DetailPanel — and a member
  // cannot write to Zoho at all (WRITE_ROLES in lib/roles.ts), so every flag ended in
  // a 403. It was unreachable for the people who CAN write and broken for the people
  // who saw it. Members escalate in Zoho Projects, where their own rights apply.

  // Until now this threw unconditionally — the sidebar's "Add Task" button existed and
  // could only ever produce an error. The missing piece was a target project, and the
  // project map fetched above already holds all 4,672 of them, so the modal can ask.
  //
  // Owner is deliberately NOT sent. `person_responsible` is blocked at the proxy
  // (409 REASSIGN_DISABLED) because it REPLACES the owner set, and 76% of tasks here
  // are co-owned. A task therefore lands unassigned and is picked up in Zoho — which
  // is honest, and far better than a create path that quietly strips co-owners.
  // v27.49: the one write that changes a client commitment date. Optimistic so the drag
  // feels immediate, pinned so the poll cannot undo it, and reverted in full if Zoho
  // refuses — a card that stays moved after a failed write is a lie about a deadline.
  const rescheduleTask = async (task: Task, newIso: string) => {
    const zd = toZohoDate(newIso);
    if (!zd) { toast(`"${newIso}" is not a valid date`, 'error'); return; }

    const prevPending = { ...pendingRef.current };
    pendingRef.current = { ...pendingRef.current, [task.zohoTaskId]: { iso: newIso, since: Date.now() } };
    dispatch({ type: 'setPendingDue', pending: pendingRef.current });
    dispatch({ type: 'patchTask', id: task.zohoTaskId, patch: { dueDate: newIso } });

    const params = new URLSearchParams();
    params.set('end_date', zd);
    try {
      await zohoPost(`/portal/${PORTAL}/projects/${task.zohoProjectId}/tasks/${task.zohoTaskId}/`, params);
      toast(`Rescheduled to ${fmtDate(newIso)}`, 'success');
      fetchAndRender();
    } catch (e) {
      pendingRef.current = prevPending;
      dispatch({ type: 'setPendingDue', pending: prevPending });
      dispatch({ type: 'patchTask', id: task.zohoTaskId, patch: { dueDate: task.dueDate } });
      toast('Reschedule failed — put back. ' + (e as Error).message, 'error');
    }
  };

  // ── BULK RESCHEDULE ─────────────────────────────────────────────────────────
  // 2,013 of 2,266 open tasks carry no due date — 89% — so every date-driven view in
  // this dashboard works off the remaining 11%. One-at-a-time rescheduling cannot dent
  // that: at three clicks a task it is a week of clicking.
  //
  // Written SEQUENTIALLY, on purpose. Zoho throttles this portal hard enough that the
  // proxy has a whole stale-cache fallback for it, and twenty parallel writes is the
  // reliable way to get rate-limited half way through a batch and leave the board in a
  // state nobody can describe. One at a time, stop at the first sign of throttling, and
  // report exactly what landed.
  //
  // Every task is pinned before its write and un-pinned if the write fails, the same
  // contract as the single reschedule above — a row that stays moved after a refusal is
  // a lie about a client deadline, whether it happened alone or in a batch of twenty.
  const rescheduleMany = async (tasks: Task[], newIso: string) => {
    const zd = toZohoDate(newIso);
    if (!zd) { toast(`"${newIso}" is not a valid date`, 'error'); return; }
    if (!tasks.length) return;

    setBulkBusy({ done: 0, total: tasks.length });
    let ok = 0;
    const failed: { task: Task; why: string }[] = [];
    let throttled = false;

    for (const [i, task] of tasks.entries()) {
      const before = task.dueDate;
      pendingRef.current = { ...pendingRef.current, [task.zohoTaskId]: { iso: newIso, since: Date.now() } };
      dispatch({ type: 'setPendingDue', pending: pendingRef.current });
      dispatch({ type: 'patchTask', id: task.zohoTaskId, patch: { dueDate: newIso } });

      const params = new URLSearchParams();
      params.set('end_date', zd);
      try {
        await zohoPost(`/portal/${PORTAL}/projects/${task.zohoProjectId}/tasks/${task.zohoTaskId}/`, params);
        ok++;
      } catch (e) {
        const why = (e as Error).message || 'failed';
        const next = { ...pendingRef.current };
        delete next[task.zohoTaskId];
        pendingRef.current = next;
        dispatch({ type: 'setPendingDue', pending: next });
        dispatch({ type: 'patchTask', id: task.zohoTaskId, patch: { dueDate: before } });
        failed.push({ task, why });
        // A throttle is not a per-task failure — it is a statement about the next
        // hundred requests. Carrying on would turn one refusal into twenty and burn the
        // portal's budget for everyone else on the dashboard.
        if (/RATE_LIMITED|429|rate.?limit/i.test(why)) { throttled = true; break; }
      }
      setBulkBusy({ done: i + 1, total: tasks.length });
    }

    setBulkBusy(null);
    // Said in full, including what did NOT happen. A bulk write that reports only its
    // successes is how someone believes a backlog is dated when a third of it is not.
    const parts = [`${ok} dated ${fmtDate(newIso)}`];
    if (failed.length) parts.push(`${failed.length} refused`);
    const skipped = tasks.length - ok - failed.length;
    if (skipped > 0) parts.push(`${skipped} not attempted`);
    toast(
      parts.join(' · ') + (throttled ? ' — Zoho is rate-limiting; try the rest in a few minutes.' : ''),
      failed.length || skipped ? 'error' : 'success',
    );
    if (ok) fetchAndRender();
  };

  const createTask = async (t: NewTask) => {
    if (!t.projectId) {
      throw new Error('Pick a project first — Zoho has nowhere to put a task without one.');
    }
    const params = new URLSearchParams();
    params.set('name', t.name.trim());
    if (t.description) params.set('description', t.description);
    if (t.priority) params.set('priority', t.priority);
    // Same unprobed contract as the due-date edit above, and the same reasoning.
    const zd = toZohoDate(t.due);
    if (zd) params.set('end_date', zd);

    await zohoPost(`/portal/${PORTAL}/projects/${t.projectId}/tasks/`, params);

    // v27.69: if this task came from a member's request, mark that request resolved —
    // but only now, after Zoho accepted the create. Resolving it when the leader merely
    // OPENED the form would drop the request on a cancel or a failed save, and the
    // member would never know their ask had vanished.
    if (fromRequest) {
      try {
        await fetch('/api/task-request?id=' + encodeURIComponent(fromRequest.id), { method: 'DELETE' });
      } catch { /* the task exists either way; the leader can dismiss the request by hand */ }
      setFromRequest(null);
      loadRequestCount();
    }

    // Only after Zoho accepted it. A refresh on a failed create would show the old
    // list and read as "created, but missing".
    fetchAndRender();
  };

  return (
    // ONE COLUMN, not a rail beside a column. The 220px sidebar is gone (glass revamp,
    // spec §6) and everything it held — navigation, the counts, Add Task, Requests,
    // Settings, Sign Out — is in the topbar and its profile menu now.
    <div className="flex h-screen flex-col overflow-hidden">
      <Topbar
          user={user}
          alertCount={alertCount}
          canCreate={canWrite(user.role)}
          requestCount={requestCount}
          sync={sync}
          syncText={syncText}
          unknownSince={unknownSince}
          onRefresh={() => fetchAndRender()}
          onAddTask={() => openTaskModal(null)}
          onRequestTask={() => setRequestModal(true)}
          onOpenRequests={() => setRequestsModal(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onShowDebug={() => {
            console.log('[Debug]', {
              tasks: state.tasks.length, tracked: tracked.length, sync,
              lastSync: state.lastSync, projectMeta: Object.keys(projectMeta).length,
            });
            toast('Debug info written to the browser console', 'success');
          }}
          onSignOut={() => signOut({ callbackUrl: '/' })}
        />

      <EodBanner />

        {/* Fixed to the viewport, so it is deliberately outside #content: a running
            timer has to stay visible on every tab, and a timer nobody can see is a
            timer that runs overnight. */}
        <TimerBanner />

        {/* The ID is a hook, not styling: Shortcuts.tsx resolves the '/' shortcut with
            querySelector('#content .bd-search, #content input[type="text"]'). */}
      {/* THE CONTENT ROW. #content and the detail flyout are SIBLINGS in a row, and that
          is structural, not cosmetic: the panel is an in-flow 400px column that the
          content shrinks around, not an overlay. The shell above it is a column now that
          the sidebar is gone, so without this wrapper the panel became the next ROW and
          rendered as a 400px slab under the views. */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
      <div id="content" className="min-h-0 flex-1 overflow-y-auto p-5">
          {/* Above the views, not inside them: a frozen board must announce itself
              wherever you are, not only on the tab that happens to show dates. */}
          {/* Above the views, like StaleBanner: the correction applies wherever you are. */}
          <DemoBanner show={sample} />

          <StaleBanner
            snapshotBuilt={state.snapshotBuilt}
            unknownSince={unknownSince}
            isFullAccess={isFullAccess(user.role)}
            onRefresh={isFullAccess(user.role) ? () => fetchAndRender() : undefined}
          />
          {/* BELOW the stale banner, deliberately: "3 newly overdue since yesterday" is
              a claim about time passing, and it must not appear above the notice saying
              the data itself is hours old. */}
          <WhatChanged tasks={tracked} />
          {/* The build states replace the views entirely. Rendering an empty task list
              under a progress bar would say "this person has no work", which is a
              claim about a colleague and must never be a side effect of missing data.
              A warm cache is the one case where showing the views is right — the data
              is real, just old. */}
          {building && !state.tasks.length
            ? <IndexBuilding progress={building} />
            : buildError && !state.tasks.length
              ? <IndexFailed error={buildError} onRetry={() => { setBuildError(null); fetchAndRender(); }} />
              : (
                // ── VIEW TRANSITION ──────────────────────────────────────────
                // Switching tabs used to swap the content instantly, which reads as a
                // flicker rather than a move — on a board of 2,000 rows there is no
                // moment that tells you the screen changed, only that it is suddenly
                // different. A plain crossfade is enough to be read as one view
                // replacing another — the 4px rise this used to have was the thing that
                // made it feel lively rather than smooth, and a list sliding under a
                // sticky header is exactly where that reads worst.
                //
                // The key is the TAB, so the animation fires on navigation and NOT on
                // the 30s refresh — re-animating the whole list every sweep would be a
                // flashing screen nobody could work over.
                //
                // mode="wait" would leave the pane empty for the exit duration; "popLayout"
                // is wrong here too (it position:absolutes the outgoing tree, which
                // fights the board's sticky header). Default mode, opacity only on the
                // way out, so the two overlap for a frame and nothing jumps.
                //
                // NOT on .bd-row / .tt-row / .member-task-box: those carry
                // content-visibility:auto as this app's virtualisation, and animating
                // inside them fights the containment on every frame.
                <AnimatePresence initial={false}>
                <motion.div
                  key={state.activeTab}
                  initial={still ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={when(still, FADE)}
                >
                <TabPanels
                  user={user}
                  tracked={tracked}
                  subtitle={subtitle}
                  onOpen={(id) => dispatch({ type: 'selectTask', id })}
                  onManageLeave={() => setLeaveModal(true)}
                  onQuickAdd={canWrite(user.role) ? () => openTaskModal(null) : undefined}
                  onAddTask={canWrite(user.role) ? () => openTaskModal(null) : undefined}
                  onReschedule={isFullAccess(user.role)
                    ? (task, iso) => setReschedule({ task, iso })
                    : undefined}
                  // Same fence as the drag: only the roles that can actually write get
                  // checkboxes. Everyone else sees the list unchanged rather than an
                  // affordance whose only outcome is a 403.
                  onBulkSetDue={isFullAccess(user.role) ? rescheduleMany : undefined}
                  bulkBusy={bulkBusy}
                  rowActions={{
                    onSetDue: isFullAccess(user.role) ? (t, iso) => rescheduleTask(t, iso) : undefined,
                    onToggleUrgent: isFullAccess(user.role) ? toggleUrgent : undefined,
                    zohoUrl: (t) => t.zohoUrl || '',
                  }}
                  onGoToTab={(tab) => dispatch({ type: 'switchTab', tab })}
                />
                </motion.div>
                </AnimatePresence>
              )}
      </div>

      <DetailPanel
        task={selected}
        user={user}
        crmUrl={selected ? projectMeta[String(selected.zohoProjectId)]?.u : undefined}
        onClose={() => dispatch({ type: 'selectTask', id: null })}
        onSave={saveDetail}
        onToggleUrgent={toggleUrgent}
      />
      </div>

      <SettingsPanel user={user} open={settingsOpen} onClose={() => setSettingsOpen(false)} onRefresh={fetchAndRender} />
      <TaskModal
        show={taskModal}
        projects={projectMeta}
        prefill={taskPrefill}
        onClose={() => { setTaskModal(false); setFromRequest(null); }}
        onSubmit={createTask}
      />
      <CommandPalette
        user={user}
        tracked={tracked}
        canCreate={canWrite(user.role)}
        // Never stacked on another dialog: Radix would trap focus in whichever mounted
        // last, and Escape would close the palette while leaving the form behind it open.
        disabled={taskModal || requestModal || requestsModal || leaveModal || settingsOpen}
        onOpenTask={(id) => dispatch({ type: 'selectTask', id })}
        onNewTask={() => (canWrite(user.role) ? openTaskModal(null) : setRequestModal(true))}
        onOpenRequests={() => setRequestsModal(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onRefresh={() => fetchAndRender()}
      />
      <Shortcuts
        user={user}
        anyOverlayOpen={taskModal || requestModal || requestsModal || leaveModal || settingsOpen || !!selected}
        onNewTask={() => (canWrite(user.role) ? openTaskModal(null) : setRequestModal(true))}
        onRefresh={() => fetchAndRender()}
        onCloseAll={() => {
          setTaskModal(false); setRequestModal(false); setRequestsModal(false);
          setLeaveModal(false); setSettingsOpen(false);
          dispatch({ type: 'selectTask', id: null });
        }}
      />
      <RescheduleModal
        // Keyed so a new drag REMOUNTS it and its date field starts from the new target.
        // Without this the modal would need an effect to copy targetIso into state, and
        // would show the previous date for one render. See the note in Reschedule.tsx.
        key={`${reschedule?.task.zohoTaskId ?? 'none'}:${reschedule?.iso ?? ''}`}
        task={reschedule?.task || null}
        targetIso={reschedule?.iso || ''}
        onClose={() => setReschedule(null)}
        onConfirm={(task, iso) => rescheduleTask(task, iso)}
      />
      <RequestTaskModal show={requestModal} onClose={() => setRequestModal(false)} />
      <RequestsModal
        show={requestsModal}
        onClose={() => setRequestsModal(false)}
        onCreate={(rq) => { setRequestsModal(false); openTaskModal(rq); }}
        onChanged={loadRequestCount}
      />
      <LeaveModal show={leaveModal} onClose={() => setLeaveModal(false)} />
    </div>
  );
}

/** The swept record shape (see /api/roster-tasks) → the Task shape the views use. */
function fromSwept(s: Record<string, any>): Task {
  return {
    id: s.id,
    zohoTaskId: s.id,
    // decodeEntities on every NAME that reaches a view. Zoho stores these encoded and
    // the sweep keeps them that way (see the note on decodeEntities) — this is the one
    // boundary where the record becomes something a person reads.
    name: decodeEntities(s.name),
    status: s.closed ? 'done' : normStat(s.st),
    zohoStatus: s.st || '',
    progress: s.pc ?? 0,
    dueDate: s.due || '',
    ownerName: decodeEntities(s.on),
    ownerZpuid: s.oz || '',
    // Carry EVERY roster owner through, not just s.on. Dropping this is what hid 44% of
    // co-owned tasks from every owner but the first — see Task.owners in lib/types.ts.
    owners: Array.isArray(s.owners)
      ? (s.owners as { e?: string; n?: string; z?: string; w?: string }[])
        .filter((o) => o && (o.e || o.n))
        .map((o) => ({
          email: String(o.e || '').toLowerCase(),
          name: decodeEntities(o.n),
          zpuid: String(o.z || ''),
          work: String(o.w || ''),
        }))
      : undefined,
    priority: s.pr || '',
    account: decodeEntities(s.pname),
    project: decodeEntities(s.pname),
    zohoProjectId: s.pid || '',
    // Populated at last. See zohoTaskUrl — this field has been on the type, and empty,
    // since the port, which is why the detail panel's "Open in Zoho" never appeared.
    zohoUrl: zohoTaskUrl(PORTAL, String(s.pid || ''), String(s.id || '')),
    lastUpdated: s.lm || undefined,
    // Carried through, not derived. Every one of these is already on the swept record
    // (see SweptTask in app/api/roster-tasks/route.ts) and was being dropped here —
    // the same failure as `owners`, which is how 44% of co-owned tasks went missing.
    startDate: s.sd || '',
    createdTime: s.ct || '',
    depth: s.dp ?? 0,
    parentTaskId: s.pt || '',
    milestone: decodeEntities(s.ms),
    tasklist: decodeEntities(s.tl),
    actualHours: s.ah || '',
    billingType: s.bt || '',
    // v27.28: the two API versions disagree on FORMAT as well as keys, so the raw
    // object is carried through and logHoursText() decides. Never String() this.
    logHours: s.lh && typeof s.lh === 'object'
      ? { billable_hours: s.lh.b, non_billable_hours: s.lh.n, total_hours: s.lh.t }
      : s.lh,
  };
}

// The private normaliseStatus() that used to sit here was a second spelling of
// normStat() in lib/format.ts — same eight statuses, same rule, two places to change.
// It now calls the one definition.
