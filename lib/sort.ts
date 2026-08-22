// Task ordering. Port of SORT_OPTIONS / priRank / statRank / dueMs / sortTasksBy /
// applySort from public/index.html:3528-3597 (sorting, plus the v27.64/70 'manual' mode).
//
// sortTasksBy is deliberately pure and clock-free so it unit-tests without mocking time.
// 'manual' lives in applySort instead, because it needs the shared priority map — keeping
// it out preserves that property for everything else.

import { parseDate } from './format.ts';
import type { Task } from './types.ts';

export type SortKey = 'due' | 'priority' | 'status' | 'pct' | 'name' | 'manual';

export const SORT_OPTIONS: [SortKey, string][] = [
  ['due', 'Due date'],
  ['priority', 'Priority'],
  ['status', 'Status'],
  ['pct', '% done'],
  ['name', 'Name'],
  ['manual', 'Priority order ↕'],
];

export function priRank(p: string | undefined): number {
  const r = String(p || '').toLowerCase();
  if (r.includes('high')) return 0;
  if (r.includes('med')) return 1;
  if (r.includes('low')) return 2;
  return 3;
}

export function statRank(s: string | undefined): number {
  const m: Record<string, number> = { blocked: 0, inprogress: 1, review: 2, open: 3, done: 4 };
  const k = String(s || '');
  return k in m ? m[k] : 3;
}

/** Undated sorts last. */
export function dueMs(t: Task): number {
  const d = parseDate(t.dueDate);
  return d ? d.getTime() : Infinity;
}

// Compare by ms WITHOUT subtracting: two undated tasks are both Infinity, and
// Infinity - Infinity is NaN — an inconsistent comparator, which sorts unpredictably
// rather than merely oddly. Equality is checked first for that reason.
const byDue = (a: Task, b: Task) => {
  const x = dueMs(a), y = dueMs(b);
  return x === y ? 0 : (x < y ? -1 : 1);
};
const byName = (a: Task, b: Task) => String(a.name || '').localeCompare(String(b.name || ''));

export function sortTasksBy(tasks: Task[], key: SortKey): Task[] {
  const arr = tasks.slice();
  if (key === 'priority') arr.sort((a, b) => priRank(a.priority) - priRank(b.priority) || byDue(a, b));
  else if (key === 'status') arr.sort((a, b) => statRank(String(a.status)) - statRank(String(b.status)) || byDue(a, b));
  else if (key === 'pct') arr.sort((a, b) => (a.progress || 0) - (b.progress || 0) || byDue(a, b));
  else if (key === 'name') arr.sort(byName);
  else arr.sort((a, b) => byDue(a, b) || byName(a, b));   // 'due' (default)
  return arr;
}

/** The shared team order: { zohoTaskId: rank }, lower is higher up. */
export type PriorityOrder = Record<string, number>;

/** sortTasksBy plus 'manual'. Unranked tasks fall to the bottom, then by due date, so a
 *  newly-arrived task lands at the end rather than jumping into the middle. */
export function applySort(tasks: Task[], key: SortKey, order: PriorityOrder | null): Task[] {
  if (key !== 'manual') return sortTasksBy(tasks, key);
  const o = order || {};
  const rank = (t: Task) => {
    const r = o[t.zohoTaskId];
    return r === undefined || r === null ? Infinity : r;
  };
  return tasks.slice().sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    if (ra !== rb) return ra < rb ? -1 : 1;
    return byDue(a, b);
  });
}

/** The new {id: rank} map after dragging `dragId` onto `targetId` within one box. */
export function reorderIds(ids: string[], dragId: string, targetId: string): PriorityOrder | null {
  const from = ids.indexOf(dragId), to = ids.indexOf(targetId);
  if (from < 0 || to < 0 || dragId === targetId) return null;
  const next = ids.slice();
  next.splice(to, 0, next.splice(from, 1)[0]);
  // Only THIS box's entries are returned, so two leaders reordering different people
  // merge on the server instead of overwriting each other.
  const set: PriorityOrder = {};
  next.forEach((id, i) => { set[id] = i; });
  return set;
}
