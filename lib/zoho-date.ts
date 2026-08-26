import { istDayNumFromMs } from './format.ts';
// Date formatting for Zoho Projects WRITES.
//
// Reads and writes do not use the same string. Everything inside this app speaks
// ISO "YYYY-MM-DD" — that is what <input type="date"> emits, what the leave list
// stores, and what boardDueDayNum() parses first. The v1 task endpoint we write to
// wants US "MM-DD-YYYY".
//
// The evidence for MM-DD-YYYY is in this repo, not assumed: parseDate() in
// lib/format.ts carries an explicit `^(\d{2})-(\d{2})-(\d{4})$` branch that reads the
// FIRST pair as the month. That branch exists because the portal's task payloads come
// back in that shape, and Zoho's task API is symmetric on this field.
//
// It is still the one contract in this file that has NOT been probed live against a
// write — see the note on the due-date save in components/AppShell.tsx. The
// conversion is isolated here, and unit-tested in tools/test_zoho_date.mjs, so that
// when it is verified there is exactly one line to correct.

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** India is +5:30 and has no DST, so a fixed offset is exact, not an approximation. */
const IST_OFFSET_MS = 5.5 * 3600 * 1000;

/**
 * ISO "YYYY-MM-DD" → Zoho "MM-DD-YYYY".
 *
 * Returns null for anything that is not a well-formed ISO day, INCLUDING the empty
 * string. Callers must treat null as "do not send this field" rather than as a
 * cleared date: silently posting a malformed or empty due date would either be
 * rejected by Zoho or, worse, wipe a date the user never touched.
 */
/**
 * Today as an IST YYYY-MM-DD.
 *
 * ONE DEFINITION. This existed twice, in two components, with two different spellings of
 * the same arithmetic: TaskTable went through istDayNumFromMs (the shared IST day helper)
 * and useLeaveEmails did a bare `now + 5.5h` offset. They agree today, which is exactly
 * how that kind of duplicate survives — until one of them is "fixed" for a DST or offset
 * edge the other does not know about. It goes through istDayNumFromMs, which is the rule
 * every date-driven view in this app already compares against.
 *
 * `now` is a parameter so callers in a render path can pass a value they already hold
 * rather than reading the clock: Date.now() inside a component body is an impure render
 * (see react-hooks/purity), and this function must not be the thing that makes a caller
 * impure. Event handlers may call it with no argument.
 */
export function istTodayIso(now: number = Date.now()): string {
  return new Date(istDayNumFromMs(now) * 86400000).toISOString().slice(0, 10);
}

export function toZohoDate(iso: string | null | undefined): string | null {
  const m = String(iso || '').match(ISO_DAY);
  if (!m) return null;
  const [, y, mo, d] = m;
  // Reject impossible days before they reach Zoho, which answers a malformed date
  // with a generic 400 that tells the user nothing.
  const month = Number(mo), day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${mo}-${d}-${y}`;
}

/**
 * A Zoho due date in any shape this portal produces → ISO "YYYY-MM-DD", for pre-filling
 * a date input from a task.
 *
 * THE TIMESTAMP CASE IS NOT OPTIONAL. v1 returned "MM-DD-YYYY" and this function
 * handled exactly that plus a bare ISO day. The board now reads tasks from v3, which
 * returns a full instant — "2025-07-09T12:30:00.000Z" — and that matched neither branch,
 * so this returned '' for EVERY dated task. Consequences, both seen on screen: the
 * detail panel's date input rendered empty, and the panel printed "No due date — this
 * task sits in the board's No Date column" underneath it, for a task Zoho says is due on
 * the 9th. A UI that states a date does not exist, because it could not parse the date,
 * is the worst kind of wrong.
 *
 * The instant is converted to its IST CALENDAR DAY, not sliced. Slicing the first ten
 * characters is right for the 12:30Z stamps this portal happens to use (18:00 IST, same
 * day) and silently wrong for anything after 18:30 UTC, which lands on the next day in
 * IST. This is the same rule dueDayNum() in lib/format.ts applies, so the panel and the
 * board agree about which day a task is due — they must, or the input shows one date
 * while the Overdue column counts another.
 *
 * Anything unrecognisable still returns '' so the input renders empty rather than
 * showing a date the picker cannot represent.
 */
export function toIsoDate(raw: string | null | undefined): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (ISO_DAY.test(s)) return s;                      // already a bare ISO day
  const m = s.match(/^(\d{2})-(\d{2})-(\d{4})$/);     // v1's MM-DD-YYYY
  if (m) return `${m[3]}-${m[1]}-${m[2]}`;
  // v3's full instant. Parsed, shifted into IST, then read back as a calendar day.
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const t = Date.parse(s);
    if (!Number.isNaN(t)) return new Date(t + IST_OFFSET_MS).toISOString().slice(0, 10);
  }
  return '';
}
