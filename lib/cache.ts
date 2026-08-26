// Zoho endpoint constants and the KV cache contract. Carried over from
// public/_worker.js:24-53 unchanged — each of these is a documented live trap.

export const ZOHO_PROJECTS_BASE = 'https://projectsapi.zoho.in/restapi';
export const ZOHO_TOKEN_URL = 'https://accounts.zoho.in/oauth/v2/token';
export const ZOHO_PORTAL = process.env.ZOHO_PORTAL_NAME || 'bngadvisorsprivateltd';

// v27.9: v3 lives alongside v1 on the same token. Used ONLY for the project map,
// where its stable field names (account/service/partner/projects_cf_0001) beat v1's
// editable custom_fields labels. Tasks stay on v1 — the two versions do not share a
// query grammar, and a contract verified on one does not transfer to the other.
export const ZOHO_V3_BASE = 'https://projectsapi.zoho.in/api/v3';
export const ZOHO_PORTAL_ID = '60037687374';

// TASKS_QUERY ('?index=1&range=200') lived here and is gone. It existed to keep the
// pre-warmer's cache key byte-identical to the browser's first-page task query — an
// invariant that no longer has two sides. The browser makes ZERO Zoho task calls now:
// app/api/roster-tasks/route.ts sweeps the portal-level v3 list server-side and the UI
// reads the swept index. cacheKey/staleKey below are still live, but only for the
// per-task GETs the proxy serves (comments and the like).

// KV cache strategy:
//   Primary cache  (zohocache:…) — 14 min TTL.  Matches the 15-min browser auto-poll.
//   Stale backup   (zohostale:…) — 30 min TTL.  Served when primary expires + Zoho rate-limits.
// Result: browsers NEVER trigger Zoho calls more than once per 14 min across all sessions.
// Even on Zoho rate-limit, users get data from the stale backup instead of an error.
export const ZOHO_CACHE_TTL = 14 * 60;
export const ZOHO_STALE_TTL = 30 * 60;

/** 55 min — comfortably inside Zoho's ~1 h access-token lifetime. */
export const ACCESS_TOKEN_TTL = 3300;
export const PROJECT_META_TTL = 12 * 60 * 60;
export const AUDIT_TTL = 90 * 24 * 60 * 60;

/**
 * THE key the completed portal sweep is stored under. Defined once, here, because it
 * has three readers — app/api/roster-tasks (writer), lib/task-scope.ts (the visibility
 * gate) and app/api/priority-order (the manager rank check) — and all three had it
 * spelled out as a literal. Bumping the version in the writer alone therefore pointed
 * the two readers at a key that no longer exists: task-scope.ts fails CLOSED (every
 * task denied) and priority-order silently drops a manager's whole drag payload. A
 * shape change must move all three at once or it moves none.
 */
export const ROSTER_TASKS_KEY = 'roster_tasks:v3';

/**
 * When the last FULL sweep completed, as epoch ms. Kept apart from the snapshot itself so a
 * caller can ask "how fresh is the board" without pulling several megabytes of tasks to read
 * one timestamp.
 *
 * Lives here rather than in the sweep route because /api/health reads it as well: the sweep
 * writes it, health judges it, and a key defined privately in one of them is how those two
 * drift apart.
 */
export const ROSTER_BUILT_KEY = 'roster_tasks:v3:built';

/**
 * The last time we successfully got real data out of Zoho, epoch ms. Written by BOTH the
 * per-request board reads (app/api/zoho) and the sweep (app/api/roster-tasks).
 *
 * The sweep was added as a writer on 26 Aug 2026 and the omission was not cosmetic: the sweep
 * is now the main Zoho reader, so /api/health could sit at "STALE for 141 minutes" — climbing
 * — straight through a sweep that had just read 158 pages and 6,816 tasks perfectly. An
 * external monitor watching that endpoint would have paged someone about a system that was
 * working, which is the same class of error as the founding incident in reverse.
 */
export const LAST_DATA_OK_KEY = 'last_data_ok';

export const cacheKey = (subPath: string, search: string) => 'zohocache:' + subPath + search;
export const staleKey = (subPath: string, search: string) => 'zohostale:' + subPath + search;

/** Zoho signals throttling in the body, not the status code. */
export function isRateLimited(body: string): boolean {
  return body.includes('THROTTLES') || body.includes('Cannot execute more than');
}

/**
 * How long a throttled caller should wait, in seconds, or null when nothing says.
 *
 * Read from the response HEADERS, which is the one place a server states this as a
 * fact rather than leaving it to be guessed. isRateLimited() above answers *whether*
 * we are throttled by sniffing the body; this answers *for how long*, and the two are
 * independent — Zoho has been observed to send one without the other, so neither may
 * be treated as a precondition for the other.
 *
 * Accepts both forms the spec allows: delta-seconds ("120") and an HTTP date
 * ("Wed, 17 Aug 2026 11:40:00 GMT"). A date in the past clamps to 0 rather than
 * returning a negative wait.
 *
 * Deliberately CAPPED at 15 minutes. An absurd or malformed value must not be able to
 * park this app for hours — the fallback behaviour (serve the stale cache) is good, so
 * a wrong-but-large hint should never win over simply trying again later.
 */
export const MAX_RETRY_AFTER = 15 * 60;

export function retryAfterSeconds(headers: Headers, now: number = Date.now()): number | null {
  const raw = (headers.get('retry-after') || '').trim();
  if (!raw) return null;

  // delta-seconds
  if (/^\d+$/.test(raw)) {
    return Math.min(MAX_RETRY_AFTER, parseInt(raw, 10));
  }

  // HTTP-date
  const at = Date.parse(raw);
  if (Number.isNaN(at)) return null;
  const secs = Math.ceil((at - now) / 1000);
  if (secs <= 0) return 0;
  return Math.min(MAX_RETRY_AFTER, secs);
}
