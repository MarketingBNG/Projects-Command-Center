// Optional Zoho Cliq ping. Port of _worker.js:1848-1876.
//
// Best-effort only: the Zoho priority change has already been written by the time
// this is called, so a missing webhook or a Cliq outage must never be reported as a
// failed flag. Returns ok:true with sent:false instead.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { canWrite } from '@/lib/roles';
import { rateLimit } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session?.user?.email) return NextResponse.json({ ok: false, error: 'SESSION_EXPIRED' }, { status: 401 });

  // The SAME gate as the write this announces. It was session-only, which made this the
  // one outbound-messaging path in the app that a read-only member could reach: every
  // field of the Cliq message is caller-supplied, so a member who cannot flag a task in
  // Zoho at all could still post arbitrary text into the firm's channel with their own
  // verified name on it — and the only honest reading of "flagged by X" is that X had the
  // rights to flag it. Announcing an action must not be easier than performing it.
  if (!canWrite(session.user.role)) {
    return NextResponse.json({ ok: false, error: 'FORBIDDEN' }, { status: 403 });
  }

  // The one path in this app that sends a message out of the building, so the tightest
  // budget of the set.
  const limited = await rateLimit('notify', session.user.email);
  if (limited) return limited;

  const webhook = process.env.CLIQ_WEBHOOK_URL;
  if (!webhook) return NextResponse.json({ ok: true, sent: false, reason: 'CLIQ_WEBHOOK_URL not configured' });

  try {
    const body = await request.json();
    // Bounded, and newlines stripped. These are task / client / owner names off a card,
    // not a message composer: left raw, one field could inject extra lines into the Cliq
    // post and forge what reads as a second notification under the actor's name.
    const clean = (v: unknown, max: number) =>
      String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);
    const taskName = clean(body.taskName, 200) || '(unnamed task)';
    const project = clean(body.project, 120);
    const owner = clean(body.owner, 120);
    const due = clean(body.due, 40);
    const urgent = !!body.urgent;
    const actor = session.user.name || 'A partner';
    const text = urgent
      ? `🔴 *URGENT* — flagged by ${actor}\n*${taskName}*\nOwner: ${owner || '—'} · Client: ${project || '—'} · Due: ${due || 'no due date'}`
      : `⚪ Urgent flag cleared by ${actor}\n*${taskName}*`;
    const r = await fetch(webhook, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    return NextResponse.json({ ok: true, sent: r.ok, status: r.status });
  } catch (err) {
    console.error('[Cliq] notify failed:', (err as Error).message);
    return NextResponse.json({ ok: true, sent: false, reason: 'network error' });
  }
}
