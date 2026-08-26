// Conditional GET, for the two endpoints that dominate this app's transfer.
//
// THE NUMBERS THIS EXISTS FOR. Measured 26 Aug 2026 against the recorded fixture:
//   /api/roster-tasks?open=1   1,361 kB
//   /api/projects/meta         1,740 kB
// AppShell re-fetches the first every 30s while the tab is visible (LIVE_REFRESH_MS)
// with cache: 'no-store', and neither route set a validator. An eight-hour session is
// ~960 requests for a document that only changes when a SWEEP completes — twice daily
// from the scheduled workflow, plus partner-triggered self-heal. So ~99% of those
// responses were byte-identical, and each one also cost a full JSON.parse plus a React
// reconcile of ~2,274 tasks.
//
// A 304 fixes both halves: no body on the wire, and the client can skip the dispatch
// entirely (see loadTasks) so the reconcile never happens either.
//
// WHY THE BODY IS HASHED RATHER THAN A STORED BUILD STAMP. The obvious cheaper move is
// to reuse ROSTER_BUILT_KEY as the validator. It is WRONG here, because neither route
// returns the cached document:
//   * /api/roster-tasks?open=1 re-serialises a FILTERED array, and ?open=1 and the
//     unfiltered form must not share a validator.
//   * /api/projects/meta runs scopeProjectMeta() per caller, so a member and a partner
//     get different bytes from the same cache entry. A shared build stamp would let a
//     member's 304 be answered against a partner's copy — a data leak dressed as a
//     cache optimisation.
// Hashing what is actually about to be sent cannot make that mistake: the validator is
// derived from the response, so it is per-caller correct by construction.
//
// Cost is ~3-5ms of SHA-1 over 1.4 MB, against 1.4 MB of transfer and a full reconcile.

import { createHash, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';

/**
 * A STRONG validator over the exact bytes to be sent.
 *
 * Strong, not weak (no W/ prefix): these responses are byte-for-byte reproducible, and
 * a weak validator would forbid the range requests and delta encodings a CDN may want
 * later for no gain today.
 */
export function etagOf(body: string): string {
  return `"${createHash('sha1').update(body).digest('base64url')}"`;
}

/**
 * True when the caller already holds this exact body.
 *
 * If-None-Match is a LIST and may carry the '*' wildcard, so it is parsed rather than
 * string-compared — a client sending two cached tags (or a proxy merging them) would
 * otherwise never match and the whole mechanism would silently do nothing, which is the
 * failure mode a cache header is most likely to have and least likely to be noticed.
 */
export function matchesEtag(request: NextRequest, etag: string): boolean {
  const raw = request.headers.get('if-none-match');
  if (!raw) return false;
  if (raw.trim() === '*') return true;
  return raw.split(',').some((candidate) => {
    const t = candidate.trim();
    // A client may echo a strong tag back weakly; RFC 9110 says compare weakly here.
    return t === etag || t === `W/${etag}` || `W/${t}` === etag;
  });
}

/**
 * Answer a GET with 304 when the caller's copy is current, or 200 with a validator.
 *
 * Cache-Control is `private, no-cache` on purpose, and the two halves matter:
 *   private  — these bodies are SCOPED PER CALLER (see the note above). A shared cache
 *              must never hold one and serve it to someone else.
 *   no-cache — "you may store this, but revalidate every time". NOT no-store, which
 *              would forbid storing it at all and make the ETag useless; and not
 *              max-age, which would let a browser serve a stale board from memory
 *              without asking — the one behaviour this whole app is built to prevent.
 */
export function conditional(
  request: NextRequest,
  body: string,
  extra: Record<string, string> = {},
): NextResponse {
  const etag = etagOf(body);
  const headers = { ETag: etag, 'Cache-Control': 'private, no-cache', ...extra };

  if (matchesEtag(request, etag)) {
    // 304 must carry the validator and no body. `null` body with status 304 is required —
    // constructing a Response with a body on a null-body status throws a TypeError.
    return new NextResponse(null, { status: 304, headers });
  }

  return new NextResponse(body, {
    status: 200,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

/**
 * The shared key a scheduled job authenticates with, compared in constant time.
 *
 * ONE DEFINITION. This predicate was copied verbatim into app/api/roster-tasks and
 * app/api/integrity-sweep, and gating /api/health needed a third copy — which is the
 * exact drift the roster consolidation in lib/auth.ts exists to prevent. Two spellings
 * of an auth check is two places for one of them to be loosened by accident.
 *
 * It lives HERE rather than in lib/auth.ts on purpose: lib/auth.ts pulls in next-auth,
 * which makes it unimportable from the pure-logic test suites in tools/. This module has
 * no such dependency, so the check is reachable by a test.
 *
 * timingSafeEqual, not ===. String comparison short-circuits on the first differing
 * byte, so the time it takes leaks a prefix. Recovering a secret that way across the
 * public internet against a serverless function is not a realistic attack, and that is
 * the honest severity — but the correct comparison costs nothing and removes the need to
 * keep making that argument.
 *
 * The lengths are compared FIRST because timingSafeEqual throws on a length mismatch
 * rather than returning false. That comparison is not itself constant-time, so a caller
 * can still learn the secret's length; that is unavoidable without padding and is not
 * worth the complexity.
 *
 * x-cron-key IS NO LONGER ACCEPTED. It was a second header carrying the same secret, and
 * a bare header is far more likely to be captured in a proxy or platform access log than
 * an Authorization one, which sensible log pipelines already redact. Everything in this
 * repo that calls these endpoints sends Authorization: Bearer — see
 * .github/workflows/warm-index.yml and continueSweep() in the sweep route — so nothing
 * loses access.
 *
 * No secret configured means NO keyed caller. Returning true there would turn an unset
 * environment variable into an open door on the sweep and the integrity pass.
 */
export function isKeyedCaller(request: { headers: { get(name: string): string | null } }): boolean {
  const secret = (process.env.CRON_SECRET || '').trim();
  if (!secret) return false;
  const offered = (request.headers.get('authorization') || '').trim();
  const expected = `Bearer ${secret}`;
  if (offered.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(offered), Buffer.from(expected));
}
