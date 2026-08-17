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
import { canWrite } from '@/lib/roles';
import { appendAudit, sanitiseIP } from '@/lib/audit';
import { cacheKey, isRateLimited, retryAfterSeconds, staleKey, ZOHO_CACHE_TTL, ZOHO_PROJECTS_BASE, ZOHO_STALE_TTL } from '@/lib/cache';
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

  // ── Role-based write guard ──────────────────────────────────────────────────
  // The proxy token is scoped ZohoProjects.tasks.ALL, so POST / PATCH / DELETE calls
  // execute for real on Zoho regardless of what the client thinks its role is. A
  // member who tampers with client state can trigger write buttons in the UI — this
  // stops the request on the server before it reaches Zoho. Members are read-only.
  if (method !== 'GET' && !canWrite(session.user.role)) {
    console.log(`[Auth] Write BLOCKED role=${session.user.role} method=${method} path=${url.pathname}`);
    return json({ error: 'FORBIDDEN', message: 'Write operations require manager role or above.' }, 403);
  }

  // Buffer the body once: it is needed for the audit peek, the reassign guard, and
  // the replay after a token refresh.
  const contentType = request.headers.get('Content-Type');
  let bodyBuffer: ArrayBuffer | null = null;
  if (['POST', 'PUT', 'PATCH'].includes(method)) bodyBuffer = await request.arrayBuffer();
  const bodyText = bodyBuffer ? new TextDecoder().decode(bodyBuffer) : '';
  const isForm = (contentType || '').toLowerCase().includes('form-urlencoded');

  const subPath = '/' + path.join('/') + (url.pathname.endsWith('/') ? '/' : '');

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
