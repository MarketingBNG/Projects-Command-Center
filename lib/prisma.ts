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
import { PrismaClient } from './generated/prisma/client';

const g = globalThis as unknown as { _prisma?: PrismaClient | null };

/** Null when DATABASE_URL is unset (local dev without a database). Every caller
 *  handles null explicitly — see the fallbacks in lib/audit.ts and the leave API. */
export function prisma(): PrismaClient | null {
  if (g._prisma !== undefined) return g._prisma;

  const url = process.env.DATABASE_URL;
  if (!url) {
    g._prisma = null;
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
  // query suits a serverless function with no long-lived connection to reuse. The trade
  // is that it cannot do transactions — fine today, since nothing here opens one. If a
  // $transaction ever appears, switch to PrismaNeon and add `ws`.
  //
  // An unrecognised protocol is still rejected LOUDLY here rather than failing later
  // inside the first query, where the error reads as a database fault instead of a
  // configuration one.
  if (url.startsWith('prisma+postgres://')) {
    g._prisma = new PrismaClient({ accelerateUrl: url });
  } else if (/^postgres(ql)?:\/\//.test(url)) {
    g._prisma = new PrismaClient({ adapter: new PrismaNeonHttp(url, {}) });
  } else {
    throw new Error(
      'DATABASE_URL must be a Prisma Postgres URL (prisma+postgres://…) or a '
      + 'postgres:// connection string. Got an unrecognised protocol.',
    );
  }
  return g._prisma;
}

/** True when a database is configured. Used by /api/health so an unconfigured
 *  deployment is visible on the dashboard rather than discovered by a lost write. */
export const hasDb = () => !!process.env.DATABASE_URL;
