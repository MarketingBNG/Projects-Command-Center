-- v29 (Phase 2 write-back app): the firm's own record of time.
--
-- Two tables, no changes to the existing two. The DDL below is exactly what
-- `prisma migrate diff --from-empty --to-schema` produces for these models, taken from
-- that output rather than hand-written, so it cannot drift from prisma/schema.prisma.
--
-- The one line worth reading twice is the unique index on "openFor". It is how at most
-- one timer per person is guaranteed: the column holds the owner's email while a block
-- runs and is NULL once it stops, and Postgres treats NULLs as distinct in a unique
-- index. So a person may have any number of closed blocks and only ever one open one.
-- This has to be a database constraint rather than a check in the route, because two
-- taps on Start both read "nothing running" before either one inserts.

-- CreateTable
CREATE TABLE "time_block" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "taskId" VARCHAR(40),
    "taskName" VARCHAR(300),
    "projectId" VARCHAR(40),
    "account" VARCHAR(200),
    "startMs" BIGINT NOT NULL,
    "endMs" BIGINT,
    "minutes" INTEGER,
    "outcome" VARCHAR(10),
    "source" VARCHAR(16) NOT NULL DEFAULT 'timer',
    "billStatus" VARCHAR(24) NOT NULL DEFAULT 'Billable',
    "notes" VARCHAR(2000),
    "synced" BOOLEAN NOT NULL DEFAULT false,
    "zohoLogId" VARCHAR(40),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "openFor" TEXT,

    CONSTRAINT "time_block_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "day_plan" (
    "email" TEXT NOT NULL,
    "day" VARCHAR(10) NOT NULL,
    "taskId" VARCHAR(40) NOT NULL,
    "taskName" VARCHAR(300),
    "etMinutes" INTEGER NOT NULL DEFAULT 0,
    "overrideReason" VARCHAR(300) NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "day_plan_pkey" PRIMARY KEY ("email","day","taskId")
);

-- CreateIndex
CREATE UNIQUE INDEX "time_block_openFor_key" ON "time_block"("openFor");

-- CreateIndex
CREATE INDEX "time_block_email_startMs_idx" ON "time_block"("email", "startMs");
