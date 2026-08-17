// The no-log alert, as a pure model.
//
// This feature NAMES PEOPLE as not having logged time. That makes its failure mode
// asymmetric: a missed alert is a nuisance, a false alert is an accusation. The old
// timelogAlertHtml() built an HTML string; splitting the DECISION from the RENDER is
// what lets the accusation rules be tested without a DOM, and stops a JSX refactor
// from quietly changing the wording.
//
// Copy is part of the contract, not decoration:
//   * "No time entries found" — never "did not work". Leave, holidays, part-time and
//     time logged in another system are all invisible here.
//   * the literal date range, never the vague "this week".
//   * a member must never see the roster. A nudge is personal; a list is oversight.

export interface TimelogPerson {
  name: string;
  email: string;
  hours: number;
  /** True for anyone exempt, so the personal warning never fires for someone who
   *  has no Zoho account to log in. */
  logged: boolean;
  canLogTime?: boolean;
}

export interface TimelogStatus {
  complete: boolean;
  window: { from: string; to: string; days: number };
  builtAt?: string;
  roster: TimelogPerson[];
  notAssessed?: { name: string; reason: string }[];
}

export interface TimelogAlert {
  /** The viewer's own "nothing recorded against you" warning. */
  mine: { range: string; asOf: string } | null;
  /** Full-access only: the people with no entries. Never populated for a member. */
  missing: { range: string; asOf: string; people: string[]; notAssessed: { name: string; reason: string }[] } | null;
  /** Full-access only, shown instead of `missing` when nobody is missing. */
  allClear: { range: string; notAssessed: { name: string; reason: string }[] } | null;
}

export function timelogAsOf(d: { builtAt?: string }): string {
  if (!d.builtAt) return '';
  const t = new Date(d.builtAt);
  if (isNaN(t.getTime())) return '';
  return t.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
}

const EMPTY: TimelogAlert = { mine: null, missing: null, allClear: null };

export function buildTimelogAlert(
  status: TimelogStatus | null | undefined,
  myEmail: string,
  fullAccess: boolean,
): TimelogAlert {
  const d = status;
  // Guard here as well as in the loader. The guard belongs at the point of harm, so a
  // future cache or retry path cannot reintroduce false accusations by handing this
  // a partial sweep.
  if (!d || !d.complete || !Array.isArray(d.roster)) return EMPTY;

  const me = (myEmail || '').toLowerCase();
  const mineRow = d.roster.find((r) => r.email.toLowerCase() === me);
  const asOf = timelogAsOf(d);
  const range = `${d.window.from} to ${d.window.to}`;
  const out: TimelogAlert = { mine: null, missing: null, allClear: null };

  if (mineRow && !mineRow.logged) out.mine = { range, asOf };

  if (fullAccess) {
    const missing = d.roster.filter((r) => !r.logged);
    const notAssessed = Array.isArray(d.notAssessed) ? d.notAssessed : [];
    if (missing.length) {
      out.missing = { range, asOf, people: missing.map((r) => r.name), notAssessed };
    } else {
      // Nobody missing — no alarm, but partners still need a way in to record leave
      // BEFORE someone is wrongly flagged. One quiet line, not a banner.
      out.allClear = { range, notAssessed };
    }
  }
  return out;
}

// ── Copy, kept next to the model so the wording is testable ───────────────────
export const TIMELOG_COPY = {
  mineTitle: (range: string) => `No time entries found for you, ${range}.`,
  mineBody: "Zoho Projects has nothing recorded against your account for those dates. " +
            "If you logged it elsewhere or were on leave, this won't know.",
  mineButton: "I've logged it — recheck",
  mineAsOf: (asOf: string) => `Checked at ${asOf} IST.`,
  missingTitle: (range: string) => `No Zoho time entries found — ${range}`,
  missingCount: (n: number) => `${n} ${n === 1 ? 'person' : 'people'}:`,
  missingBody: 'Each of these people is seeing this same message on their own screen. ' +
               'Approved leave IS excluded — if any of these were off, add them via ',
  missingBodyAfter: ' and they drop off. This still cannot see part-time hours or time ' +
                    'logged in another system. Check before raising it.',
  missingAsOf: (asOf: string) => ` Built at ${asOf} IST.`,
  notAssessed: (list: { name: string; reason: string }[]) =>
    'Not assessed: ' + list.map((n) => `${n.name} (${n.reason})`).join(', '),
  leaveButton: '🌴 Manage leave',
  allClear: (range: string) => `🌴 Everyone accounted for, ${range}.`,
} as const;

/** Flattens an alert to the plain text a viewer would read. Used by the tests to
 *  assert on copy without a DOM, and nowhere in the app itself. */
export function timelogAlertText(a: TimelogAlert): string {
  const parts: string[] = [];
  if (a.mine) {
    parts.push(TIMELOG_COPY.mineTitle(a.mine.range), TIMELOG_COPY.mineBody, TIMELOG_COPY.mineButton);
    if (a.mine.asOf) parts.push(TIMELOG_COPY.mineAsOf(a.mine.asOf));
  }
  if (a.missing) {
    parts.push(TIMELOG_COPY.missingTitle(a.missing.range),
               TIMELOG_COPY.missingCount(a.missing.people.length),
               a.missing.people.join(', '),
               TIMELOG_COPY.missingBody + TIMELOG_COPY.leaveButton + TIMELOG_COPY.missingBodyAfter);
    if (a.missing.asOf) parts.push(TIMELOG_COPY.missingAsOf(a.missing.asOf));
    if (a.missing.notAssessed.length) parts.push(TIMELOG_COPY.notAssessed(a.missing.notAssessed));
  }
  if (a.allClear) {
    parts.push(TIMELOG_COPY.allClear(a.allClear.range), TIMELOG_COPY.leaveButton);
    if (a.allClear.notAssessed.length) {
      parts.push('· not assessed: ' + a.allClear.notAssessed.map((n) => n.name).join(', '));
    }
  }
  return parts.join(' ');
}
