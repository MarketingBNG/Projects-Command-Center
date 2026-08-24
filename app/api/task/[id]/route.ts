// One task, read live from Zoho, in the swept record's shape.
//
// WHY THIS EXISTS
// The board is served from a cached portal sweep, and the sweep cannot be cheap: Zoho's
// portal task endpoint accepts no "modified since" filter and no sort order (probed
// 24 Aug 2026 across seven param spellings — the ones it recognises are silently
// ignored and the rest return 400), so there is no incremental refresh to build. Every
// refresh is all 158 pages or none, which is why it runs on a 30-minute cron and why
// worst-case board staleness is ~45 minutes.
//
// That is acceptable for a board. It is NOT acceptable for the record someone is about
// to edit. Saving a 40-minute-old copy means writing back a progress figure or status
// that a colleague has already moved on from, and this app's founding incident was
// stale data rendering perfectly. So the detail panel reads its one task live.
//
// WHY IT RETURNS THE SWEPT SHAPE, NOT ZOHO'S
// The obvious route was the existing /api/zoho proxy, which is pointed at v1. It is the
// wrong tool here: v1 does not carry is_closed_type at all, and it disagrees with v3 on
// log_hours FORMAT as well as key names (decimal vs "HH:MM"). Merging a v1 payload into
// a v3-shaped record is precisely the divergence this codebase has been bitten by
// repeatedly. This route reads v3 — the same endpoint family the sweep reads — and maps
// it through the SAME toSweptTask(), so the client merges like for like.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { ZOHO_PORTAL_ID, ZOHO_V3_BASE } from '@/lib/cache';
import { ALL_ROSTER, isFullAccess } from '@/lib/roles';
import { toSweptTask } from '@/lib/swept-task';
import { taskIsInScope } from '@/lib/task-scope';
import { getAccessToken, refreshAndPersist } from '@/lib/zoho';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const projectId = new URL(request.url).searchParams.get('project') || '';

  // Ids go straight into a Zoho URL. Anything but digits is refused rather than escaped:
  // there is no legitimate non-numeric Zoho task id, so this is a whitelist, not a
  // sanitiser.
  if (!/^\d+$/.test(id) || !/^\d+$/.test(projectId)) {
    return NextResponse.json({
      error: 'BAD_REQUEST',
      message: 'A numeric task id and ?project=<numeric project id> are both required.',
    }, { status: 400 });
  }

  const session = await getSession();
  if (!session?.user?.email) {
    return NextResponse.json({ error: 'SESSION_EXPIRED' }, { status: 401 });
  }

  // The SAME read-scope rule the proxy applies to a single task read. Without it this
  // route would be a fresh way to read any task in the portal by id — a hole the proxy
  // was tightened to close in v27.72, reopened by a new endpoint. partner/controller
  // read everything; everyone else only what their team owns.
  //
  // Fails CLOSED for a task too new to have been swept, matching the proxy: an
  // unattributable task is refused, not shared.
  if (!isFullAccess(session.user.role) && !(await taskIsInScope(id, session.user))) {
    console.log(`[Task] READ BLOCKED cross-team ${session.user.email} task=${id}`);
    return NextResponse.json({
      error: 'FORBIDDEN',
      message: 'You can only view tasks your own team owns.',
    }, { status: 403 });
  }

  let token = (await getAccessToken()).token;
  if (!token) token = await refreshAndPersist();
  if (!token) {
    return NextResponse.json({
      error: 'NO_ZOHO_TOKEN',
      message: 'No access token, and the refresh token could not mint one. Check /api/health.',
    }, { status: 503 });
  }

  // v3 has no portal-level single-task route — /portal/{p}/tasks/{id} returns 400
  // URL_RULE_NOT_CONFIGURED. It must be reached through its project, which is why the
  // caller has to supply one.
  const url = `${ZOHO_V3_BASE}/portal/${ZOHO_PORTAL_ID}/projects/${projectId}/tasks/${id}`;
  const headers = () => ({ Authorization: `Zoho-oauthtoken ${token}`, Accept: 'application/json' });

  let r = await fetch(url, { headers: headers(), cache: 'no-store' });
  if (r.status === 401) {
    // Same self-heal as everywhere else: mint once, retry once, then give up. A memoised
    // token outliving Zoho's own lifetime is the original 401-forever bug.
    const fresh = await refreshAndPersist();
    if (fresh) { token = fresh; r = await fetch(url, { headers: headers(), cache: 'no-store' }); }
  }
  if (!r.ok) {
    return NextResponse.json({
      error: 'ZOHO_ERROR',
      status: r.status,
      // 400 here is Zoho's throttle signal as often as it is a bad id, so say both
      // rather than asserting one.
      message: r.status === 400
        ? 'Zoho refused the request — either the task is not in that project, or the rate limit is in force. The cached copy is still valid.'
        : `Zoho returned HTTP ${r.status}. The cached copy is still valid.`,
    }, { status: 502 });
  }

  const body = await r.json().catch(() => null);
  // v3 wraps a single task in {tasks:[…]} on some routes and returns it bare on others.
  // Accept both rather than depending on which.
  const raw = Array.isArray(body?.tasks) ? body.tasks[0] : (body?.task || body);
  if (!raw?.id) {
    return NextResponse.json({ error: 'NOT_FOUND', message: 'Zoho returned no task for that id.' }, { status: 404 });
  }

  const rosterEmails = new Set(ALL_ROSTER.map((m) => m.email.toLowerCase()));
  // The single-task payload carries no `project`, so the project asked for is passed in.
  // Otherwise the record would come back with an empty pid and lose its Zoho link.
  const rec = toSweptTask(raw, rosterEmails, { id: projectId, name: raw.project?.name || '' });

  // Not an error. A task can legitimately leave the roster — reassigned to someone
  // outside it — and the client needs to be told that plainly so it can stop showing
  // the task as somebody's work, rather than silently keeping the stale record.
  if (!rec) {
    return NextResponse.json({
      ready: true, onRoster: false, task: null,
      message: 'This task is no longer owned by anyone on the roster.',
    }, { status: 200 });
  }

  return NextResponse.json({ ready: true, onRoster: true, task: rec }, {
    status: 200,
    // Never cached, at any tier. The entire point of this route is that it is not the
    // cached copy; a CDN or browser holding it for even a minute defeats it.
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}
