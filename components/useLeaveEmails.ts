'use client';

// Who is on approved leave TODAY, as a set of lowercased emails.
//
// Why the views need it: a member card reading "no tasks" against someone on approved
// leave is the one failure lib/leave.ts says that feature must never make (see the note
// at the top of that file). The rail can only keep leave separate from genuinely-idle if
// the client knows who is excused.
//
// /api/timelogs/leave is partner/controller only — a manager or member gets a 403 — so
// this resolves to an EMPTY SET for them rather than an error, and TeamRail changes its
// wording to match: it labels that group after the view ("no tasks in this view") rather
// than after the person. An empty set is a legitimate answer here, never a failure to
// report; what it must not do is make the UI claim knowledge it does not have.

import { useEffect, useState } from 'react';
import { isFullAccess } from '@/lib/roles';
import type { CurrentUser } from '@/lib/types';

/** Inclusive on both ends, and compared as literal YYYY-MM-DD strings.
 *  Leave is entered as calendar days by a human; converting them to instants would
 *  shift a one-day entry across a timezone and excuse the wrong day. */
function onLeaveToday(row: { from: string; to: string }, todayIso: string): boolean {
  return !!row.from && !!row.to && row.from <= todayIso && todayIso <= row.to;
}

/** The IST calendar day, as YYYY-MM-DD — the same day every other view compares
 *  against (see the IST note in lib/format.ts). A US partner must see the same
 *  "on leave today" an IST colleague sees. */
function istTodayIso(now = Date.now()): string {
  return new Date(now + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

export function useLeaveEmails(user: CurrentUser): { leaveEmails: Set<string>; canSeeLeave: boolean } {
  const canSeeLeave = isFullAccess(user.role);
  const [leaveEmails, setLeaveEmails] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!canSeeLeave) { setLeaveEmails(new Set()); return; }
    let cancelled = false;
    const ac = new AbortController();
    fetch('/api/timelogs/leave', { headers: { Accept: 'application/json' }, signal: ac.signal })
      .then((r) => (r.ok ? r.json() : { leave: [] }))
      .then((d) => {
        if (cancelled) return;
        const today = istTodayIso();
        const rows = (d?.leave || []) as { email: string; from: string; to: string }[];
        setLeaveEmails(new Set(
          rows.filter((L) => onLeaveToday(L, today))
            .map((L) => String(L.email || '').toLowerCase())
            .filter(Boolean),
        ));
      })
      // Silent, and empty. A red banner over a working view would be the wrong trade:
      // the cards are all still correct, only the reason beside three names is missing.
      .catch(() => { /* keep the empty set */ });
    return () => { cancelled = true; ac.abort(); };
  }, [canSeeLeave]);

  return { leaveEmails, canSeeLeave };
}
