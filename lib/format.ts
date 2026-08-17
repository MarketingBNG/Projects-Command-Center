// Ported verbatim from public/index.html SECTION 6 — UTILITY FUNCTIONS.
// Pure and DOM-free. The one exception noted below is avatarProps, which replaces
// avatarHtml: the HTML string became JSX, but the values it computes are identical.

import { matchMemberByName } from './roles.ts';
import type { TaskStatus } from './types.ts';

/**
 * Zoho's display status ("In Progress", "Client Review") → the slug the views key off.
 *
 * THE single definition. AppShell used to carry a private near-copy called
 * normaliseStatus for the swept payload, which is how two spellings of the same rule
 * end up disagreeing about what "In Review" means. This portal has eight statuses —
 * Open, In Progress, On Hold, In Review, Working Draft, Client Review, Working Review,
 * Completed — and all eight land correctly here.
 */
export function normStat(r: string | null | undefined): TaskStatus {
  if (!r) return 'open';
  const s = r.toLowerCase().replace(/[\s_-]+/g, '');
  if (s.includes('done') || s.includes('complet') || s.includes('closed')) return 'done';
  if (s.includes('progress') || s.includes('ongoing')) return 'inprogress';
  if (s.includes('review') || s.includes('testing')) return 'review';
  if (s.includes('block') || s.includes('hold') || s.includes('delay')) return 'blocked';
  return 'open';
}

export function statLabel(s: string): string {
  return ({ open: 'Open', inprogress: 'In Progress', review: 'In Review', done: 'Done', blocked: 'Blocked' } as Record<string, string>)[s] || s;
}

export function statClass(s: string | null | undefined): string {
  return 's-' + (s || 'open');
}

export function progColor(p: number): string {
  if (p >= 100) return 'var(--green)';
  if (p >= 60) return 'var(--accent)';
  if (p >= 30) return 'var(--yellow)';
  return 'var(--red)';
}

export function priClass(p: string | null | undefined): string {
  if (!p) return 'p-none';
  const r = p.toLowerCase();
  if (r.includes('high')) return 'p-high';
  if (r.includes('med')) return 'p-medium';
  if (r.includes('low')) return 'p-low';
  return 'p-none';
}

export function parseDate(str: string | null | undefined): Date | null {
  if (!str) return null;
  let m: RegExpMatchArray | null;
  // "31-May-2026" or "31-May-26"
  const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  if ((m = str.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})$/))) {
    const yr = m[3].length === 2 ? 2000 + parseInt(m[3]) : +m[3];
    return new Date(yr, MONTHS[m[2].toLowerCase()] ?? 0, +m[1]);
  }
  // "MM-DD-YYYY"
  if ((m = str.match(/^(\d{2})-(\d{2})-(\d{4})$/))) return new Date(+m[3], +m[1] - 1, +m[2]);
  // "YYYY-MM-DD"
  if ((m = str.match(/^(\d{4})-(\d{2})-(\d{2})$/))) return new Date(+m[1], +m[2] - 1, +m[3]);
  // "DD/MM/YYYY"
  if ((m = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) return new Date(+m[3], +m[2] - 1, +m[1]);
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

export function todayDate(): Date { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
export function tomorrowDate(): Date { const d = todayDate(); d.setDate(d.getDate() + 1); return d; }
export function weekEndDate(): Date { const d = todayDate(); d.setDate(d.getDate() + 7); return d; }

export function isToday(str: string): boolean { const d = parseDate(str); if (!d) return false; d.setHours(0, 0, 0, 0); return d.getTime() === todayDate().getTime(); }
export function isTomorrow(str: string): boolean { const d = parseDate(str); if (!d) return false; d.setHours(0, 0, 0, 0); return d.getTime() === tomorrowDate().getTime(); }
export function isThisWeek(str: string): boolean { const d = parseDate(str); if (!d) return false; d.setHours(0, 0, 0, 0); return d >= todayDate() && d <= weekEndDate(); }
export function isOverdue(str: string, prog?: number): boolean { return isOverdueAt(str, prog, Date.now()); }

/** isOverdue with the clock injected, so callers that already have a pinned `now`
 *  (the board's working-set filter) stay deterministic. Identical behaviour when
 *  `now` is Date.now(), which is what the ambient isOverdue above passes. */
export function isOverdueAt(str: string, prog: number | undefined, now: number): boolean {
  if ((prog || 0) >= 100) return false;
  const d = parseDate(str);
  if (!d) return false;
  d.setHours(0, 0, 0, 0);
  const t = new Date(now); t.setHours(0, 0, 0, 0);
  return d < t;
}
export function daysLate(str: string): number { const d = parseDate(str); if (!d) return 0; d.setHours(0, 0, 0, 0); return Math.max(0, Math.floor((todayDate().getTime() - d.getTime()) / 86400000)); }

/** en-IN, deliberately the viewer's local clock — see the note at index.html:3728. */
export function fmtDate(str: string): string {
  const d = parseDate(str);
  if (!d) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

// avatarHtml() built an HTML string; JSX escapes for us, so only the computed values
// survive. BUG-COMPATIBLE ON PURPOSE: when the owner is not on the roster, `col`
// falls back to the string 'var(--text3)' and `background` becomes the invalid
// 'var(--text3)20' — exactly as it did in v27.43. Browsers drop the invalid
// declaration and the chip renders transparent, which is the look people know.
// Fixing it is a separate, labelled change.
export function avatarProps(name: string, sz = 22) {
  const m = matchMemberByName(name || '');
  const ini = m ? m.initials : (name || '?').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const col = m ? m.color : 'var(--text3)';
  const fs = sz <= 22 ? 9 : 11;
  return {
    initials: ini,
    style: { width: `${sz}px`, height: `${sz}px`, background: `${col}20`, color: col, fontSize: `${fs}px` } as React.CSSProperties,
  };
}
