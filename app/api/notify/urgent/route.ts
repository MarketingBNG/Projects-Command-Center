// Optional Zoho Cliq ping. Port of _worker.js:1848-1876.
//
// Best-effort only: the Zoho priority change has already been written by the time
// this is called, so a missing webhook or a Cliq outage must never be reported as a
// failed flag. Returns ok:true with sent:false instead.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session?.user?.email) return NextResponse.json({ ok: false, error: 'SESSION_EXPIRED' }, { status: 401 });

  const webhook = process.env.CLIQ_WEBHOOK_URL;
  if (!webhook) return NextResponse.json({ ok: true, sent: false, reason: 'CLIQ_WEBHOOK_URL not configured' });

  try {
    const { taskName, project, owner, due, urgent } = await request.json();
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
