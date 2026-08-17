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

  // Prisma 7 needs either an Accelerate URL or a driver adapter. Prisma Postgres
  // speaks the former over HTTP, which is also what makes it usable from a serverless
  // function without a connection pooler in front of it. A plain `postgres://` URL is
  // rejected LOUDLY here rather than failing later inside the first query, where the
  // error reads as a database fault instead of a configuration one.
  if (!url.startsWith('prisma+postgres://')) {
    throw new Error(
      'DATABASE_URL must be a Prisma Postgres URL (prisma+postgres://…). '
      + 'Got a different protocol — a direct postgres:// connection would need a driver adapter.',
    );
  }

  g._prisma = new PrismaClient({ accelerateUrl: url });
  return g._prisma;
}

/** True when a database is configured. Used by /api/health so an unconfigured
 *  deployment is visible on the dashboard rather than discovered by a lost write. */
export const hasDb = () => !!process.env.DATABASE_URL;
