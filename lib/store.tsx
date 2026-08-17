'use client';

// Replaces `const S = {...}` at public/index.html:814 and the switchTab /
// renderCurrentTab pair at :4526-4538.
//
// Kept as TAB STATE, not Next.js routing. The old app never touched location.hash or
// pushState — there is no URL routing to preserve, and adding it would change
// behaviour (shareable deep links, browser-back between tabs) that nobody asked for.

import { createContext, useContext, useMemo, useReducer } from 'react';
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
  eodDismissed: false,
  collapsedTeams: new Set(),
  weekViewMode: 'kanban',
  boardFilter: 'focus',
  boardSearch: '',
  boardExpanded: new Set(),
};

export type Action =
  | { type: 'setTasks'; tasks: Task[]; hasRealData: boolean; lastSync: number | null }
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
    case 'setTasks':      return { ...s, tasks: a.tasks, hasRealData: a.hasRealData, lastSync: a.lastSync };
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
