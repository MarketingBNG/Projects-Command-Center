// Board drag-to-reschedule. Port of boardColTargetIso / doReschedule's reconcile pin
// (public/index.html, v27.49 with the v27.57 timezone and pin fixes).
//
// This is the one write that touches a client-commitment field, so it is fenced: leaders
// only, only onto columns that mean a specific day, and always behind a confirm showing
// the exact, editable date.

import { istDayNumFromMs, parseDate } from './format.ts';
import { toIsoDate } from './zoho-date.ts';

/**
 * The date a drop on `colKey` means, or null when that column is not a drop target.
 *
 * Overdue / Urgent / Upcoming / No-Date are RANGES, not days — there is no single date
 * a drop on them could mean, so they refuse the drop instead of inventing one.
 *
 * Derived from the IST calendar, the same arithmetic boardColumnFor uses to place the
 * columns. Using the viewer's local clock (the v27.57 bug) meant a US or UAE partner
 * dropping on "Today" in their afternoon wrote their local yesterday, and the card
 * re-bucketed itself straight into Overdue on confirm.
 */
export function boardColTargetIso(colKey: string, nowMs: number = Date.now()): string | null {
  const isoForDayNum = (n: number) => new Date(n * 86400000).toISOString().slice(0, 10);
  const today = istDayNumFromMs(nowMs);
  if (colKey === 'today') return isoForDayNum(today);
  if (colKey === 'tomorrow') return isoForDayNum(today + 1);
  if (colKey === 'week') return isoForDayNum(today + 3);   // mid-week default; the user confirms or edits it
  return null;
}

export const RESCHEDULE_COLUMNS = ['today', 'tomorrow', 'week'];

/** Never pin a local edit longer than this, even if the snapshot never shows the value. */
export const PEND_RECONCILE_MAX_MS = 3 * 60 * 60 * 1000;

export interface PendingDue { iso: string; since: number }

/** A due date the browser wrote but the swept snapshot has not caught up to yet. */
export type PendingMap = Record<string, PendingDue>;

/**
 * ISO (YYYY-MM-DD) from whatever display format the portal returned.
 *
 * IST, via toIsoDate, and that matters because this string is compared against the pin
 * the drag wrote. It used to be built from parseDate + getFullYear/getMonth/getDate —
 * the VIEWER'S LOCAL calendar day. The board reads the same due date through
 * dueDayNum(), which is IST by construction, so for any v3 instant after 18:30 UTC the
 * two disagreed by a day: the snapshot's real value would never equal the pin, and a
 * US or UAE partner's card stayed pinned to the old date until the 3-hour expiry, or
 * dropped its pin a day early and let the poll put the card back. The same
 * local-vs-IST split boardColTargetIso was fixed for in v27.57, one function along.
 *
 * parseDate is still the fallback for the shapes toIsoDate does not read — the portal's
 * "31-May-2026" and "DD/MM/YYYY" — and stays on the local clock there, which is exact
 * for a date-only string because there is no instant to convert.
 */
export function isoFromDisplay(s: string): string {
  const iso = toIsoDate(s);
  if (iso) return iso;
  const d = parseDate(s);
  if (!d) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Re-apply local edits the snapshot has not caught up to.
 *
 * The board reads the SWEPT index, which only changes when a sweep runs — up to two
 * hours. Without this, a reschedule would show for 30 seconds and then be silently
 * overwritten by the next poll, leaving the card on its old date while Zoho holds the
 * new one. The pin is dropped as soon as the snapshot agrees, and expires regardless
 * after PEND_RECONCILE_MAX_MS so a write that never lands cannot freeze a task forever.
 */
export function applyPending<T extends { zohoTaskId: string; dueDate: string }>(
  tasks: T[],
  pending: PendingMap,
  now: number = Date.now(),
): { tasks: T[]; pending: PendingMap } {
  const keys = Object.keys(pending);
  if (!keys.length) return { tasks, pending };

  const nextPending: PendingMap = {};
  const nextTasks = tasks.map((t) => {
    const p = pending[t.zohoTaskId];
    if (!p) return t;
    if (now - p.since > PEND_RECONCILE_MAX_MS) return t;          // expired: trust the snapshot
    if (isoFromDisplay(t.dueDate) === p.iso) return t;            // snapshot caught up: drop the pin
    nextPending[t.zohoTaskId] = p;
    return { ...t, dueDate: p.iso };
  });

  return { tasks: nextTasks, pending: nextPending };
}
