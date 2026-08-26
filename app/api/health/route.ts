// Uptime / config probe. Port of public/_worker.js:1913-1976.
//
// The 503 is deliberate and must stay. v27.11: stale data is a FAILURE, not a
// warning. A monitor that only checks for errors would have stayed silent for all 78
// days of the original incident, because serving stale data succeeded — every request
// returned 200 while the dashboard showed numbers that were months old. Staleness is
// therefore a first-class failure condition here, and an external monitor watching
// this endpoint must go red while the dashboard is quietly serving old numbers.

import { NextRequest, NextResponse } from 'next/server';
import { isKeyedCaller } from '@/lib/http';
import { kvGet, redis } from '@/lib/redis';
import { LAST_DATA_OK_KEY, ROSTER_BUILT_KEY } from '@/lib/cache';
import { BOARD_STALE_MS } from '@/lib/freshness';
import { dbConfigError, hasDb, prisma } from '@/lib/prisma';
import { lastRefreshError } from '@/lib/zoho';

export const dynamic = 'force-dynamic';

// The browser polls every 15 min and the primary cache is 14 min, so anything beyond
// ~90 min means nobody is successfully reaching Zoho.
const STALE_AFTER_MIN = 90;

/**
 * The board is only ever as fresh as the last COMPLETED sweep, so that age is a first-class
 * check here and not a detail — and it is the SAME threshold the banner uses (BOARD_STALE_MS
 * in lib/freshness.ts), because a monitor that disagrees with what the partners are looking at
 * is worse than no monitor.
 *
 * Added 26 Aug 2026. This endpoint watched only last_data_ok, which no sweep wrote, so it
 * could not see the failure that actually happened: the sweep self-continuation died, the
 * board sat two hours stale, and health said nothing about it either way.
 */
const SNAPSHOT_STALE_AFTER_MIN = Math.round(BOARD_STALE_MS / 60000);

export async function GET(request: NextRequest) {
  const hasKv = !!redis();
  const hasId = !!process.env.ZOHO_CLIENT_ID;
  const hasSec = !!process.env.ZOHO_CLIENT_SECRET;
  const hasGoogle = !!process.env.GOOGLE_CLIENT_ID && !!process.env.GOOGLE_CLIENT_SECRET;
  const hasSecret = !!process.env.NEXTAUTH_SECRET;
  const dbConfigured = hasDb();

  // Reachability, not just configuration. An unreachable database does not break the
  // dashboard — the leave list falls back to the Redis mirror and the audit log to its
  // fallback sink — which is exactly why it needs saying out loud here: the degradation
  // is invisible from the UI, and the cost of not noticing is a thin audit log.
  let dbReachable: boolean | null = null;
  if (dbConfigured) {
    // No `!`. prisma() returns null for a DATABASE_URL it cannot speak, and the non-null
    // assertion turned that into a TypeError that the catch below recorded as
    // "unreachable" — which sends whoever reads this page to check the network for what
    // is a typo in an environment variable. dbConfigError() names the real fault.
    const db = prisma();
    if (!db) dbReachable = false;
    else {
      try { await db.$queryRaw`SELECT 1`; dbReachable = true; }
      catch { dbReachable = false; }
    }
  }
  const dbConfigFault = dbConfigError();

  // The access token is no longer stored — it is minted per request and lives only
  // in the outgoing Authorization header (see lib/zoho.ts). So there is nothing to
  // report as "stored", and the refresh token in the env is the whole answer to
  // "can this recover". last_refresh_error below is what distinguishes a working
  // refresh token from a revoked one.
  const hasEnvRefresh = !!(process.env.ZOHO_REFRESH_TOKEN || '').trim();
  const canSelfHeal = hasEnvRefresh;
  // The database is REQUIRED for readiness: without it the leave list and the audit
  // log have no durable home, and both were moved out of Redis precisely because a
  // cache is not one.
  const ready = hasKv && dbConfigured && hasId && hasSec && hasGoogle && hasSecret;

  const lastOkRaw = hasKv ? await kvGet(LAST_DATA_OK_KEY) : null;
  const lastOk = lastOkRaw ? Number(lastOkRaw) : null;
  const ageMin = lastOk ? Math.round((Date.now() - lastOk) / 60000) : null;
  const isStale = ageMin !== null && ageMin > STALE_AFTER_MIN;

  // THE SECOND, DIFFERENT QUESTION. last_data_ok answers "can we reach Zoho at all"; this
  // answers "is what the board renders current". They come apart in both directions: a sweep
  // can be reading Zoho happily while never finishing (the chain-death failure), and Zoho can
  // be unreachable while a recent snapshot still renders correctly. Reporting only the first
  // is how a two-hour-stale board passed every check.
  //
  // A snapshot that has never been built is NOT stale — it is a first deploy, or a shape
  // change that emptied the key on purpose. Saying "stale" there would page someone about a
  // rebuild that is working as designed.
  const builtRaw = hasKv ? await kvGet(ROSTER_BUILT_KEY) : null;
  const builtMs = builtRaw ? Number(builtRaw) : null;
  const snapshotAgeMin = builtMs ? Math.round((Date.now() - builtMs) / 60000) : null;
  const snapshotStale = snapshotAgeMin !== null && snapshotAgeMin > SNAPSHOT_STALE_AFTER_MIN;

  // Plain-English verdict so a non-developer can read this page and act.
  let verdict: string;
  if (!ready)           verdict = 'Vercel setup incomplete — check the false values below.';
  else if (dbConfigFault) verdict = `CONFIG ERROR: DATABASE_URL is set but unusable (${dbConfigFault}). Leave edits will be refused and the audit log is falling back to Redis. This is a configuration fault, not a database outage.`;
  else if (dbReachable === false) verdict = 'DEGRADED: the database is unreachable. Leave edits will be refused and the audit log is falling back to Redis.';
  else if (isStale)     verdict = `STALE: the dashboard has not successfully fetched Zoho data for ${ageMin} minutes. It may still be showing old data as if it were live.`;
  // Named separately from the Zoho-reachability case, because the action is different: this
  // one means the sweep is not COMPLETING, so the place to look is the warm-index workflow and
  // the [RosterSweep] chain lines, not the token.
  else if (snapshotStale) verdict = `STALE BOARD: Zoho is reachable, but the task snapshot is ${snapshotAgeMin} minutes old (limit ${SNAPSHOT_STALE_AFTER_MIN}). Scheduled sweeps are not completing — check the Warm task index workflow.`;
  else if (canSelfHeal) verdict = 'Healthy — a refresh token is set, so every request can mint its own Zoho token.';
  else                  verdict = 'ACTION NEEDED: no Zoho refresh token. The Zoho service token must be re-issued.';

  const ok = ready && canSelfHeal && !isStale && !snapshotStale && dbReachable !== false;

  // ── WHO GETS THE DETAIL ─────────────────────────────────────────────────────
  // This endpoint has no session gate, deliberately, so an uptime monitor can watch it.
  // But it was answering EVERY anonymous caller with a full inventory of the deployment:
  // which secrets are set, whether the database is reachable, the exact config-fault
  // string when DATABASE_URL is malformed, the last Zoho refresh error, and how stale the
  // board currently is.
  //
  // None of that is a credential. Together it is a reconnaissance report — it tells an
  // unauthenticated caller precisely which integration is broken and how long the
  // dashboard has been running on old numbers, which is the window in which "the
  // dashboard is down, I need the Zoho token re-issued" is most likely to work on
  // somebody.
  //
  // So the detail now needs the same shared key the sweep and the integrity pass accept,
  // and everyone else gets the two things a monitor actually uses: the status code and a
  // one-line verdict. The 503-on-stale contract is UNCHANGED for both — that is the whole
  // point of this endpoint and the founding incident's only external alarm.
  const detailed = isKeyedCaller(request);
  if (!detailed) {
    return NextResponse.json({
      ok,
      ts: new Date().toISOString(),
      // Deliberately not `verdict`. The full verdict strings name the specific fault
      // ("DATABASE_URL is set but unusable (unrecognised protocol)"), which is the
      // reconnaissance this gate exists to withhold. A monitor needs to know that
      // something is wrong and that a human should look; it does not need to know what.
      status: ok ? 'healthy' : 'degraded',
      detail: 'Authenticate with the monitoring key to see which checks failed.',
    }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
  }

  return NextResponse.json({
    ok,
    ts: new Date().toISOString(),
    verdict,
    checks: {
      store_bound:          hasKv,
      database_configured:  dbConfigured,
      database_reachable:   dbReachable,
      // Distinguishes "never configured" from "configured wrongly" from "configured and
      // unreachable". All three leave prisma() null; only the middle one is fixed by
      // editing an env var.
      database_config_error: dbConfigFault,
      google_oauth_set:     hasGoogle,
      nextauth_secret_set:  hasSecret,
      client_id_set:        hasId,
      client_secret_set:    hasSec,
      refresh_token_in_env: hasEnvRefresh,
      can_auto_recover:     canSelfHeal,
      last_refresh_error:   lastRefreshError(),
      data_age_minutes:     ageMin,
      data_is_stale:        isStale,
      stale_after_minutes:  STALE_AFTER_MIN,
      // null means no sweep has completed yet (first deploy, or a deliberate shape change),
      // which is deliberately NOT counted as stale — see the note above.
      snapshot_age_minutes:        snapshotAgeMin,
      snapshot_is_stale:           snapshotStale,
      snapshot_stale_after_minutes: SNAPSHOT_STALE_AFTER_MIN,
    },
  }, {
    // 503 when the dashboard cannot serve Zoho data, so uptime monitors alert on a
    // dead token — not just on missing config.
    status: ok ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}
