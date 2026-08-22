// Member task-request queue. Port of public/_worker.js:920-1000 (v27.69 QA M3,
// field/flood caps added in v27.72).
//
// Members are read-only against Zoho, so the old "Request a Task" button could only
// ever 403. This replaces it with something that actually works: the request lands in
// Redis — NOT a Zoho write — and a leader reviews it and creates the real task, which
// they ARE authorised to do.
//
// The requester identity comes from the SESSION, never the request body. Taking a name
// from the body would let anyone file a request as somebody else, and the queue is
// exactly the sort of list people trust without checking.
//
// Scope mirrors the rest of the app: partner/controller see everything, a manager sees
// only their own team's requests, a member sees none (they submit, they don't triage).

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { allowedOwnerEmails, isManager } from '@/lib/roles';
import { kvGet, kvPut } from '@/lib/redis';

export const dynamic = 'force-dynamic';

const REQ_KEY = 'task_requests:v1';
const REQ_TTL = 30 * 24 * 60 * 60;   // 30 days

// Caps exist so one member cannot wedge the stored value past Redis' size limit, and
// cannot flood the shared FIFO queue until older requests are evicted (v27.72).
const MAX_OPEN_PER_REQUESTER = 25;
const MAX_QUEUE = 500;
const MAX_LISTED = 100;

export interface TaskRequest {
  id: string;
  ts: string;
  status: 'open' | 'resolved';
  requester: { email: string | null; name: string | null; team: string | null };
  name: string;
  due: string;
  priority: string;
  notes: string;
}

const json = (body: unknown, status: number) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function readList(): Promise<TaskRequest[]> {
  try {
    const parsed = JSON.parse((await kvGet(REQ_KEY)) || '[]');
    return Array.isArray(parsed) ? parsed as TaskRequest[] : [];
  } catch {
    return [];
  }
}

/** Any signed-in roster user may submit a request. */
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session?.user?.email) return json({ error: 'SESSION_EXPIRED' }, 401);
  const user = session.user;

  let body: Record<string, unknown> = {};
  try { body = await request.json(); } catch { /* empty body fails the name check */ }

  const name = String(body.name || '').trim().slice(0, 200);
  // 200, not 4xx: this is a form the user is filling in, and the client shows `message`
  // inline. A 400 here would surface as a generic network failure instead.
  if (!name) return json({ ok: false, error: 'EMPTY', message: 'A task description is required.' }, 200);

  const list = await readList();
  const myEmail = (user.email || '').toLowerCase();
  const openMine = list.filter(
    (r) => r.status === 'open' && String(r.requester?.email || '').toLowerCase() === myEmail,
  ).length;
  if (myEmail && openMine >= MAX_OPEN_PER_REQUESTER) {
    return json({
      ok: false, error: 'TOO_MANY',
      message: 'You have too many open requests — ask your leader to action some first.',
    }, 200);
  }

  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  list.push({
    id,
    ts: new Date().toISOString(),
    status: 'open',
    requester: { email: user.email || null, name: user.name || null, team: user.team || null },
    name,
    due: String(body.due || '').slice(0, 40),
    priority: String(body.priority || '').slice(0, 20),
    notes: String(body.notes || '').slice(0, 1000),
  });
  if (list.length > MAX_QUEUE) list.splice(0, list.length - MAX_QUEUE);

  const stored = await kvPut(REQ_KEY, JSON.stringify(list), REQ_TTL);
  if (!stored) {
    return json({ ok: false, error: 'STORE_FAILED', message: 'Could not save the request — please try again.' }, 200);
  }
  return json({ ok: true, id }, 200);
}

/** Leaders read the open queue. Members get an empty list, not a 403 — they have no
 *  triage UI, and an error would render as a broken panel rather than an absent one. */
export async function GET() {
  const session = await getSession();
  if (!session?.user?.email) return json({ error: 'SESSION_EXPIRED' }, 401);
  const user = session.user;

  if (user.role === 'member') return json({ requests: [] }, 200);

  let list = (await readList()).filter((r) => r.status === 'open');
  if (isManager(user.role)) {
    const allowed = allowedOwnerEmails(user);
    list = list.filter((r) => r.requester?.email && allowed.has(String(r.requester.email).toLowerCase()));
  }
  list.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
  return json({ requests: list.slice(0, MAX_LISTED) }, 200);
}

/** A leader marks one request resolved. Managers may only resolve their own team's. */
export async function DELETE(request: NextRequest) {
  const session = await getSession();
  if (!session?.user?.email) return json({ error: 'SESSION_EXPIRED' }, 401);
  const user = session.user;

  if (user.role === 'member') return json({ ok: false, error: 'FORBIDDEN' }, 403);

  const id = (new URL(request.url).searchParams.get('id') || '').replace(/[^A-Za-z0-9]/g, '');
  const list = await readList();
  const row = list.find((r) => r.id === id);

  if (row && isManager(user.role)) {
    const allowed = allowedOwnerEmails(user);
    if (!(row.requester?.email && allowed.has(String(row.requester.email).toLowerCase()))) {
      return json({ ok: false, error: 'FORBIDDEN' }, 403);
    }
  }

  if (row) {
    row.status = 'resolved';
    await kvPut(REQ_KEY, JSON.stringify(list), REQ_TTL);
  }
  return json({ ok: true }, 200);
}
