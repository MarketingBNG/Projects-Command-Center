// The leave list. Port of public/_worker.js:1178-1229.
//
// The no-log alert cannot see approved leave, so without this it WILL name someone
// who was off — the one failure that feature must never make. A person whose leave
// overlaps the alert window is treated exactly like someone with no Zoho account:
// never named, and shown under "Not assessed" with the reason, so the omission is
// visible not silent.
//
// Partner/controller ONLY, and deliberately stricter than the general write gate:
// editing who is excused from the log check is an IDENTITY action, not something a
// team member self-serves. This is an internal write, never a Zoho write.

// v28: storage moved from Redis to Prisma Postgres — see lib/leave.ts for why, and
// for the reader the timelog sweep shares with this editor.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { rateLimit } from '@/lib/ratelimit';
import { kvDelete } from '@/lib/redis';
import { readLeave, writeLeave, type LeaveRow } from '@/lib/leave';

export const dynamic = 'force-dynamic';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

async function gate() {
  const session = await getSession();
  if (!session?.user?.email) {
    return { error: NextResponse.json({ error: 'SESSION_EXPIRED', message: 'Sign in to the dashboard first.' }, { status: 401 }), email: '' };
  }
  if (!['partner', 'controller'].includes(session.user.role || '')) {
    return { error: NextResponse.json({ error: 'FORBIDDEN', message: 'Only a partner or controller can edit the leave list.' }, { status: 403 }), email: '' };
  }
  // The email is returned as well as the verdict: the POST below needs an identity to
  // rate-limit against, and re-reading the session for it would be a second round trip
  // to answer a question this function already answered.
  return { error: null, email: session.user.email };
}

export async function GET() {
  const { error } = await gate();
  if (error) return error;
  return NextResponse.json({ leave: await readLeave() });
}

export async function POST(request: NextRequest) {
  const { error, email } = await gate();
  if (error) return error;

  // This rewrites the WHOLE leave document on every call, so a loop here is expensive
  // and also busts the shared weekly cache each time.
  const limited = await rateLimit('leave', email);
  if (limited) return limited;

  let body: { leave?: unknown };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'BAD_JSON' }, { status: 400 }); }
  if (!Array.isArray(body?.leave)) return NextResponse.json({ error: 'EXPECTED_leave_ARRAY' }, { status: 400 });

  // Validate and normalise every row — never store a shape the builder can't trust.
  const clean: LeaveRow[] = [];
  for (const L of body.leave as Record<string, unknown>[]) {
    const email = String(L?.email || '').trim().toLowerCase();
    const from = String(L?.from || '').trim();
    const to = String(L?.to || '').trim();
    const reason = String(L?.reason || '').trim().slice(0, 120);
    if (!EMAIL.test(email)) continue;
    if (!ISO_DAY.test(from) || !ISO_DAY.test(to)) continue;
    if (to < from) continue;  // an inverted range is a typo, not a leave
    clean.push({ email, from, to, reason });
    if (clean.length >= 200) break;  // sanity cap
  }

  const ok = await writeLeave(clean);
  if (!ok) {
    return NextResponse.json(
      { error: 'STORE_WRITE_FAILED', message: 'The leave list could not be saved. Nothing was changed — try again.' },
      { status: 503 },
    );
  }

  // Bust the shared weekly cache so the change is reflected on the next load rather
  // than up to 6h later. COUPLING: the endpoint caches per `days` window
  // (timelogs:week:<days>), but the UI only ever requests days=7, so deleting that
  // one key is sufficient TODAY. If a view is ever added that requests another
  // window, this must delete that key too — or a leave edit won't clear it for 6h,
  // reopening the false-accusation window. Kept narrow rather than clever.
  await kvDelete('timelogs:week:7');

  return NextResponse.json({ ok: true, count: clean.length });
}
