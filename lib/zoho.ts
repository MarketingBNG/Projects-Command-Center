// Zoho token lifecycle: mint → use → re-mint on 401. Nothing is stored.
// Ported from public/_worker.js:120-205, then simplified.
//
// The port originally kept the access token in Redis under a 55-min TTL, mirroring
// the worker's KV tier. That is gone: the refresh token in the environment is the
// only credential, and an access token at rest bought nothing except another secret
// to protect. It is now minted on demand and passed straight to the Authorization
// header of the outgoing call.
//
// What is NOT gone is the reason isolateCacheClear() existed. From the v27 note:
// the worker's isolate cache replayed a dead token for up to 55 min on every request
// it served — the root cause of "401 forever even after a good token is stored". The
// equivalent here is purgeAccessToken(): on a Zoho 401 the in-memory token is cleared
// BEFORE the re-mint, never after, so nothing can pick the dead one back up.

import { ACCESS_TOKEN_TTL, ZOHO_TOKEN_URL } from './cache.ts';

// v27: previously refresh swallowed Zoho's error entirely (`return data.access_token
// || null`), so a revoked refresh token was indistinguishable from a network blip —
// which is exactly why the outage was undiagnosable. The reason is recorded for
// /api/health to surface.
let _lastRefreshError: string | null = null;
export const lastRefreshError = () => _lastRefreshError;

export async function doRefresh(
  refreshToken: string, clientId: string, clientSecret: string,
): Promise<string | null> {
  if (!refreshToken || !clientId || !clientSecret) {
    _lastRefreshError = !refreshToken ? 'no_refresh_token' : 'no_client_credentials';
    console.log('[Token] refresh skipped —', _lastRefreshError);
    return null;
  }
  try {
    const res = await fetch(ZOHO_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
      }).toString(),
    });
    const data = await res.json().catch(() => ({})) as { access_token?: string; error?: string };
    if (data.access_token) {
      _lastRefreshError = null;
      return data.access_token;
    }
    // Zoho returns HTTP 200 with an {error} body for a revoked/invalid refresh token.
    _lastRefreshError = data.error || `http_${res.status}`;
    console.log('[Token] refresh REJECTED by Zoho —', _lastRefreshError,
      _lastRefreshError === 'invalid_code'
        ? '(refresh token revoked — a new Self Client code is required)' : '');
    return null;
  } catch (err) {
    _lastRefreshError = 'network_error';
    console.error('[Token] refresh network error:', (err as Error).message);
    return null;
  }
}

export interface TokenResult { token: string | null; source: string }

// ── The access token is never stored ────────────────────────────────────────
// It used to live in Redis under 'access_token' with a 55-min TTL. It no longer
// does. The token is minted from the refresh token in the environment, held in a
// module variable, and attached to the Authorization header of the outgoing Zoho
// call. Nothing is written anywhere.
//
// The refresh token is the only real credential, and it lives in ZOHO_REFRESH_TOKEN.
// A stored access token was a 55-minute derivative of it — one more secret at rest
// for no gain now that request volume no longer justifies avoiding the mint call.
//
// The module variable is a per-instance memo, not storage: it exists so a request
// making several Zoho calls mints once rather than once per call, and dies with the
// instance. It expires early (see MEMO_MS) so a token is never replayed past Zoho's
// own ~1 h lifetime — the failure mode the old isolate cache caused.
let _memoToken: string | null = null;
let _memoExpiry = 0;

const MEMO_MS = ACCESS_TOKEN_TTL * 1000;

/** A usable token: the live memo, or a freshly minted one. */
export async function getAccessToken(): Promise<TokenResult> {
  if (_memoToken && Date.now() < _memoExpiry) return { token: _memoToken, source: 'memo' };

  const minted = await refreshAndPersist();
  if (minted) return { token: minted, source: 'minted' };

  // No ZOHO_ACCESS_TOKEN fallback any more. A hand-pasted access token is expired
  // within the hour, and minting from the refresh token is now the only path — if
  // that fails, lastRefreshError() says why, which a stale pasted token only masked.
  return { token: null, source: 'none' };
}

/** Drop a token known to be dead, so nothing can replay it while we refresh. */
export async function purgeAccessToken(): Promise<void> {
  _memoToken = null;
  _memoExpiry = 0;
}

/** Mints a fresh access token from the refresh token. Persists nothing — the name is
 *  kept because every call site reads as "get me a new one". */
export async function refreshAndPersist(): Promise<string | null> {
  const refreshToken = (process.env.ZOHO_REFRESH_TOKEN || '').trim();
  const clientId = (process.env.ZOHO_CLIENT_ID || '').trim();
  const clientSecret = (process.env.ZOHO_CLIENT_SECRET || '').trim();

  const newToken = await doRefresh(refreshToken, clientId, clientSecret);
  if (newToken) {
    _memoToken = newToken;
    _memoExpiry = Date.now() + MEMO_MS;
    console.log('[Zoho] Token minted');
  } else {
    // The mint failed, so whatever we were holding is definitively dead. Clearing it
    // stops every later request in this instance replaying it.
    await purgeAccessToken();
    console.log('[Zoho] Mint failed — cleared token');
  }
  return newToken;
}
