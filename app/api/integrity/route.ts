// The integrity flags. Port of /api/integrity (public/_worker.js, v30 Phase C).
//
// Rows carry client task and project names, so scoping here is CROSS-CLIENT CONFIDENTIALITY,
// not just an HR nicety. A member sees only their own; a manager only their team's.
//
// Note the scope is decided by canReadScorecard, not by task visibility. A flag names the
// behaviour ("overdue, untouched for eleven days") and the client, which makes it MORE
// revealing than the score that rule was written to withhold — so it uses the same rule.

import { NextRequest, NextResponse } from 'next/server';
import { integrityCaller } from '@/lib/integrity-caller';
import { canReadScorecard } from '@/lib/scorecard-scope';

export const dynamic = 'force-dynamic';

/** Newest 500. See the note where `matched` is returned — this cap is never silent. */
const LIMIT = 500;

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request: NextRequest) {
  const { caller, error } = await integrityCaller();
  if (error) return error;

  const url = new URL(request.url);
  const days = Math.min(90, Math.max(1, parseInt(url.searchParams.get('days') || '30', 10) || 30));
  const since = new Date(Date.now() - days * 86400000);
  const openOnly = url.searchParams.get('open') === '1';

  try {
    // Still-open marks whenever they opened, plus anything that opened in the window. An open
    // episode from two months ago is still live and must not drop out of the list that the
    // score is explained by.
    const where: Record<string, unknown> = openOnly
      ? { resolvedAt: null }
      : { OR: [{ resolvedAt: null }, { openedAt: { gte: since } }] };

    if (!caller.isSenior) {
      // Filtered IN THE QUERY, so out-of-scope rows — and the client names they carry — never
      // enter the process, let alone the response.
      const list = [...(caller.allowed || [])].filter((e) => canReadScorecard(caller.who, e));
      if (!list.length) {
        return json({ ok: true, scope: 'self', events: [], counts: { open: 0, total: 0, matched: 0 } });
      }
      where.ownerEmail = { in: list };
    }

    // A REAL count over the SAME filter. Newest-first with a LIMIT drops the OLDEST open
    // episodes — exactly the long-running silent overdues that matter most — so returning the
    // page without the true total would read as "this is everything" while hiding the worst
    // rows. Never cap silently.
    const matched = await caller.db.integrityEvent.count({ where });
    const rows = await caller.db.integrityEvent.findMany({
      where, orderBy: { openedAt: 'desc' }, take: LIMIT,
    });

    return json({
      ok: true,
      scope: caller.isSenior ? 'all' : 'scoped',
      events: rows,
      counts: {
        open: rows.filter((r) => r.resolvedAt === null).length,
        total: rows.length,
        matched,
      },
      truncated: matched > rows.length,
      note: matched > rows.length
        ? `Showing the ${rows.length} most recent of ${matched} matching flags — older open episodes are not listed.`
        : undefined,
    });
  } catch (e) {
    console.error('[Integrity]', (e as Error).message);
    return json({ error: 'INTEGRITY_FAILED', message: 'Could not read the flags; see the server logs.' }, 500);
  }
}
