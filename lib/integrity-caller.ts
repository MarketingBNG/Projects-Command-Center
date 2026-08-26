// The gate on the integrity READ surface. Port of integrityCaller (public/_worker.js, v30).
//
// These endpoints expose private performance data AND client task and project names, so the
// identity has to be a per-person session and nothing weaker. A shared key proves team
// membership, not WHICH person, and "which person" is the whole question here.
//
// Scope is the same shape as every other surface — self for a member, own team for a manager,
// everything for a partner or controller — but the SCORECARD rule (lib/scorecard-scope.ts) is
// what decides each individual email, because can_see grants task visibility and never
// somebody's integrity record.

import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { allowedOwnerEmails, isFullAccess } from '@/lib/roles';
import type { CurrentUser } from '@/lib/types';
import type { PrismaClient } from '@/lib/generated/prisma/client';

export interface IntegrityCaller {
  who: CurrentUser;
  email: string;
  /** The emails in scope. null means "everything" (partner/controller). */
  allowed: Set<string> | null;
  isSenior: boolean;
  db: PrismaClient;
}

const json = (body: unknown, status: number) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function integrityCaller(): Promise<
  { caller: IntegrityCaller; error: null } | { caller: null; error: NextResponse }
> {
  // THE SESSION IS CHECKED FIRST, and the order is deliberate. This used to probe the
  // database and answer 503 NO_DB before looking at the caller, so an ANONYMOUS request
  // could tell a configured deployment (401) from an unconfigured one (503) — a small
  // infrastructure-state leak, but the same kind /api/health was just tightened to stop
  // publishing, and there is no reason for the two to disagree.
  //
  // It also means a signed-out user gets "sign in again" rather than a message about a
  // store they have no business hearing about.
  const session = await getSession();
  const who = session?.user;
  const email = String(who?.email || '').toLowerCase();
  if (!who || !email) {
    return { caller: null, error: json({ error: 'SESSION_EXPIRED', message: 'Sign in again.' }, 401) };
  }

  const db = prisma();
  if (!db) {
    return {
      caller: null,
      error: json({ error: 'NO_DB', message: 'The integrity store is not connected yet — see /api/health.' }, 503),
    };
  }

  const isSenior = isFullAccess(who.role);
  return {
    caller: {
      who, email, isSenior,
      allowed: isSenior ? null : allowedOwnerEmails(who),
      db,
    },
    error: null,
  };
}
