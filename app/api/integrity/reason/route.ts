// Explaining a flag. Port of /api/integrity/reason (public/_worker.js, v30).
//
//   GET  → the reason codes, plus this person's own unexplained flags
//   POST → { eventId, reasonCode, reasonText } files the explanation
//
// This route is why the asymmetry in the engine means anything. Without it every date change
// scores as concealed, the honest-deferral discount can never apply, and the system only
// punishes — which teaches people to hide instead of to replan.
//
// SELF-ONLY, enforced by canExplainEvent. A manager and even a partner are refused: filing an
// explanation on someone's behalf puts words in their mouth on their own performance record.

import { NextRequest, NextResponse } from 'next/server';
import { integrityCaller } from '@/lib/integrity-caller';
import { canExplainEvent, REASON_CODES } from '@/lib/integrity';
import { appendAudit, sanitiseIP } from '@/lib/audit';
import { rateLimit } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const bad = (message: string, status = 400, extra: Record<string, unknown> = {}) =>
  json({ error: 'BAD_REQUEST', message, ...extra }, status);

export async function GET() {
  const { caller, error } = await integrityCaller();
  if (error) return error;

  try {
    // Only the reason-aware types are offered. Prompting someone to explain a zero-log close
    // would imply the explanation changes the score, and it does not — see reasonAffectsScore.
    const pending = await caller.db.integrityEvent.findMany({
      where: {
        ownerEmail: caller.email,
        reasonGivenAt: null,
        eventType: { in: ['date_shift', 'overrun'] },
      },
      orderBy: { openedAt: 'desc' },
      take: 50,
      select: {
        id: true, taskId: true, taskName: true, projectName: true, eventType: true,
        severity: true, oldValue: true, newValue: true, magnitude: true, openedAt: true,
      },
    });
    return json({ ok: true, codes: REASON_CODES, pending, count: pending.length });
  } catch (e) {
    console.error('[Reason GET]', (e as Error).message);
    return bad('Could not read your pending items; see the server logs.', 500);
  }
}

export async function POST(request: NextRequest) {
  const { caller, error } = await integrityCaller();
  if (error) return error;

  // A Postgres write plus an audit append per call, on someone's performance record.
  const limited = await rateLimit('integrityReason', caller.email);
  if (limited) return limited;

  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return bad('Body must be JSON.'); }

  const eventId = String(body?.eventId || '').trim();
  const code = String(body?.reasonCode || '').trim();
  const text = String(body?.reasonText || '').trim().slice(0, 500);

  if (!eventId) return bad('eventId is required.');
  if (!Object.prototype.hasOwnProperty.call(REASON_CODES, code)) {
    return bad('Pick one of the listed reasons.', 400, { codes: REASON_CODES });
  }
  // 'other' without text is not a reason, it is a dismissal — and the register exists to be
  // analysable ("why does this team slip?"), which one unexplained 'other' per person defeats.
  if (code === 'other' && !text) return bad('Choose "Other" only with a short explanation.');

  try {
    const ev = await caller.db.integrityEvent.findUnique({
      where: { id: eventId },
      select: {
        id: true, ownerEmail: true, eventType: true, reasonGivenAt: true, openedAt: true,
        taskName: true,
      },
    });

    // Fail closed, and IDENTICALLY for "no such event" and "not yours". A distinct 404 would
    // let someone probe which event ids exist on other people's records.
    if (!canExplainEvent(caller.email, ev)) {
      return json({ error: 'NOT_FOUND', message: 'No such item on your record.' }, 404);
    }

    const now = new Date();
    // Keep the FIRST reasonGivenAt on an edit. Correcting a typo must not make a late
    // explanation look prompt: editing the wording is allowed, rewriting WHEN you answered
    // is not — the delay is part of what the register records.
    const firstGiven = ev!.reasonGivenAt || now;

    // Raw, because updateMany is a transaction on this adapter. The email stays in the WHERE
    // alongside the id — the gate above already checked ownership, and this is the belt to its
    // braces: the id alone must never be sufficient authority to write on a performance record.
    await caller.db.$executeRaw`
      UPDATE integrity_event
         SET "reasonCode" = ${code}, "reasonText" = ${text || null},
             "reasonGivenAt" = ${firstGiven}, "reasonBy" = ${caller.email}
       WHERE id = ${eventId} AND "ownerEmail" = ${caller.email}`;

    // Audited, because a change to someone's own performance record is a mutation and a write
    // here is never silent. A failed audit is REPORTED but does not block the explanation —
    // refusing the reason would push the person back toward the 8-point silent path.
    const hoursAfterFlagged = Math.round(
      Math.max(0, (firstGiven.getTime() - new Date(ev!.openedAt).getTime()) / 3600000) * 10,
    ) / 10;
    const logged = await appendAudit({
      ts: now.toISOString(),
      actor: caller.email,
      method: 'POST',
      path: '/api/integrity/reason',
      // Field NAMES and the code only — never the free text, which can quote client work.
      fields: `integrity_reason:${ev!.eventType}:${code}`
        + `:edited=${!!ev!.reasonGivenAt}:hoursAfterFlagged=${hoursAfterFlagged}`,
      ip: sanitiseIP(request.headers.get('x-forwarded-for')),
    });

    return json({
      ok: true,
      eventId,
      reasonCode: code,
      firstGivenAt: firstGiven.toISOString(),
      edited: !!ev!.reasonGivenAt,
      hoursAfterFlagged,
      auditLogged: logged,
      note: logged ? undefined : 'Saved, but the audit log could not be written — see /api/audit.',
    });
  } catch (e) {
    console.error('[Reason POST]', (e as Error).message);
    return bad('Could not save your reason; see the server logs.', 500);
  }
}
