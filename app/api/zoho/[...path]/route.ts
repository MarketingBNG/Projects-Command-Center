// Zoho Projects proxy. Port of public/_worker.js:735-1032.
//
// Same responsibilities, same order: session gate → role write-guard → audit append
// → reassign kill switch → token resolve → KV cache → fetch → refresh-on-401 → cache
// write / stale fallback.
//
// The auth tier is the one substantive change: the shared-password cookie session and
// the legacy HMAC X-Session-Token are both gone, replaced by the NextAuth session. The
// v27.5 "fail CLOSED" rule survives that change intact — a request that cannot prove a
// role is not allowed to mutate Zoho. It is now simply the default, because there is
// no longer a role-less session type to leak through.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { canWrite, isFullAccess } from '@/lib/roles';
import { taskIsInScope } from '@/lib/task-scope';
import { appendAudit, sanitiseIP } from '@/lib/audit';
import { cacheKey, isRateLimited, retryAfterSeconds, staleKey, ZOHO_CACHE_TTL, ZOHO_PROJECTS_BASE, ZOHO_STALE_TTL } from '@/lib/cache';
import { rateLimit } from '@/lib/ratelimit';
import { kvGet, kvPut } from '@/lib/redis';
import { getAccessToken, purgeAccessToken, refreshAndPersist } from '@/lib/zoho';

const json = (body: unknown, status: number, extra?: Record<string, string>) =>
  NextResponse.json(body, { status, headers: extra });

async function proxy(request: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const url = new URL(request.url);
  const method = request.method;

  // ── Session guard — reject anonymous callers ────────────────────────────────
  const session = await getSession();
  if (!session?.user?.email) {
    console.log(`[Auth] Zoho proxy DENIED ip=${sanitiseIP(request.headers.get('x-forwarded-for'))}`);
    return json({ error: 'SESSION_EXPIRED' }, 401);
  }

  // ── Read scope for non-seniors (v27.62 QA M2b, tightened in v27.72) ─────────
  // The write guard below asks "may this role write at all". This asks the narrower
  // question the board already answers: does this task belong to someone the viewer may
  // see. Without it, any signed-in member could read any task in the portal by id, or
  // enumerate a whole project, through a hand-made /api/zoho GET.
  //
  // partner/controller read everything. For everyone else:
  //   * a SINGLE task read is allowed only for a task their team owns — this keeps the
  //     detail-panel comments working for their own work.
  //   * a project task LIST is denied outright. Even a project they legitimately work in
  //     leaks cross-team co-owned tasks, because the raw Zoho response is not
  //     owner-filtered and 76% of tasks here have more than one owner. Their own work
  //     reaches them through the scoped roster feed instead.
  if (method === 'GET' && !isFullAccess(session.user.role)) {
    const single = url.pathname.match(/\/tasks\/(\d+)(?:\/|$)/);
    if (single) {
      if (!(await taskIsInScope(single[1], session.user))) {
        console.log(`[Auth] READ BLOCKED cross-team ${session.user.email} task=${single[1]}`);
        return json({ error: 'FORBIDDEN', message: 'You can only view tasks your own team owns.' }, 403);
      }
    } else {
      const list = url.pathname.match(/\/projects\/(\d+)\/tasks\/?$/);
      if (list) {
        console.log(`[Auth] READ BLOCKED project-tasks-list ${session.user.email} project=${list[1]}`);
        return json({ error: 'FORBIDDEN', message: 'Your board already shows your team; raw project task lists are partner-only.' }, 403);
      }
    }
  }

  // ── Role-based write guard ──────────────────────────────────────────────────
  // The proxy token is scoped ZohoProjects.tasks.ALL, so POST / PATCH / DELETE calls
  // execute for real on Zoho regardless of what the client thinks its role is. A
  // member who tampers with client state can trigger write buttons in the UI — this
  // stops the request on the server before it reaches Zoho. Members are read-only.
  if (method !== 'GET' && !canWrite(session.user.role)) {
    console.log(`[Auth] Write BLOCKED role=${session.user.role} method=${method} path=${url.pathname}`);
    return json({ error: 'FORBIDDEN', message: 'Write operations require manager role or above.' }, 403);
  }

  // ── Manager writes are scoped to their own team (v27.60) ────────────────────
  // canWrite() above only answers "may this role write at all". It let a team leader
  // edit ANY task in the portal, including another team's client work — the leader has
  // no way to see those tasks on their board, but the proxy passes the id straight
  // through to a token scoped ZohoProjects.tasks.ALL, so a crafted request wrote fine.
  //
  // partner/controller stay unscoped. A manager may write only to a task the roster
  // attributes to someone they can see.
  //
  // FAIL-CLOSED, including for a task too new to have been swept: taskIsInScope returns
  // false when the index cannot attribute the task, so the manager gets a clear refusal
  // and can retry after the next sweep. Allowing the write instead would mean an
  // unattributable task is writable by everyone, which is exactly backwards.
  if (method !== 'GET' && !isFullAccess(session.user.role)) {
    const target = url.pathname.match(/\/tasks\/(\d+)(?:\/|$)/);
    if (target && !(await taskIsInScope(target[1], session.user))) {
      console.log(`[Auth] Write BLOCKED cross-team ${session.user.email} task=${target[1]}`);
      return json({
        error: 'FORBIDDEN',
        message: 'You can only change tasks your own team owns.',
      }, 403);
    }
  }

  // Rate limit, after the permission checks and before anything is spent. Generous
  // enough for a sequential bulk reschedule (twenty-plus writes in a burst) — the job is
  // to stop a loop, not to shape a leader's traffic. See lib/ratelimit.ts.
  if (method !== 'GET') {
    const limited = await rateLimit('zohoWrite', session.user.email);
    if (limited) return limited;
  }

  // Buffer the body once: it is needed for the audit peek, the reassign guard, and
  // the replay after a token refresh.
  const contentType = request.headers.get('Content-Type');
  let bodyBuffer: ArrayBuffer | null = null;
  if (['POST', 'PUT', 'PATCH'].includes(method)) bodyBuffer = await request.arrayBuffer();
  const bodyText = bodyBuffer ? new TextDecoder().decode(bodyBuffer) : '';
  const isForm = (contentType || '').toLowerCase().includes('form-urlencoded');

  // TRAILING SLASH IS PART OF THE v1 CONTRACT, and it must be reasserted here rather
  // than carried through from the caller.
  //
  // Measured against live Zoho, 25 Aug 2026 — the same task, the same token, one
  // character apart:
  //   /restapi/portal/{p}/projects/{P}/tasks/{T}/comments/  -> 204 (no comments)
  //   /restapi/portal/{p}/projects/{P}/tasks/{T}/comments   -> 400 {"code":6891,
  //                                                            "message":"Given URL is wrong"}
  // The detail panel asks for the slashed form, but Next normalises the trailing slash
  // off the incoming request before this route sees it (`trailingSlash` is false), so
  // `url.pathname.endsWith('/')` was ALWAYS false and the slash could never be
  // preserved. Every comment fetch in the app answered 400, and the panel showed
  // "Could not load comments" on every task — including tasks that simply have none,
  // which is a different fact and the one it should have been reporting.
  //
  // Appended unconditionally: this base is v1-only (v3 traffic goes through the typed
  // routes in app/api/task, /api/projects/meta and /api/timelogs), every v1 collection
  // and record path takes the slash — verified on /projects/, /tasks/{id}/ and
  // /comments/ — and the query string is appended after it, which v1 also accepts
  // (/comments/?index=1&range=5 -> 204).
  const raw = '/' + path.join('/');
  const subPath = raw.endsWith('/') ? raw : raw + '/';

  // ── Write log ───────────────────────────────────────────────────────────────
  let auditFailed = false;
  if (method !== 'GET') {
    const ok = await appendAudit({
      ts: new Date().toISOString(),
      actor: session.user.email,
      method,
      path: subPath,
      fields: isForm ? [...new URLSearchParams(bodyText).keys()].join(',') : '',
      ip: sanitiseIP(request.headers.get('x-forwarded-for')),
    });
    auditFailed = !ok;
  }

  // ── v27.22 KILL SWITCH: reassignment is disabled ────────────────────────────
  // `person_responsible` REPLACES the owner set on a Zoho task. 76% of tasks in this
  // portal are co-owned (mean 2.33 owners, up to 6), so a single reassign silently
  // strips every other owner from a client engagement — and the board looks correct
  // afterwards, because the card simply moves. Nobody would notice until someone says
  // "that task vanished from my list".
  //
  // Blocked at the SERVER, not by hiding the button: a stale tab, a cached page or a
  // direct call would all bypass a UI-only guard.
  //
  // Re-enable only with add/remove semantics: adding the target owner and removing
  // solely the person the task was dragged FROM. Never a blanket set.
  if (method !== 'GET' && isForm && /(^|&)person_responsible=/.test(bodyText)) {
    console.log('[Guard] BLOCKED person_responsible write — reassign is disabled');
    return json({
      error: 'REASSIGN_DISABLED',
      message: 'Reassignment is temporarily disabled. It would have removed the other owners from this task — 76% of tasks here have more than one owner. It will return once it adds an owner instead of replacing them.',
    }, 409);
  }

  // ── Token ───────────────────────────────────────────────────────────────────
  const { token: serverToken, source } = await getAccessToken();
  if (!serverToken) {
    return json({ error: 'No Zoho token. The service token needs to be re-issued.' }, 401);
  }
  let auth = `Zoho-oauthtoken ${serverToken}`;

  const zohoUrl = ZOHO_PROJECTS_BASE + subPath + url.search;

  // ── Server-side response cache ──────────────────────────────────────────────
  // Primary (zohocache:…, 14-min TTL) + stale backup (zohostale:…, 30-min TTL).
  // On cache MISS + Zoho rate-limit: serve stale instead of returning an error.
  const isCacheableGET = method === 'GET' && subPath.includes('/tasks/');
  const primaryKey = cacheKey(subPath, url.search || '');
  const backupKey = staleKey(subPath, url.search || '');

  if (isCacheableGET) {
    const cached = await kvGet(primaryKey);
    if (cached) {
      console.log('[Zoho] cache HIT:', subPath);
      return new NextResponse(cached, {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'X-Cache': 'HIT' },
      });
    }
    console.log('[Zoho] cache MISS:', subPath);
  }

  const buildInit = (authHeader: string): RequestInit => {
    const headers: Record<string, string> = { Authorization: authHeader, Accept: 'application/json' };
    if (bodyBuffer !== null && contentType) headers['Content-Type'] = contentType;
    return { method, headers, ...(bodyBuffer !== null ? { body: bodyBuffer } : {}) };
  };

  try {
    let zohoRes = await fetch(zohoUrl, buildInit(auth));

    // ── Auto-refresh on 401 ───────────────────────────────────────────────────
    // access_tokens expire after ~1 hour. On 401 we refresh via the stored
    // refresh_token, persist the new token, and retry. The browser never sees the
    // failure — it always gets a valid response.
    if (zohoRes.status === 401) {
      console.log(`[Zoho] 401 (source: ${source}) — refreshing token…`);
      // Drop the rejected token FIRST. Otherwise a concurrent request re-reads the
      // dead token from the store while we are still refreshing.
      await purgeAccessToken();
      const newToken = await refreshAndPersist();
      if (newToken) {
        auth = `Zoho-oauthtoken ${newToken}`;
        zohoRes = await fetch(zohoUrl, buildInit(auth));
        console.log('[Zoho] Retried with refreshed token — status:', zohoRes.status);
      }
    }

    const body = await zohoRes.text();

    if (isCacheableGET) {
      if (zohoRes.ok) {
        // Dual-write: primary (14 min) + stale backup (30 min).
        // last_data_ok stamps the last time real Zoho data was successfully served.
        // This is the signal the whole project was missing: the founding failure was
        // NOT an error — it was 78 days of stale data rendering perfectly while every
        // request "succeeded". Anything that only watches for errors would have
        // stayed silent through the entire incident.
        await Promise.all([
          kvPut(primaryKey, body, ZOHO_CACHE_TTL),
          kvPut(backupKey, body, ZOHO_STALE_TTL),
          kvPut('last_data_ok', String(Date.now())),
        ]);
        console.log('[Zoho] cache SET:', subPath, `(primary ${ZOHO_CACHE_TTL}s, stale ${ZOHO_STALE_TTL}s)`);
      } else if (isRateLimited(body)) {
        // Rate-limited by Zoho — serve the stale backup instead of an error. This is
        // what prevents the "0 tasks" problem when Zoho throttles us.
        //
        // Retry-After, when Zoho sends it, is the only authoritative statement of how
        // long to wait; everything else is a guess. It is passed through on BOTH paths
        // below rather than only on the error, because the caller needs it most when
        // the response looked fine: a 200 carrying stale data gives no other hint that
        // a retry is pointless for the next two minutes.
        const wait = retryAfterSeconds(zohoRes.headers);
        const waitHeader: Record<string, string> = wait === null ? {} : { 'Retry-After': String(wait) };

        const stale = await kvGet(backupKey);
        if (stale) {
          console.log('[Zoho] rate-limited — serving stale cache for:', subPath,
            wait === null ? '(no Retry-After)' : `(retry after ${wait}s)`);
          return new NextResponse(stale, {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'X-Cache': 'STALE', ...waitHeader },
          });
        }

        // Nothing to fall back on. Say so as 429 with the wait attached, rather than
        // relaying Zoho's 200-with-a-throttle-body — a success status on a throttle is
        // exactly how "0 tasks" became indistinguishable from "no work assigned".
        console.log('[Zoho] rate-limited AND no stale cache for:', subPath);
        return json({
          error: 'RATE_LIMITED',
          message: wait === null
            ? 'Zoho is rate-limiting this dashboard and there is no cached copy to fall back on. Try again in a couple of minutes.'
            : `Zoho is rate-limiting this dashboard and there is no cached copy to fall back on. Try again in about ${wait >= 60 ? `${Math.ceil(wait / 60)} minute(s)` : `${wait} seconds`}.`,
          retryAfter: wait,
        }, 429, { ...waitHeader, ...(auditFailed ? { 'X-Audit-Failed': '1' } : {}) });
      }
    }

    // 204 IS AN ANSWER, NOT AN ERROR. v1 replies 204 with an empty body for an empty
    // collection — a task with no comments is the common case here. Relaying it as-is
    // threw: constructing a Response with a null-body status and a body is a TypeError,
    // so it fell into the catch below and the caller was told "Zoho API request failed"
    // for a task that was simply uncommented. Answered as an empty JSON document
    // instead, which is what every caller of this proxy already parses.
    if (zohoRes.status === 204 || !body) {
      return json({}, 200, {
        'X-Zoho-Empty': '1',
        ...(auditFailed ? { 'X-Audit-Failed': '1' } : {}),
      });
    }

    return new NextResponse(body, {
      status: zohoRes.status,
      headers: {
        'Content-Type': 'application/json',
        ...(auditFailed ? { 'X-Audit-Failed': '1' } : {}),
      },
    });
  } catch (err) {
    console.error('[Zoho] proxy error:', (err as Error).message);
    return json({ error: 'Zoho API request failed. Please try again.' }, 502);
  }
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
