// The Prisma Postgres client, for the durable store. See prisma/schema.prisma for
// what lives there and why the rest stays in Redis.
//
// Shape deliberately mirrors lib/redis.ts: a lazily-built singleton, and NULL when the
// env var is absent rather than a throw at import time. The reason is the same one
// that made the Redis binding optional — an unconfigured store must degrade at the one
// call site that needs it, with a message naming the missing variable, not take the
// whole app down on a cold start where the error surfaces as a blank 500.
//
// The singleton also matters on Vercel specifically: every warm lambda reuses the
// module scope, so building a client per request would leak connections until the
// pool refuses new ones. `globalThis` carries it across the dev-server hot reload for
// the same reason.

import { PrismaNeonHttp } from '@prisma/adapter-neon';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';

const g = globalThis as unknown as { _prisma?: PrismaClient | null; _prismaErr?: string | null };

/**
 * Why the client could not be built, or null when there is nothing wrong.
 *
 * Surfaced by /api/health. A misconfigured store and an absent one both leave prisma()
 * returning null, and they need different actions — "you never set DATABASE_URL" versus
 * "you set it to something this client cannot speak". Without this the two are
 * indistinguishable from outside.
 */
export const dbConfigError = () => g._prismaErr ?? null;

/** Null when DATABASE_URL is unset (local dev without a database) OR unusable. Every
 *  caller handles null explicitly — see the fallbacks in lib/audit.ts and the leave API.
 *
 *  NEVER THROWS. It used to, on an unrecognised protocol, and the throw was reachable
 *  from places that could not catch it: both readLeave() and appendAudit() call this
 *  OUTSIDE their try blocks, precisely because the documented contract was "returns
 *  null". So one malformed environment variable turned every Zoho write into a 500 at
 *  the audit step, and every leave read into an unhandled rejection — converting a
 *  config typo into an outage, on the two paths built specifically to degrade instead of
 *  failing. Reporting loudly and returning null keeps the diagnosis (see dbConfigError,
 *  the console.error below, and /api/health) while letting the fallbacks do their job. */
export function prisma(): PrismaClient | null {
  if (g._prisma !== undefined) return g._prisma;

  const url = process.env.DATABASE_URL;
  if (!url) {
    g._prisma = null;
    g._prismaErr = null;   // absent is a valid state, not an error
    return null;
  }

  // Prisma 7 needs either an Accelerate URL or a driver adapter. Both are accepted:
  //
  //   prisma+postgres://  — Prisma Postgres, spoken over HTTP natively.
  //   postgres(ql)://     — anything else, via the Neon HTTP driver adapter. The store
  //                         is Neon, and its URL is a plain connection string.
  //
  // The HTTP driver rather than the WebSocket pool (PrismaNeon) on purpose: it needs no
  // `ws` dependency on Node 20, which has no global WebSocket, and one HTTP request per
  // query suits a serverless function with no long-lived connection to reuse.
  //
  // THE TRADE IS ABSOLUTE, NOT A DEGRADATION: PrismaNeonHttpAdapter.startTransaction()
  // rejects every call with "Transactions are not supported in HTTP mode". It does not
  // fall back to sequential statements, so `$transaction([...])` — the array form
  // included — throws 100% of the time on this adapter, in production, on the first
  // call. This note used to end "fine today, since nothing here opens one"; lib/leave.ts
  // then opened one, and the leave editor was unable to save anything for as long as
  // that stood. A constraint written down is not a constraint enforced.
  //
  // So: NOTHING may call $transaction while this adapter is in use. Where atomicity is
  // genuinely needed, order the statements so that every intermediate state is safe to
  // read (see writeLeave) — or move to PrismaNeon, add `ws`, and change this comment in
  // the same commit.
  //
  // An unrecognised protocol is still reported LOUDLY — named as a CONFIG fault, not a
  // database one — rather than failing later inside the first query. It is reported and
  // not thrown: see the contract note above.
  const fail = (reason: string) => {
    console.error('[Prisma] DATABASE_URL unusable —', reason,
      '· the leave list and the audit log will use their Redis fallbacks.');
    g._prisma = null;
    g._prismaErr = reason;
    return null;
  };

  try {
    if (url.startsWith('prisma+postgres://')) {
      g._prisma = new PrismaClient({ accelerateUrl: url });
    } else if (/^postgres(ql)?:\/\//.test(url)) {
      // Neon hosts speak the HTTP driver; any other Postgres (the self-hosted one on the
      // Coolify server) cannot, and gets a plain TCP connection via node-postgres. The
      // no-$transaction rule above still applies, since the code must run on either.
      const neon = /\.neon\.tech(:\d+)?\//.test(url);
      g._prisma = new PrismaClient({
        adapter: neon ? new PrismaNeonHttp(url, {}) : new PrismaPg({ connectionString: url }),
      });
    } else {
      // Deliberately does not echo the value: DATABASE_URL carries a password.
      return fail('expected prisma+postgres:// or postgres:// — got an unrecognised protocol');
    }
  } catch (e) {
    // Construction itself can fail on a URL that has the right scheme and is otherwise
    // malformed. Same treatment: this must not propagate into a caller that was told it
    // would get null.
    return fail(`client construction failed: ${(e as Error).message}`);
  }

  g._prismaErr = null;
  return g._prisma;
}

/** True when a database is configured. Used by /api/health so an unconfigured
 *  deployment is visible on the dashboard rather than discovered by a lost write. */
export const hasDb = () => !!process.env.DATABASE_URL;
