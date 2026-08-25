// "Who hasn't logged time" — port of public/_worker.js:1231-1386.
//
// Deliberately NARROW. The ask is not timesheet analytics: it is an alert when
// someone has not logged, shown to that person and to the partner. So this returns
// hours-per-person for a 7-day window and nothing else. No per-task breakdown, no
// cost, no billable split — those are a different feature and would invite building
// a reporting layer nobody asked for.
//
// Measured facts this is built on (portal, week of 6 Jul 2026):
//   • ~1,750 entries and ~2,400 hours per week across 56 people
//   • median 46.5 h — logging is COMPLETE, so a zero genuinely means no work
//     recorded, not "this person logs partially"
//   • 11 of the 17 roster logged full weeks; the zeros were real

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { ZOHO_PORTAL_ID, ZOHO_V3_BASE } from '@/lib/cache';
import { kvGet, kvLock, kvPut } from '@/lib/redis';
import { ALL_ROSTER } from '@/lib/roles';
import { scopeTimelogPayload } from '@/lib/timelog-scope';
import { readLeave } from '@/lib/leave';
import { getAccessToken, refreshAndPersist } from '@/lib/zoho';

export const dynamic = 'force-dynamic';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

// Cooldown on ?refresh=1, matching Zoho's own ~2-minute rate window.
//
// The recheck button behind that parameter has to stay open to EVERY user — its whole
// purpose is that someone who logged at 09:30 is not stuck reading an accusation until
// the 6h cache expires, and gating it to partners would remove the only recourse the
// named person has. But an ungated cache bypass is an ungated 40-page Zoho walk: one
// member holding the button down spends the whole firm's timelog budget, and the
// endpoint that gets throttled next is this one, which then reports an incomplete sweep
// and suppresses the alert for everybody. /api/roster-tasks closed the identical hole on
// ?sweep=1 by restricting it; here the cooldown does the same job without taking the
// recourse away. A refresh inside the window is answered from the cache, which at that
// point is at most one window old, so the button still tells the truth.
const REFRESH_COOLDOWN_S = 120;
const REFRESH_LOCK_KEY = 'timelogs:week:refresh_cooldown';

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session?.user?.email) {
    return NextResponse.json({ error: 'SESSION_EXPIRED', message: 'Sign in to the dashboard first.' }, { status: 401 });
  }
  const viewer = { email: session.user.email, role: session.user.role };

  const url = new URL(request.url);
  const days = Math.min(31, Math.max(1, parseInt(url.searchParams.get('days') || '7', 10)));
  const CACHE_KEY = `timelogs:week:${days}`;

  const wantRefresh = url.searchParams.get('refresh') === '1';
  // Claimed BEFORE the cache read so the decision is made once. kvLock is SET NX, so the
  // first refresh in the window wins it and every later one is served from cache. It
  // fails open with no store — no store means no cache either, and refusing the only
  // path to data would be worse than a duplicate walk.
  const mayRebuild = !wantRefresh || await kvLock(REFRESH_LOCK_KEY, REFRESH_COOLDOWN_S);

  if (!wantRefresh || !mayRebuild) {
    const hit = await kvGet(CACHE_KEY);
    // Scope on the way OUT, not on the way in — see lib/timelog-scope.ts.
    if (hit) {
      return new NextResponse(scopeTimelogPayload(hit, viewer), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          // Named, so a recheck that was answered from cache is distinguishable in the
          // logs from one that actually re-read Zoho.
          'X-Cache': mayRebuild ? 'HIT' : 'HIT-COOLDOWN',
          ...(mayRebuild ? {} : { 'Retry-After': String(REFRESH_COOLDOWN_S) }),
        },
      });
    }
    // No cache to fall back on: a cold start must still build, cooldown or not.
  }

  let token = (await getAccessToken()).token;
  if (!token) token = await refreshAndPersist();
  if (!token) return NextResponse.json({ error: 'NO_ZOHO_TOKEN' }, { status: 503 });

  let authRetries = 0, authFailed = false;

  // The team works in IST (UTC+5:30, no DST). toISOString() is UTC, so between
  // 00:00 and 05:30 IST it names YESTERDAY — the window would be built, labelled
  // and trimmed against the wrong day, then held by the 6h cache into the working
  // morning. A zero produced that way is a false accusation, not a late logger.
  const IST_MS = 5.5 * 3600 * 1000;
  const iso = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
  const now = new Date();
  const wantFrom = iso(new Date(now.getTime() - (days - 1) * 86400000));
  const wantTo = iso(now);

  // v27.36: ask for the EXACT window. Do NOT over-fetch.
  // Over-fetching is the obvious defence against the boundary off-by-one, and it is
  // wrong on this API — verified end-to-end rather than reasoned about:
  //     ask 2026-08-07..08-16  -> 1,581 entries, latest date 2026-08-08
  //     ask 2026-08-09..08-15  ->   800 entries, latest date 2026-08-14
  // A WIDER window returned OLDER entries, not a superset. The 800 entries for
  // 9-14 Aug exist; widening the request hid them, and the trim then discarded
  // everything, producing "nobody logged time this week" for all 17 people. That is
  // exactly the false accusation this feature must never make.
  // So: request the exact range, and keep the trim purely as a guard against the
  // known boundary leak.
  const askFrom = wantFrom, askTo = wantTo;

  const perPerson: Record<string, { email: string; name: string; hours: number; entries: number }> = {};
  const seen = new Set<string>();
  let pages = 0, terminated = false, outsideWindow = 0;

  for (let p = 1; p <= 40; p++) {
    const q = new URLSearchParams({
      module: '{"type":"task"}', start_date: askFrom, end_date: askTo,
      per_page: '200', page: String(p),
    });
    const r = await fetch(`${ZOHO_V3_BASE}/portal/${ZOHO_PORTAL_ID}/timelogs?${q}`,
      { headers: { Authorization: `Zoho-oauthtoken ${token}`, Accept: 'application/json' } });

    if (r.status === 401) {
      // Bounded, deliberately. Re-running the SAME page means that if Zoho keeps
      // rejecting while refresh keeps succeeding — e.g. the grant lacks a timesheets
      // scope — this would spin without ever advancing. One retry, then stop and
      // report incomplete, which suppresses the alert rather than under-counting
      // hours and naming people off a partial read.
      if (++authRetries > 1) { authFailed = true; break; }
      const fresh = await refreshAndPersist();
      if (!fresh) { authFailed = true; break; }
      token = fresh; p--; continue;
    }
    if (!r.ok) break;

    const body = await r.json().catch(() => null) as { time_logs?: { log_details?: Record<string, any>[] }[]; page_info?: { has_next_page?: boolean } } | null;
    const buckets = body?.time_logs || [];
    let got = 0;
    for (const day of buckets) {
      for (const e of (day.log_details || [])) {
        if (seen.has(e.id)) continue;
        seen.add(e.id); got++;
        const date = String(e.date || '');
        // RULE 2 in practice: verify the filter filtered, and drop what it leaked.
        if (date < wantFrom || date > wantTo) { outsideWindow++; continue; }
        const em = String(e.owner?.email || '').toLowerCase();
        if (!em) continue;
        const hh = String(e.log_hour || '0:00').split(':');
        const h = (parseInt(hh[0], 10) || 0) + Math.min(59, parseInt(hh[1], 10) || 0) / 60;
        const rec = perPerson[em] || (perPerson[em] = { email: em, name: e.owner?.name || '', hours: 0, entries: 0 });
        rec.hours += h; rec.entries++;
      }
    }
    pages++;
    if (got === 0 || !body?.page_info?.has_next_page) { terminated = true; break; }
  }

  // Approved leave overlapping this window makes a person exempt for the week — the
  // same treatment as "no Zoho account", so they are never named.
  // Read through the SAME helper the editor writes with, so the sweep and the editor
  // can never disagree about who is excused. It reads Prisma Postgres and falls back
  // to the Redis mirror; the re-validation below still applies to whatever it returns.
  const leaveList: { email?: string; from?: string; to?: string; reason?: string }[] = await readLeave();

  const leaveFor = (email: string) => {
    const e = String(email || '').toLowerCase();
    // Re-validate the date shape ON READ, not just on write. The store could hold a
    // legacy or hand-edited row; a malformed date under a raw string compare could
    // either hide a real non-logger OR — the cardinal sin — exempt the wrong person.
    // A row that doesn't parse is ignored rather than trusted. String compare is
    // valid ONLY for well-formed YYYY-MM-DD; overlap = from<=winTo && to>=winFrom.
    return (Array.isArray(leaveList) ? leaveList : []).find((L) => {
      const from = String(L.from || ''), to = String(L.to || '');
      if (!ISO_DAY.test(from) || !ISO_DAY.test(to)) return false;
      return String(L.email || '').toLowerCase() === e && from <= wantTo && to >= wantFrom;
    }) || null;
  };

  const roster = ALL_ROSTER.map((m) => {
    const rec = perPerson[m.email.toLowerCase()];
    const onLeave = leaveFor(m.email);
    const structurallyExempt = m.canLogTime === false;
    const canLog = !structurallyExempt && !onLeave;
    const reason = structurallyExempt
      ? (m.noLogReason || 'not expected to log in Zoho Projects')
      : (onLeave ? `on leave ${onLeave.from}–${onLeave.to}${onLeave.reason ? ' · ' + onLeave.reason : ''}` : null);
    return {
      email: m.email, name: m.name, team: m.team || null,
      hours: rec ? Math.round(rec.hours * 10) / 10 : 0,
      entries: rec ? rec.entries : 0,
      // An exempt person is never `logged:false`. That field feeds the wording
      // "logged nothing", which is a claim about their week — and for someone on
      // approved leave or with no Zoho account it is simply untrue.
      logged: canLog ? (!!rec && rec.hours > 0) : true,
      canLogTime: canLog,
      noLogReason: reason,
    };
  });

  const payload = JSON.stringify({
    window: { from: wantFrom, to: wantTo, days },
    // RULE 3 in practice: say whether the set ended or we did. A truncated read would
    // under-report hours and manufacture false "did not log" alerts — the worst
    // possible failure for a feature that names people.
    // `complete` also fails on a bounded-out auth error. A sweep that stopped because
    // Zoho kept refusing is a PREFIX, and the alert must not name anyone from a
    // prefix. Rule 6 in ARCHITECTURE.md, applied.
    complete: terminated && !authFailed, authFailed,
    pagesWalked: pages, entriesSeen: seen.size,
    leakedOutsideWindow: outsideWindow,
    roster,
    notLogged: roster.filter((r) => !r.logged).map((r) => r.name),
    // Stated, not hidden. Whoever reads this should see WHO was left out and why,
    // otherwise a silent omission looks identical to a clean bill of health.
    notAssessed: roster.filter((r) => !r.canLogTime).map((r) => ({ name: r.name, reason: r.noLogReason })),
    builtAt: new Date().toISOString(),
  });

  // 6h: this drives a daily nudge, not a live dial. The FULL payload is cached;
  // every read is scoped as it leaves.
  await kvPut(CACHE_KEY, payload, 6 * 60 * 60);
  return new NextResponse(scopeTimelogPayload(payload, viewer), {
    status: 200, headers: { 'Content-Type': 'application/json', 'X-Cache': 'MISS' },
  });
}
