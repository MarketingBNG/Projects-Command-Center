// Who is allowed to write time, and as whom. Port of timesheetCaller
// (public/_worker.js:420-433, v29.0).
//
// The identity rule here is stricter than anywhere else in the app, and deliberately so.
// A shared token proves that somebody is on the team; it does not say WHICH person, and
// "which person" is the entire content of a timesheet. So this path accepts only the
// per-person session — the same one the rest of the app uses, but with no fallback to a
// key or a header, because a keyed caller has no email to attribute the time to.
//
// The second gate is canLogTime. Karan's account is a shared mailbox with no Zoho
// Projects user behind it (see lib/roles.ts), so time started there could never be
// reconciled against the system of record. Refusing at the door is better than
// accumulating blocks that can never be submitted.

import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { ALL_ROSTER } from '@/lib/roles';
import type { RosterEntry } from '@/lib/types';
import { prisma } from '@/lib/prisma';
import type { PrismaClient } from '@/lib/generated/prisma/client';

export interface TimesheetCaller {
  email: string;
  entry: RosterEntry | null;
  db: PrismaClient;
}

const json = (body: unknown, status: number) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * Resolve the caller, or return the response to send instead.
 *
 * The database is checked first and reported as 503 rather than 500: an unconfigured
 * store is a deployment step that has not happened yet, not a fault in the request, and
 * saying so is what stops someone debugging their own click.
 */
export async function timesheetCaller(): Promise<
  { caller: TimesheetCaller; error: null } | { caller: null; error: NextResponse }
> {
  // Session first, store second — see the note in lib/integrity-caller.ts. Reporting an
  // unconfigured store to a caller who has not proved who they are tells a stranger
  // something about the deployment, and tells a signed-out user about a component instead
  // of about their session.
  const session = await getSession();
  const email = String(session?.user?.email || '').toLowerCase();
  if (!email) {
    return {
      caller: null,
      error: json({ error: 'SESSION_EXPIRED', message: 'Sign in again to track time.' }, 401),
    };
  }

  const db = prisma();
  if (!db) {
    return {
      caller: null,
      error: json({
        error: 'NO_DB',
        message: 'The timesheet store is not connected yet — DATABASE_URL is unset or unusable. See /api/health.',
      }, 503),
    };
  }

  const entry = ALL_ROSTER.find((r) => r.email.toLowerCase() === email) || null;
  return { caller: { email, entry, db }, error: null };
}

/**
 * The write gate, shared by the timer and the close-out so the two cannot drift apart.
 * Null when the caller may write.
 */
export function notEligible(caller: TimesheetCaller): NextResponse | null {
  if (caller.entry && caller.entry.canLogTime === false) {
    return json({
      ok: false,
      error: 'NOT_ELIGIBLE',
      message: caller.entry.noLogReason
        ? `Time logging is not enabled for your account: ${caller.entry.noLogReason}`
        : 'Time logging is not enabled for your account yet.',
    }, 403);
  }
  return null;
}
