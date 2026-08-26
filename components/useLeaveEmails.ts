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
import { istTodayIso } from '@/lib/zoho-date';

/** Inclusive on both ends, and compared as literal YYYY-MM-DD strings.
 *  Leave is entered as calendar days by a human; converting them to instants would
 *  shift a one-day entry across a timezone and excuse the wrong day. */
function onLeaveToday(row: { from: string; to: string }, todayIso: string): boolean {
  return !!row.from && !!row.to && row.from <= todayIso && todayIso <= row.to;
}

/** Shared so the not-permitted return below is referentially stable across renders. */
const EMPTY: Set<string> = new Set();

export function useLeaveEmails(user: CurrentUser): { leaveEmails: Set<string>; canSeeLeave: boolean } {
  const canSeeLeave = isFullAccess(user.role);
  const [leaveEmails, setLeaveEmails] = useState<Set<string>>(() => new Set());

  // The `!canSeeLeave` branch no longer writes state: an empty set for a viewer who may
  // not see leave is DERIVED from the role, so it is applied at the return below rather
  // than stored. That removes the synchronous setState from the effect body and also drops
  // a stale-data window — the old version kept the previous role's emails in state until
  // the effect ran.
  useEffect(() => {
    if (!canSeeLeave) return;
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

  // Derived, not stored: a viewer who may not see leave gets an empty set here rather
  // than having one written into state by the effect above.
  return { leaveEmails: canSeeLeave ? leaveEmails : EMPTY, canSeeLeave };
}
