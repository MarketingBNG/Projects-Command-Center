// Upstash Redis, standing in for the Cloudflare KV namespace ZOHO_KV.
//
// The signatures are deliberately identical to the worker's kvGet/kvPut/kvDelete
// (public/_worker.js:93-118) so every call site ported over unchanged. Key names and
// TTLs are unchanged too — see lib/cache.ts.
//
// kvPut still returns true/false. From the v27.31 note on the original: it used to
// swallow every write failure and return undefined either way, so a caller could not
// tell a stored value from a lost one. That sat under nearly every write in the file
// — tokens, sessions, the sweep accumulator, the project map. Callers that care can
// check; callers that do not are at least no longer lying by omission.

import { Redis } from '@upstash/redis';

let _client: Redis | null = null;

/** Null when the env vars are absent (local dev without a store), which every
 *  helper below tolerates — exactly as the worker tolerated a missing binding. */
export function redis(): Redis | null {
  if (_client) return _client;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  _client = new Redis({ url, token });
  return _client;
}

export async function kvGet(key: string): Promise<string | null> {
  const kv = redis();
  if (!kv) return null;
  try {
    const v = await kv.get<string>(key);
    // Upstash auto-deserialises JSON; every caller here stores and expects strings.
    return v === null || v === undefined ? null : (typeof v === 'string' ? v : JSON.stringify(v));
  } catch {
    return null;
  }
}

export async function kvPut(key: string, value: string, ttlSeconds?: number): Promise<boolean> {
  const kv = redis();
  if (!kv)    { console.error('[KV] put skipped — no binding:', key); return false; }
  if (!value) { console.error('[KV] put skipped — empty value:', key); return false; }
  try {
    if (ttlSeconds) await kv.set(key, value, { ex: ttlSeconds });
    else await kv.set(key, value);
    return true;
  } catch (e) {
    console.error('[KV] PUT FAILED', key, (e as Error).message);
    return false;
  }
}

export async function kvDelete(key: string): Promise<void> {
  const kv = redis();
  if (!kv) return;
  try { await kv.del(key); } catch { /* best effort, as before */ }
}

/**
 * Atomic set-if-absent, for the sweep lock.
 *
 * Needed because the sweep is now driven by whichever browser notices the index is
 * missing. Two people signing in together would otherwise both start sweeping, and
 * the second one buys nothing but a shared trip into Zoho's 100-req/2-min limit —
 * which is the exact failure the server-side sweep was built to end.
 *
 * SET NX is atomic; a read-then-write would race in precisely the window that matters.
 * Returns false when someone else holds the lock. Fails OPEN when there is no store:
 * no store means no cache either, and blocking the only path to data would be worse
 * than a duplicate sweep.
 */
export async function kvLock(key: string, ttlSeconds: number): Promise<boolean> {
  const kv = redis();
  if (!kv) return true;
  try {
    const res = await kv.set(key, String(Date.now()), { nx: true, ex: ttlSeconds });
    return res === 'OK';
  } catch {
    return true;
  }
}
