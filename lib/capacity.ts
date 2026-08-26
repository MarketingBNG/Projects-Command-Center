// Committed hours per person. Port of parseWorkHM / committedHoursByOwner /
// fmtHoursShort / capacityStripHtml (public/index.html:5150-5210, v28.0).
//
// Answers "how long will each person's day actually take", by summing each owner's OWN
// per-task estimate for the tasks they are committed to that day.
//
// DELIBERATELY DORMANT: the strip renders nothing while every estimate is 0. Zoho's
// `copy_task_duration` default fills work_values with an auto-derived duration×9h, which
// is not an estimate; the sweep drops those, so until the team enters real estimates the
// sum is 0 and the feature stays invisible rather than showing confident nonsense.

import type { Task } from './types.ts';

/** Default daily capacity. Leave and part-time are not modelled yet. */
export const DAILY_CAPACITY_HOURS = 8;

/** Zoho "HH:MM" (or a bare decimal) → decimal hours. '', null, '00:00' → 0. */
export function parseWorkHM(s: unknown): number {
  if (s == null) return 0;
  if (typeof s === 'number') return Number.isFinite(s) ? s : 0;
  if (typeof s !== 'string') return 0;
  const m = s.match(/^\s*(\d+):([0-5]?\d)\s*$/);
  if (m) return Number(m[1]) + Number(m[2]) / 60;
  const n = Number(s.trim());
  return Number.isFinite(n) ? n : 0;
}

export interface CommittedRow { zpuid: string; name: string; hours: number }

/**
 * Sum each roster owner's own estimate across not-done tasks matching the day.
 *
 * Keyed on ZPUID, never on name: this portal has two Manishes, two Simrans, two Nidhis
 * and more, and a name-keyed total would silently merge two people's days into one.
 */
export function committedHoursByOwner(
  tasks: Task[],
  matchDay: (due: string) => boolean,
): Record<string, CommittedRow> {
  const out: Record<string, CommittedRow> = {};
  for (const t of tasks || []) {
    if (!t || t.status === 'done' || !matchDay(t.dueDate)) continue;
    for (const o of t.owners || []) {
      const z = String(o.zpuid || '');
      if (!z) continue;
      if (!out[z]) out[z] = { zpuid: z, name: o.name || '', hours: 0 };
      out[z].hours += parseWorkHM(o.work);
    }
  }
  return out;
}

export function fmtHoursShort(h: number): string {
  const r = Math.round(h * 10) / 10;
  return (Number.isInteger(r) ? r : r.toFixed(1)) + 'h';
}

/** Rows worth showing, busiest first. Empty = render nothing at all. */
export function capacityRows(
  tasks: Task[],
  matchDay: (due: string) => boolean,
): CommittedRow[] {
  return Object.values(committedHoursByOwner(tasks, matchDay))
    .filter((r) => r.hours > 0)
    .sort((a, b) => b.hours - a.hours);
}

// ── v28.1: the viewer's OWN day (Phase 1 of the write-back app, read-only) ────
//
// The strip above answers "how long will each person's day take". These answer the same
// question for one person — the signed-in one — because My Work is the tab someone plans
// their own day from, and a firm-wide strip does not belong on a personal agenda.
//
// Keyed on EMAIL, not ZPUID, to match getOwnTasks() in lib/roles.ts: ownership on the
// personal views is decided by the session identity, and keying these two differently is
// how a row could show an estimate the bucket above it does not count.
//
// Same dormancy guarantee as the strip: a legacy auto-value task contributes 0, so the
// chips simply do not render until real estimates exist.

/** This person's own estimate for one task, in decimal hours. 0 if they do not own it. */
export function estHoursForEmail(t: Task, email: string): number {
  const em = String(email || '').toLowerCase();
  if (!em) return 0;
  const o = (t.owners || []).find((x) => String(x.email || '').toLowerCase() === em);
  return o ? parseWorkHM(o.work) : 0;
}

/** Their committed hours across not-done tasks matching a day (usually today). */
export function committedHoursForEmail(
  tasks: Task[],
  email: string,
  matchDay: (due: string) => boolean,
): number {
  return (tasks || []).reduce(
    (s, t) => s + (t && t.status !== 'done' && matchDay(t.dueDate) ? estHoursForEmail(t, email) : 0),
    0,
  );
}
