'use client';

// Replaces `const S = {...}` at public/index.html:814 and the switchTab /
// renderCurrentTab pair at :4526-4538.
//
// Kept as TAB STATE, not Next.js routing. The old app never touched location.hash or
// pushState — there is no URL routing to preserve, and adding it would change
// behaviour (shareable deep links, browser-back between tabs) that nobody asked for.

import { createContext, useContext, useMemo, useReducer } from 'react';
import type { PendingMap } from './reschedule.ts';
import type { PriorityOrder, SortKey } from './sort.ts';
import type { Task } from './types.ts';

// flagTargetTaskId / the 'flagTarget' action were removed. They were dead twice over:
// AppShell tracked the flag target in local useState and never dispatched this, and the
// flag feature itself only ever appeared for members, who cannot write to Zoho.
export interface AppState {
  tasks: Task[];
  /** true once at least one successful Zoho fetch has occurred */
  hasRealData: boolean;
  activeTab: string;
  selectedTaskId: string | null;
  lastSync: number | null;
  /** When the SWEEP built the snapshot (ms), not when the browser fetched it. Drives
   *  the freshness pill and the stale banner — see lib/freshness.ts. */
  snapshotBuilt: number | null;
  /** How tasks are ordered inside each person's box. */
  sort: SortKey;
  /** The team-wide manual order, { zohoTaskId: rank }. Null until first loaded. */
  priorityOrder: PriorityOrder | null;
  /** Due dates written from here that the swept snapshot has not caught up to yet. */
  pendingDue: PendingMap;
  eodDismissed: boolean;
  collapsedTeams: Set<string>;
  weekViewMode: 'kanban' | 'day';
  // v27.40 swimlane board (read-only). Movement (drag/plan) is a deliberate LATER
  // layer — the spec says ship the board read-only and look at it for a day first.
  boardFilter: string;
  boardSearch: string;
  /** keys "memberName|col" that are expanded past the top 5 */
  boardExpanded: Set<string>;
}

export const initialState: AppState = {
  tasks: [],
  hasRealData: false,
  activeTab: 'today',
  selectedTaskId: null,
  lastSync: null,
  snapshotBuilt: null,
  sort: 'due',
  priorityOrder: null,
  pendingDue: {},
  eodDismissed: false,
  collapsedTeams: new Set(),
  weekViewMode: 'kanban',
  boardFilter: 'focus',
  boardSearch: '',
  boardExpanded: new Set(),
};

export type Action =
  | { type: 'setTasks'; tasks: Task[]; hasRealData: boolean; lastSync: number | null; snapshotBuilt?: number | null }
  | { type: 'setSort'; sort: SortKey }
  | { type: 'setPriorityOrder'; order: PriorityOrder }
  | { type: 'setPendingDue'; pending: PendingMap }
  | { type: 'patchTask'; id: string; patch: Partial<Task> }
  | { type: 'switchTab'; tab: string }
  | { type: 'selectTask'; id: string | null }
  | { type: 'dismissEod' }
  | { type: 'toggleTeam'; team: string }
  | { type: 'weekView'; mode: 'kanban' | 'day' }
  | { type: 'boardFilter'; filter: string }
  | { type: 'boardSearch'; q: string }
  | { type: 'toggleBoardCell'; key: string };

function toggle<T>(set: Set<T>, v: T): Set<T> {
  const next = new Set(set);
  if (next.has(v)) next.delete(v); else next.add(v);
  return next;
}

export function reducer(s: AppState, a: Action): AppState {
  switch (a.type) {
    case 'setSort':       return { ...s, sort: a.sort };
    case 'setPriorityOrder': return { ...s, priorityOrder: a.order };
    case 'setPendingDue': return { ...s, pendingDue: a.pending };
    // Optimistic single-task edit: the board must move the moment the user acts, not a
    // network round trip later.
    case 'patchTask':     return { ...s, tasks: s.tasks.map((t) => (t.zohoTaskId === a.id ? { ...t, ...a.patch } : t)) };
    case 'setTasks':      return { ...s, tasks: a.tasks, hasRealData: a.hasRealData, lastSync: a.lastSync,
                                     snapshotBuilt: a.snapshotBuilt !== undefined ? a.snapshotBuilt : s.snapshotBuilt };
    case 'switchTab':     return { ...s, activeTab: a.tab };
    case 'selectTask':    return { ...s, selectedTaskId: a.id };
    case 'dismissEod':    return { ...s, eodDismissed: true };
    case 'toggleTeam':    return { ...s, collapsedTeams: toggle(s.collapsedTeams, a.team) };
    case 'weekView':      return { ...s, weekViewMode: a.mode };
    // Changing the filter resets the expanded cells: the "+N more" keys refer to a
    // working set that no longer exists. Same as setBoardFilter at index.html:3795.
    case 'boardFilter':   return { ...s, boardFilter: a.filter, boardExpanded: new Set() };
    case 'boardSearch':   return { ...s, boardSearch: a.q };
    case 'toggleBoardCell': return { ...s, boardExpanded: toggle(s.boardExpanded, a.key) };
    default:              return s;
  }
}

const Ctx = createContext<{ state: AppState; dispatch: React.Dispatch<Action> } | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const value = useMemo(() => ({ state, dispatch }), [state]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useStore must be used inside StoreProvider');
  return c;
}
