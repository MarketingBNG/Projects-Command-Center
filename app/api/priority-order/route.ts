// Shared manual "priority order" for the day tabs. Port of public/_worker.js:862-918
// (v27.70, scoped for managers in v27.71, hardened in v27.72).
//
// Leaders drag Today / Tomorrow / This Week tasks into an order the WHOLE team sees.
// Stored as { taskId: rank } — just numbers, no names — so the value carries no client
// data and is safe for any signed-in roster user to READ.
//
// The write MERGES the changed entries rather than replacing the map. Two leaders
// reordering different people at the same time would otherwise clobber each other, and
// the loser would never know: their drag would simply undo itself on the next poll.
//
// Redis, not Postgres: this is derived convenience state. Losing it costs the manual
// ordering, not data that exists nowhere else — which is the line lib/prisma.ts draws.

import { NextRequest, NextResponse } from 'next/server';
import { ROSTER_TASKS_KEY } from '@/lib/cache';
import { getSession } from '@/lib/auth';
import { allowedOwnerEmails, canWrite, isManager } from '@/lib/roles';
import { taskOwnerEmails } from '@/lib/task-scope';
import { kvGet, kvPut } from '@/lib/redis';

export const dynamic = 'force-dynamic';

const ORDER_KEY = 'priority_order:v1';
const ORDER_TTL = 120 * 24 * 60 * 60;   // 120 days

// A reorder touches one box — a few dozen ids. Reject an oversized map BEFORE the O(n)
// loop rather than after it (v27.72).
const MAX_SET = 2000;
// Hard cap on the stored map, so a long-lived portal cannot grow it without bound.
const MAX_STORED = 4000;

const json = (body: unknown, status: number) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET() {
  const session = await getSession();
  if (!session?.user?.email) return json({ error: 'SESSION_EXPIRED' }, 401);

  const raw = await kvGet(ORDER_KEY);
  return new NextResponse(raw || '{}', {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session?.user?.email) return json({ error: 'SESSION_EXPIRED' }, 401);

  const user = session.user;
  if (!canWrite(user.role)) {
    return json({ ok: false, error: 'FORBIDDEN', message: 'You cannot set the shared priority order.' }, 403);
  }

  let body: { set?: Record<string, unknown> } = {};
  try { body = await request.json(); } catch { /* handled by the !set check */ }
  const set = body && typeof body.set === 'object' && body.set ? body.set : null;
  if (!set) return json({ ok: false, error: 'BAD_BODY' }, 400);
  if (Object.keys(set).length > MAX_SET) return json({ ok: false, error: 'TOO_LARGE' }, 400);

  // v27.71: a MANAGER may only rank tasks their own team owns; partner/controller = any.
  // Out-of-scope ids are dropped silently rather than failing the whole request — one
  // stale id in a drag payload should not discard the leader's other 20 valid moves.
  let allowedIds: Set<string> | null = null;
  if (isManager(user.role)) {
    allowedIds = new Set();
    const emails = allowedOwnerEmails(user);
    try {
      const raw = await kvGet(ROSTER_TASKS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { tasks?: { id?: string | number; oe?: string; owners?: { e?: string }[] }[] };
        for (const t of parsed.tasks || []) {
          // taskOwnerEmails, NOT matchOwner. The swept record spells its owners
          // { z, e, n, w } (lib/swept-task.ts) — matchOwner reads `email`/`name`/
          // `full_name`, none of which exist on that shape, so it returned null for
          // every owner of every task. `allowedIds` therefore stayed EMPTY and the
          // drop on the merge loop below discarded a manager's entire drag payload,
          // silently: the POST answered 200 with a count, the client kept its
          // optimistic order, and the next poll put every row back. The unreadable-
          // index fallback was written to fail closed and this made the normal path
          // indistinguishable from it. One owner-email reader, shared with the
          // visibility gate that already had to solve this.
          const mine = taskOwnerEmails({ oe: t.oe, owners: t.owners }).some((e) => emails.has(e));
          if (mine && t.id != null) allowedIds.add(String(t.id));
        }
      }
    } catch {
      // An unreadable index must not silently widen a manager's scope: with an empty
      // allow-set every id is skipped, so the write becomes a no-op instead of granting
      // portal-wide reordering.
    }
  }

  let current: Record<string, number> = {};
  try { current = JSON.parse((await kvGet(ORDER_KEY)) || '{}'); } catch { current = {}; }

  for (const [taskId, rank] of Object.entries(set)) {
    const id = String(taskId).replace(/[^A-Za-z0-9]/g, '');
    const n = Number(rank);
    if (!id || !Number.isFinite(n)) continue;
    if (allowedIds && !allowedIds.has(id)) continue;
    current[id] = n;
  }

  const keys = Object.keys(current);
  if (keys.length > MAX_STORED) {
    for (const k of keys.slice(0, keys.length - MAX_STORED)) delete current[k];
  }

  const stored = await kvPut(ORDER_KEY, JSON.stringify(current), ORDER_TTL);
  if (!stored) return json({ ok: false, error: 'STORE_FAILED', message: 'Could not save the order — try again.' }, 200);

  return json({ ok: true, count: Object.keys(current).length }, 200);
}
