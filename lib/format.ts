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
 * end up disagreeing about what "In Review" means.
 *
 * The portal has FIFTEEN statuses, not the eight this comment claimed. Counted on the
 * live index 24 Aug 2026, with the count of tasks holding each:
 *   open side   — Open 2,025 · In Progress 157 · Testing 22 · On Hold 16 · Client
 *                 Review 12 · In Review 10 · UAT Done 9 · Working Draft 2 · Info
 *                 Received 2 · Delayed 1 · Approved By Client 1
 *   closed side — Completed 3,644 · Closed 918 · Cancelled 30 · Not To Be Done 4
 *
 * "UAT Done" is why the substring rules below are ordered the way they are. It is an
 * OPEN status held by 9 live tasks, and the `done` rule matched it on the word "done"
 * — so those tasks rendered as finished work on a board whose whole job is to show
 * what is outstanding. UAT is a review stage, so it is matched as one, BEFORE any
 * done-ish test can claim it. Zoho's is_closed_type is the authority on whether a task
 * is finished (the sweep stores it, and AppShell only consults this function for tasks
 * it says are open); this function decides which *shade* of open a task is.
 */
export function normStat(r: string | null | undefined): TaskStatus {
  if (!r) return 'open';
  const s = r.toLowerCase().replace(/[\s_-]+/g, '');
  if (s.includes('uat') || s.includes('review') || s.includes('testing')) return 'review';
  if (s.includes('done') || s.includes('complet') || s.includes('closed')) return 'done';
  if (s.includes('progress') || s.includes('ongoing')) return 'inprogress';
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
  if (p >= 100) return 'var(--gl-green)';
  if (p >= 60) return 'var(--gl-link)';
  if (p >= 30) return 'var(--gl-amber)';
  return 'var(--gl-red)';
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

// ── IST CALENDAR DAYS — THE definition ────────────────────────────────────────
// The team works in IST. Every "is this overdue / due today" answer compares IST
// calendar days, never the viewer's local clock: a US or UAE partner must see the
// same overdue/today split an IST colleague sees. Previously these predicates used
// local midnight while the swimlane board (lib/tasks.ts) used IST day numbers, so
// the `overdue` FILTER and the `Overdue` COLUMN could disagree for the same task on
// the same screen — the filter would admit a task the board then placed in Today.
//
// The IST logic lives HERE and lib/tasks.ts imports it. It must not be spelled twice:
// two copies of one rule is how normStat and AppShell's private normaliseStatus ended
// up disagreeing about what "In Review" means (see the note on normStat above).
//
// UTC-based throughout with a fixed +5:30 (India has no DST), so it is
// timezone-independent by construction rather than by the runtime's configuration.
const IST_OFFSET_MS = 5.5 * 3600 * 1000;

/** The IST calendar day an instant falls on, as a day number (days since epoch). */
export function istDayNumFromMs(ms: number): number {
  const d = new Date(ms + IST_OFFSET_MS);
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 86400000);
}

/**
 * The IST calendar day a Zoho due date falls on, or null when there is no usable date.
 *
 * A date-only "YYYY-MM-DD" is that LITERAL day with no timezone math — Zoho means the
 * 3rd when it says the 3rd, and shifting it by an offset would move it a day. Only an
 * actual timestamp is a UTC instant that has to be converted into IST first.
 */
export function dueDayNum(str: string | null | undefined): number | null {
  if (!str) return null;
  const s = String(str);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m && !s.includes('T')) return Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000);
  const t = Date.parse(s);
  if (!isNaN(t)) return istDayNumFromMs(t);
  const d = parseDate(s);  // last-resort formats (DD-Mon-YYYY, DD/MM/YYYY, MM-DD-YYYY)
  return d ? istDayNumFromMs(d.getTime()) : null;
}

// Returns a Date and drives DISPLAY only — Week.tsx derives its column labels and range
// headers from it, and those are meant to read in the viewer's own locale. Deliberately
// left on the local clock; the predicates below no longer depend on it.
// (tomorrowDate/weekEndDate were removed Aug 2026 — Week.tsx does its own day arithmetic
// from this one, so they had no caller. Add days here, not new exports.)
export function todayDate(): Date { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }

/** Days from today to the due date in IST, or null when undated. Negative = late. */
function dueOffset(str: string | null | undefined, now: number): number | null {
  const dd = dueDayNum(str);
  return dd === null ? null : dd - istDayNumFromMs(now);
}

export function isToday(str: string): boolean { return isTodayAt(str, Date.now()); }
export function isTomorrow(str: string): boolean { return isTomorrowAt(str, Date.now()); }
export function isThisWeek(str: string): boolean { return isThisWeekAt(str, Date.now()); }
export function isOverdue(str: string, prog?: number): boolean { return isOverdueAt(str, prog, Date.now()); }

// Each predicate takes the clock as a parameter so it can be pinned in tests, with a
// thin ambient wrapper above for the components. The *At form is the real one.
export function isTodayAt(str: string, now: number): boolean { return dueOffset(str, now) === 0; }
export function isTomorrowAt(str: string, now: number): boolean { return dueOffset(str, now) === 1; }
export function isThisWeekAt(str: string, now: number): boolean {
  const o = dueOffset(str, now);
  return o !== null && o >= 0 && o <= 7;
}

/** An undated task is never overdue — a null due date is unknown, not breached. */
export function isOverdueAt(str: string, prog: number | undefined, now: number): boolean {
  if ((prog || 0) >= 100) return false;
  const o = dueOffset(str, now);
  return o !== null && o < 0;
}

export function daysLate(str: string): number { return daysLateAt(str, Date.now()); }
export function daysLateAt(str: string, now: number): number {
  const o = dueOffset(str, now);
  return o === null ? 0 : Math.max(0, -o);
}

/** en-IN, deliberately the viewer's local clock — see the note at index.html:3728. */
export function fmtDate(str: string): string {
  const d = parseDate(str);
  if (!d) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

// avatarHtml() built an HTML string; JSX escapes for us, so only the computed values
// survive. BUG-COMPATIBLE ON PURPOSE: when the owner is not on the roster, `col`
// falls back to the string 'var(--gl-mut)' and `background` becomes the invalid
// 'var(--gl-mut)20' — exactly as it did in v27.43. Browsers drop the invalid
// declaration and the chip renders transparent, which is the look people know.
// Fixing it is a separate, labelled change.
/**
 * The initials disc. Recipe from spec §5 of the glass revamp.
 *
 * Three things changed with that revamp, and each was a real defect at glass sizes:
 *
 *  * FONT SIZE IS PROPORTIONAL, `round(sz * 0.36)`, not the old two-step 9px/11px. That
 *    step meant a 28px disc and a 40px disc both drew 11px initials — fine on the small
 *    one, lost inside the large one.
 *
 *    THIS IS THE ONE PLACE THE 12px TYPE FLOOR IS NOT MET, and the exception is
 *    deliberate rather than an oversight. Spec §7 sets the floor and spec §5 sets this
 *    formula, and at the sizes the app actually asks for — 18px in a week chip, 26px in
 *    a member card — the two cannot both hold: 12px inside an 18px disc overflows its
 *    own circle, so the "accessible" version is the illegible one. Initials are a
 *    graphic identifier, not text to be read: every one of them sits beside, or inside
 *    the accessible name of, an element that spells the person's full name. Raising the
 *    DISC is the real fix where a call site can afford it; cramming the glyphs is not.
 *  * ALPHA IS 17%, not the old `${col}20` (12.5%). On a translucent card the old disc was
 *    all but invisible — the card is already showing the gradient through it.
 *  * WEIGHT AND TRACKING are explicit. Two letters at small sizes need the extra weight
 *    to hold, and `.02em` stops pairs like "MT" reading as one glyph.
 *
 * The colour is still the member's TEAM accent from the roster, at full strength for the
 * text and at 17% for the disc, so the disc identifies the team and the letters the
 * person. Unknown names fall back to a neutral ink rather than to an accent that would
 * claim a team membership the roster does not have.
 */
export function avatarProps(name: string, sz = 22) {
  const m = matchMemberByName(name || '');
  const ini = m ? m.initials : (name || '?').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const col = m ? m.color : 'var(--gl-mut)';
  const fs = Math.round(sz * 0.36);
  return {
    initials: ini,
    style: {
      width: `${sz}px`, height: `${sz}px`,
      // `2b` is 17% of 255. Hex alpha rather than color-mix() because `col` can be a
      // var() reference for the unknown-name fallback, and color-mix() of a var() that
      // resolves to a keyword is invalid at computed-value time — it would drop the
      // whole background rather than degrade.
      background: col.startsWith('var(') ? 'var(--gl-soft)' : `${col}2b`,
      color: col,
      fontSize: `${fs}px`,
      fontWeight: 600,
      letterSpacing: '.02em',
    } as React.CSSProperties,
  };
}

/**
 * Zoho hands task, project, milestone and tasklist names back HTML-ENCODED, and nothing
 * on the way in decoded them: "Workers&#39; Compensation Coverage Check", "Draft &amp;
 * File Q1" and "Research &amp; tracking" rendered with the entity visible on the board,
 * in All Tasks and in the detail panel title.
 *
 * Applied at ONE boundary — fromSwept() in components/AppShell.tsx, where the swept
 * record becomes the Task the views read. Deliberately NOT in toSweptTask(): the sweep's
 * output is cached in Redis and Postgres, so decoding on the way in would leave every
 * already-stored record encoded until the next full sweep, and the two halves of the
 * index would disagree about the same task's name.
 *
 * No DOM (this file is imported by server code and by tools/run_tests.mjs), so the five
 * XML entities are spelled out and the numeric forms are handled generically. Decoding is
 * SINGLE-PASS on purpose: "&amp;#39;" is a literal, correctly-encoded "&#39;" and must
 * stay one, not be unwrapped twice into an apostrophe.
 */
export function decodeEntities(s: string | null | undefined): string {
  if (!s) return '';
  if (!s.includes('&')) return s;          // the overwhelming majority — no work to do
  const NAMED: Record<string, string> = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    const b = body.toLowerCase();
    if (b[0] === '#') {
      const cp = b[1] === 'x' ? parseInt(b.slice(2), 16) : parseInt(b.slice(1), 10);
      // A bad code point (out of range, or a lone surrogate) is left as written rather
      // than turned into a replacement character that hides what the name really was.
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return whole;
      return String.fromCodePoint(cp);
    }
    return NAMED[b] ?? whole;              // an unknown entity is left visible, not eaten
  });
}
