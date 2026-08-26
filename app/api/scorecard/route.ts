// One person's scorecard. Port of /api/scorecard (public/_worker.js, v30 Phase C).
//
// DEFAULT DENY, through the single extracted decision in lib/scorecard-scope.ts — which is the
// same function the tests execute, rather than a copy of the rule that can drift from it.
//
// The response always carries its own basis. A null pillar is explained in words, because "—"
// read as a zero is the failure mode that would end this feature's credibility in week one.

import { NextRequest, NextResponse } from 'next/server';
import { integrityCaller } from '@/lib/integrity-caller';
import { canReadScorecard } from '@/lib/scorecard-scope';
import { loadScorecard } from '@/lib/scorecard';
import { toIstDate } from '@/lib/integrity';
import { ALL_ROSTER } from '@/lib/roles';
import { DAILY_CAPACITY_HOURS } from '@/lib/capacity';

export const dynamic = 'force-dynamic';

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request: NextRequest) {
  const { caller, error } = await integrityCaller();
  if (error) return error;

  const url = new URL(request.url);
  const target = String(url.searchParams.get('email') || caller.email).toLowerCase();

  if (!canReadScorecard(caller.who, target)) {
    return json({
      error: 'FORBIDDEN',
      message: 'A scorecard is visible only to that person and their manager.',
    }, 403);
  }

  const days = Math.min(90, Math.max(1, parseInt(url.searchParams.get('days') || '7', 10) || 7));
  const endMs = Date.now();
  const startMs = endMs - days * 86400000;

  try {
    const entry = ALL_ROSTER.find((r) => r.email.toLowerCase() === target) || null;
    const out = await loadScorecard(caller.db, target, {
      windowStartIso: new Date(startMs).toISOString(),
      windowEndIso: new Date(endMs).toISOString(),
      startMs, endMs,
      onDate: toIstDate(new Date(endMs).toISOString())!,
      dailyCapacityMin: DAILY_CAPACITY_HOURS * 60,
      // Someone the firm already knows cannot log time must NOT be shown a coverage figure: 0%
      // against a full-week denominator is a false accusation the roster already predicted.
      canLogTime: entry ? entry.canLogTime !== false : true,
      noLogReason: entry?.noLogReason || null,
    });

    return json({
      ok: true, email: target, days, self: target === caller.email, ...out,
      note: 'A null pillar means its inputs do not exist yet — no standard time, no estimate, or '
        + 'no logged time. It is not a score of zero.',
    });
  } catch (e) {
    console.error('[Scorecard]', (e as Error).message);
    return json({ error: 'SCORECARD_FAILED', message: 'Could not build the scorecard; see the server logs.' }, 500);
  }
}
