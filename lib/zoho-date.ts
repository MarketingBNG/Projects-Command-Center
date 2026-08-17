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

/**
 * ISO "YYYY-MM-DD" → Zoho "MM-DD-YYYY".
 *
 * Returns null for anything that is not a well-formed ISO day, INCLUDING the empty
 * string. Callers must treat null as "do not send this field" rather than as a
 * cleared date: silently posting a malformed or empty due date would either be
 * rejected by Zoho or, worse, wipe a date the user never touched.
 */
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
 * Zoho "MM-DD-YYYY" → ISO "YYYY-MM-DD", for pre-filling a date input from a task.
 * Anything already ISO is passed straight through; anything else returns '' so the
 * input renders empty rather than showing a date the picker cannot represent.
 */
export function toIsoDate(raw: string | null | undefined): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (ISO_DAY.test(s)) return s;
  const m = s.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (m) return `${m[3]}-${m[1]}-${m[2]}`;
  return '';
}
