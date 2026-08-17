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
import { IndexBuilding, IndexFailed } from './IndexBuilding';
import SettingsPanel from './SettingsPanel';
import Sidebar from './Sidebar';
import TabPanels from './TabPanels';
import Topbar, { type SyncState } from './Topbar';
import { FlagModal, LeaveModal, TaskModal, type NewTask } from './modals/Modals';
import { useToast } from './Toast';
import { useStore } from '@/lib/store';
import { getTrackedTasks, isFullAccess } from '@/lib/roles';
import { getAlertTasks } from '@/lib/tasks';
import { normStat } from '@/lib/format';
import { loadSettings, readTaskCache, writeTaskCache } from '@/lib/client-cache';
import { runSweep, type SweepProgress } from '@/lib/sweep';
import { toIsoDate, toZohoDate } from '@/lib/zoho-date';
import type { CurrentUser, ProjectMetaRow, Task } from '@/lib/types';

const DEFAULT_POLL_MIN = 15;
const PORTAL = 'bngadvisorsprivateltd';

export default function AppShell({ user }: { user: CurrentUser }) {
  const { state, dispatch } = useStore();
  const toast = useToast();
  const [sync, setSync] = useState<SyncState>('warn');
  const [syncText, setSyncText] = useState('Syncing…');
  const [projectMeta, setProjectMeta] = useState<Record<string, ProjectMetaRow>>({});
  const inFlight = useRef(false);
  const [building, setBuilding] = useState<SweepProgress | null>(null);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [taskModal, setTaskModal] = useState(false);
  const [leaveModal, setLeaveModal] = useState(false);
  const [flagId, setFlagId] = useState<string | null>(null);

  // Reads the index. Returns 'missing' when no sweep has ever completed, which is a
  // distinct state from "the team has no tasks" and must never render as an empty list.
  const loadTasks = useCallback(async (): Promise<'ok' | 'missing' | 'error'> => {
    try {
      const r = await fetch('/api/roster-tasks?open=1', { cache: 'no-store' });
      if (r.status === 503) return 'missing';
      if (!r.ok) {
        setSync('fail'); setSyncText(`Sync failed — HTTP ${r.status}`);
        return 'error';
      }
      const d = await r.json();
      const tasks: Task[] = (d.tasks || []).map(fromSwept);
      dispatch({ type: 'setTasks', tasks, hasRealData: true, lastSync: Date.now() });
      writeTaskCache(tasks);
      setSync('ok');
      setSyncText(`Synced ${new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })}`);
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
    const first = await loadTasks();
    if (first !== 'missing') return;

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
  }, [loadTasks]);

  // Warm from the local cache first so the board is not blank while the fetch runs.
  useEffect(() => {
    const cached = readTaskCache();
    if (cached?.length) {
      dispatch({ type: 'setTasks', tasks: cached, hasRealData: false, lastSync: null });
      setSyncText('Showing cached data…');
    }
  }, [dispatch]);

  // The auto-poll (index.html:4941-4951). Interval comes from cc_settings, read inside
  // the effect — never during render.
  useEffect(() => {
    fetchAndRender();
    const mins = Number(loadSettings().pollMinutes) || DEFAULT_POLL_MIN;
    const id = setInterval(fetchAndRender, mins * 60 * 1000);
    return () => clearInterval(id);
  }, [fetchAndRender]);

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
      return { ...t, account: m.c || t.account, service: m.s || '', engPartner: m.p || '' };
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
  const flagTask = flagId ? joined.find((t) => t.zohoTaskId === flagId) || null : null;

  const subtitle = state.tasks.length ? `${tracked.length} tasks in view` : 'Loading…';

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

  const saveDetail = async (patch: {
    progress: number; status: string; description: string; dueDate: string;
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

  const changeStatus = async (task: Task, status: string) => {
    const params = new URLSearchParams();
    params.set('custom_status', status);
    try {
      await zohoPost(`/portal/${PORTAL}/projects/${task.zohoProjectId}/tasks/${task.zohoTaskId}/`, params);
      toast('Status updated', 'success');
      fetchAndRender();
    } catch (e) {
      toast('Update failed: ' + (e as Error).message, 'error');
    }
  };

  const toggleUrgent = async (task: Task) => {
    const nowUrgent = String(task.priority || '').toLowerCase() !== 'high';
    const params = new URLSearchParams();
    params.set('priority', nowUrgent ? 'High' : 'None');
    try {
      await zohoPost(`/portal/${PORTAL}/projects/${task.zohoProjectId}/tasks/${task.zohoTaskId}/`, params);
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

  const postComment = async (task: Task, content: string) => {
    const params = new URLSearchParams();
    params.set('content', content);
    await zohoPost(`/portal/${PORTAL}/projects/${task.zohoProjectId}/tasks/${task.zohoTaskId}/comments/`, params);
  };

  // Until now this threw unconditionally — the sidebar's "Add Task" button existed and
  // could only ever produce an error. The missing piece was a target project, and the
  // project map fetched above already holds all 4,672 of them, so the modal can ask.
  //
  // Owner is deliberately NOT sent. `person_responsible` is blocked at the proxy
  // (409 REASSIGN_DISABLED) because it REPLACES the owner set, and 76% of tasks here
  // are co-owned. A task therefore lands unassigned and is picked up in Zoho — which
  // is honest, and far better than a create path that quietly strips co-owners.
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
    // Only after Zoho accepted it. A refresh on a failed create would show the old
    // list and read as "created, but missing".
    fetchAndRender();
  };

  return (
    <div id="app" style={{ display: 'flex' }}>
      <Sidebar
        user={user}
        alertCount={alertCount}
        onAddTask={() => setTaskModal(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onSignOut={() => signOut({ callbackUrl: '/' })}
      />

      <div id="main">
        <Topbar
          user={user}
          subtitle={subtitle}
          alertCount={alertCount}
          sync={sync}
          syncText={syncText}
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

        <div id="content">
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
                <TabPanels
                  user={user}
                  tracked={tracked}
                  onOpen={(id) => dispatch({ type: 'selectTask', id })}
                  onManageLeave={() => setLeaveModal(true)}
                  onStatusChange={changeStatus}
                  onToast={toast}
                />
              )}
        </div>
      </div>

      <DetailPanel
        task={selected}
        user={user}
        crmUrl={selected ? projectMeta[String(selected.zohoProjectId)]?.u : undefined}
        onClose={() => dispatch({ type: 'selectTask', id: null })}
        onSave={saveDetail}
        onFlag={(id) => setFlagId(id)}
        onToggleUrgent={toggleUrgent}
      />

      <SettingsPanel user={user} open={settingsOpen} onClose={() => setSettingsOpen(false)} onRefresh={fetchAndRender} />
      <TaskModal show={taskModal} user={user} projects={projectMeta} onClose={() => setTaskModal(false)} onSubmit={createTask} />
      <FlagModal task={flagTask} show={!!flagId} user={user} onClose={() => setFlagId(null)} onSubmit={postComment} />
      <LeaveModal show={leaveModal} onClose={() => setLeaveModal(false)} />
    </div>
  );
}

/** The swept record shape (see /api/roster-tasks) → the Task shape the views use. */
function fromSwept(s: Record<string, any>): Task {
  return {
    id: s.id,
    zohoTaskId: s.id,
    name: s.name || '',
    status: s.closed ? 'done' : normStat(s.st),
    zohoStatus: s.st || '',
    progress: s.pc ?? 0,
    dueDate: s.due || '',
    ownerName: s.on || '',
    ownerZpuid: s.oz || '',
    priority: s.pr || '',
    account: s.pname || '',
    project: s.pname || '',
    zohoProjectId: s.pid || '',
    lastUpdated: s.lm || undefined,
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
