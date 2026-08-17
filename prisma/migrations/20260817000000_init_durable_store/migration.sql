-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "leave_entry" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "fromDay" VARCHAR(10) NOT NULL,
    "toDay" VARCHAR(10) NOT NULL,
    "reason" VARCHAR(120) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leave_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_event" (
    "id" TEXT NOT NULL,
    "ts" TIMESTAMP(3) NOT NULL,
    "actor" TEXT NOT NULL,
    "method" VARCHAR(10) NOT NULL,
    "path" TEXT NOT NULL,
    "fields" TEXT NOT NULL,
    "ip" VARCHAR(64) NOT NULL,

    CONSTRAINT "audit_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "leave_entry_email_idx" ON "leave_entry"("email");

-- CreateIndex
CREATE INDEX "audit_event_ts_idx" ON "audit_event"("ts");

