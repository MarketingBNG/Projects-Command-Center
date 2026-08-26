-- v30: the integrity store — snapshots, marks, standard times, weekly scores, the lease.
--
-- Taken verbatim from `prisma migrate diff --from-empty --to-schema` for these models, so it
-- cannot drift from prisma/schema.prisma. Nothing in the existing tables is touched.
--
-- The line that carries the most weight is the unique index on integrity_event."openKey".
-- D1 expressed the "at most one OPEN episode per (task, owner, state-event-type)" rule as a
-- partial unique index over rows WHERE resolved_at IS NULL, which Prisma cannot express. The
-- column holds "taskId|ownerZpuid|eventType" while an episode is open and is NULLed when it
-- resolves; Postgres treats NULLs as distinct, so the guarantee is identical. Without it, a
-- task that is silently overdue for six weeks accumulates six weeks of duplicate marks and
-- the integrity score stops meaning anything.
--
-- Nothing here runs on a schedule. The whole feature is dormant until /api/integrity-sweep is
-- called deliberately.

CREATE TABLE "task_snapshot" (
    "taskId" VARCHAR(40) NOT NULL,
    "taskName" VARCHAR(300) NOT NULL DEFAULT '',
    "projectName" VARCHAR(300) NOT NULL DEFAULT '',
    "projectIsActive" BOOLEAN NOT NULL DEFAULT true,
    "ownerZpuids" TEXT NOT NULL DEFAULT '[]',
    "ownerEmails" TEXT NOT NULL DEFAULT '[]',
    "startDate" VARCHAR(40),
    "endDate" VARCHAR(40),
    "statusIsClosed" BOOLEAN NOT NULL DEFAULT false,
    "statusName" VARCHAR(80) NOT NULL DEFAULT '',
    "completedOn" VARCHAR(40),
    "createdTime" VARCHAR(40),
    "zohoLastModified" VARCHAR(40),
    "loggedTotalHhmm" VARCHAR(20) NOT NULL DEFAULT '',
    "completionPct" INTEGER NOT NULL DEFAULT 0,
    "department" VARCHAR(120) NOT NULL DEFAULT '',
    "baselineEndDate" VARCHAR(10),
    "baselineSource" VARCHAR(24),
    "shiftCount" INTEGER NOT NULL DEFAULT 0,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "snapshottedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_snapshot_pkey" PRIMARY KEY ("taskId")
);

-- CreateTable
CREATE TABLE "integrity_event" (
    "id" VARCHAR(200) NOT NULL,
    "taskId" VARCHAR(40) NOT NULL,
    "ownerZpuid" VARCHAR(40) NOT NULL,
    "ownerEmail" VARCHAR(200) NOT NULL,
    "shared" BOOLEAN NOT NULL DEFAULT false,
    "eventType" VARCHAR(24) NOT NULL,
    "severity" VARCHAR(10),
    "oldValue" VARCHAR(120),
    "newValue" VARCHAR(120),
    "magnitude" INTEGER,
    "shiftCountForTask" INTEGER,
    "backlog" BOOLEAN NOT NULL DEFAULT false,
    "reasonGivenAt" TIMESTAMP(3),
    "reasonText" VARCHAR(500),
    "reasonCode" VARCHAR(24),
    "reasonBy" VARCHAR(200),
    "closureReason" VARCHAR(40),
    "taskName" VARCHAR(300) NOT NULL DEFAULT '',
    "projectName" VARCHAR(300) NOT NULL DEFAULT '',
    "openedAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "sweepId" VARCHAR(60),
    "openKey" VARCHAR(200),

    CONSTRAINT "integrity_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "standard_time" (
    "id" TEXT NOT NULL,
    "matchPattern" VARCHAR(200) NOT NULL,
    "department" VARCHAR(120),
    "stMinutes" INTEGER NOT NULL,
    "basis" VARCHAR(500) NOT NULL,
    "effectiveFrom" VARCHAR(10) NOT NULL,
    "effectiveTo" VARCHAR(10),
    "createdBy" VARCHAR(200) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "standard_time_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "score_weekly" (
    "ownerZpuid" VARCHAR(40) NOT NULL,
    "isoWeek" VARCHAR(10) NOT NULL,
    "ownerEmail" VARCHAR(200) NOT NULL DEFAULT '',
    "engineVersion" VARCHAR(24) NOT NULL DEFAULT '',
    "scorecardJson" TEXT NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "score_weekly_pkey" PRIMARY KEY ("ownerZpuid","isoWeek")
);

-- CreateTable
CREATE TABLE "sync_lease" (
    "name" VARCHAR(40) NOT NULL,
    "holder" VARCHAR(80) NOT NULL,
    "acquiredAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sync_lease_pkey" PRIMARY KEY ("name")
);

-- CreateIndex

-- CreateIndex
CREATE INDEX "task_snapshot_statusIsClosed_completedOn_idx" ON "task_snapshot"("statusIsClosed", "completedOn");

-- CreateIndex
CREATE UNIQUE INDEX "integrity_event_openKey_key" ON "integrity_event"("openKey");

-- CreateIndex
CREATE INDEX "integrity_event_ownerEmail_openedAt_idx" ON "integrity_event"("ownerEmail", "openedAt");

-- CreateIndex
CREATE INDEX "integrity_event_taskId_idx" ON "integrity_event"("taskId");

-- CreateIndex
CREATE INDEX "integrity_event_ownerZpuid_resolvedAt_idx" ON "integrity_event"("ownerZpuid", "resolvedAt");

-- CreateIndex
CREATE INDEX "standard_time_matchPattern_idx" ON "standard_time"("matchPattern");

