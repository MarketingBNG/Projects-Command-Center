// Prisma 7 moved the connection URL out of schema.prisma. This file is used by the
// CLI only (`prisma migrate`, `prisma studio`); the running app never reads it — see
// lib/prisma.ts for the runtime client.
//
// DATABASE_URL is the Prisma Postgres URL (prisma+postgres://…). `prisma migrate`
// accepts it directly, so there is no second "direct" URL to keep in sync.

// NB: read via process.env rather than Prisma's env() helper, which THROWS when the
// variable is absent. `prisma generate` needs no database, and it runs on every
// Vercel build — where DATABASE_URL is present, but also locally where it may not be.
// A missing URL must fail the migrate command that actually needs it, not the build.

import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
