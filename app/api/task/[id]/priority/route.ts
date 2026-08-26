// The urgent flag, written on v3 — the first write off the v1 proxy.
//
// WHY THIS ROUTE EXISTS. Every write in this app went through /api/zoho, which is
// pointed at v1 (/restapi). Two live API versions on one token is the source of nine
// documented divergences in this codebase — log_hours returning "0.0" on v1 and "00:00"
// on v3, last_modified_time_long existing on one and not the other, and the comments
// endpoint that answers only with a trailing slash. Reads already moved to v3 (the
// sweep, the single-task read, timelogs, project meta). The writes are what is left, and
// they are the dangerous half: four of the five touch a client commitment date or create
// real work. So they move ONE AT A TIME, each verified against a live task.
//
// This is the least dangerous one. It sets a priority flag, it is reversible by clicking
// the same button again, and nothing downstream schedules off it.
//
// THE v3 WRITE CONTRACT, probed against the live portal on 25 Aug 2026 (task CF1-T812,
// set and restored):
//   PATCH /api/v3/portal/{portalId}/projects/{projectId}/tasks/{taskId}
//   Content-Type: application/json          body: {"priority": "high"}
//   * POST is refused outright — 400 INVALID_METHOD. v1 takes POST; v3 does not.
//   * The enum is LOWERCASE. "High" — the exact string v1 requires, and the one this
//     app has always sent — returns 400 PATTERN_NOT_MATCHED on v3. This is the whole
//     reason a version migration cannot be a base-URL swap: the value that is correct
//     on one version is a validation error on the other.
//   * The portal is the NUMERIC id (ZOHO_PORTAL_ID), not the portal name v1 uses.
//   * A successful PATCH returns the whole updated task, so the new value is read back
//     from the response rather than assumed.
//
// WHY THE OTHER FOUR WRITES ARE STILL ON v1, probed the same day so the next attempt
// starts from knowledge rather than a guess:
//   completion_percentage  {"completion_percentage": 25}      -> 200. Fine.
//   description            {"description": "<div>…</div>"}    -> 200. Fine.
//   end_date               {"end_date": "2026-09-30"}         -> 500 INTERNAL_SERVER_ERROR
//                          {"end_date": "2026-09-30T12:30:00.000Z"} -> 200
//
// The date field is the blocker, and not for a syntactic reason. v3 accepts ONLY a full
// instant, so migrating a date write means inventing a TIME for a day the user picked —
// and the time decides the IST calendar day the rest of this app will read back
// (dueDayNum converts the instant to IST). 18:30Z on the 30th is the 1st in IST. Choose
// wrong and every reschedule lands a day late for everybody, silently, on a field that
// states a client deadline.
//
// The panel save writes progress, description AND the due date together, so it cannot
// move without the date. That is the whole remaining migration, and it needs a decision
// about which instant a date means — not a base-URL swap.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { isFullAccess } from '@/lib/roles';
import { rateLimit } from '@/lib/ratelimit';
import { appendAudit, sanitiseIP } from '@/lib/audit';
import { ZOHO_PORTAL_ID, ZOHO_V3_BASE } from '@/lib/cache';
import { getAccessToken, refreshAndPersist } from '@/lib/zoho';

export const dynamic = 'force-dynamic';

/** v3's spelling. The UI still thinks in Zoho's display words; the mapping lives here so
 *  no caller has to know which version's casing it is talking to. */
const V3_PRIORITY: Record<string, string> = {
  high: 'high', medium: 'medium', low: 'low', none: 'none',
};

export async function PATCH(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const url = new URL(request.url);
  const projectId = url.searchParams.get('project') || '';

  // Whitelist, not a sanitiser: there is no legitimate non-numeric Zoho id, and these go
  // straight into an upstream URL.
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

  // Full access only, matching the button: DetailPanel and the task rows both gate the
  // urgent flag on isFullAccess. Re-checked here because a UI gate is not a permission —
  // a stale tab or a hand-made request bypasses it entirely.
  const limited = await rateLimit('zohoWrite', session.user.email);
  if (limited) return limited;

  if (!isFullAccess(session.user.role)) {
    console.log(`[Priority] BLOCKED role=${session.user.role} task=${id}`);
    return NextResponse.json({
      error: 'FORBIDDEN',
      message: 'Only a partner or controller can change a task’s priority here.',
    }, { status: 403 });
  }

  let body: { priority?: string } = {};
  try { body = await request.json(); } catch { /* handled by the check below */ }
  const wanted = String(body.priority || '').toLowerCase();
  const priority = V3_PRIORITY[wanted];
  if (!priority) {
    return NextResponse.json({
      error: 'BAD_PRIORITY',
      message: 'priority must be one of high, medium, low, none.',
    }, { status: 400 });
  }

  // Logged BEFORE the write, like the proxy does: an audit line for an attempt that
  // then failed is recoverable, a write with no line is not.
  const auditOk = await appendAudit({
    ts: new Date().toISOString(),
    actor: session.user.email,
    method: 'PATCH',
    path: `/v3/projects/${projectId}/tasks/${id}`,
    fields: `priority=${priority}`,
    ip: sanitiseIP(request.headers.get('x-forwarded-for')),
  });

  let token = (await getAccessToken()).token;
  if (!token) token = await refreshAndPersist();
  if (!token) {
    return NextResponse.json({
      error: 'NO_ZOHO_TOKEN',
      message: 'No access token, and the refresh token could not mint one. Check /api/health.',
    }, { status: 503 });
  }

  const target = `${ZOHO_V3_BASE}/portal/${ZOHO_PORTAL_ID}/projects/${projectId}/tasks/${id}`;
  const init = (t: string): RequestInit => ({
    method: 'PATCH',
    headers: { Authorization: `Zoho-oauthtoken ${t}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ priority }),
    cache: 'no-store',
  });

  let r = await fetch(target, init(token));
  if (r.status === 401) {
    // Mint once, retry once, then give up — the same self-heal every other Zoho caller
    // here uses. A memoised token outliving Zoho's own lifetime is the original
    // 401-forever bug.
    const fresh = await refreshAndPersist();
    if (fresh) r = await fetch(target, init(fresh));
  }

  const text = await r.text();
  if (!r.ok) {
    console.log(`[Priority] Zoho refused ${r.status} task=${id}`);
    return NextResponse.json({
      error: 'ZOHO_ERROR',
      status: r.status,
      // Relayed, not summarised. PATTERN_NOT_MATCHED and INVALID_METHOD are the two
      // shapes a contract drift produces here, and hiding them behind "could not save"
      // is what would make the next migration step guesswork.
      message: text.slice(0, 300),
    }, { status: 502 });
  }

  // Read the value back out of the response rather than echoing what was asked for: a
  // 200 that wrote something else is exactly the failure this dashboard has been bitten
  // by before (custom_status accepted a name, wrote nothing, and toasted success).
  const saved = (() => {
    try {
      const b = JSON.parse(text);
      const t = Array.isArray(b?.tasks) ? b.tasks[0] : (b?.task || b);
      return typeof t?.priority === 'string' ? t.priority : null;
    } catch { return null; }
  })();

  return NextResponse.json({
    ok: true,
    priority: saved ?? priority,
    // Surfaced so a caller can tell "written but unlogged" from "written and logged".
    ...(auditOk ? {} : { auditFailed: true }),
  }, auditOk ? undefined : { headers: { 'X-Audit-Failed': '1' } });
}
