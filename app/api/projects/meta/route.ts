// Client / service / partner for every project. Port of _worker.js:1666-1842.
//
// Built server-side, once, shared by the whole team via the store. The naive
// alternative (a project lookup per task) is ~1,142 calls per dashboard load — the
// same mistake as the old 99-project scan, an order of magnitude worse.
//
// Verified against the live portal 2026-08-15, n=200 projects:
//   • There are NO top-level `account` / `service` / `partner` fields on v1. They
//     read 0/200. Anything using p.account resolves null for every project and then
//     silently falls back to parsing the client out of the project name, which
//     produces plausible WRONG client names — worse than showing none.
//   • The real v1 data is in `custom_fields`, an ARRAY of single-key objects:
//       [{"Service":"IPR Registration India"},{"Account":"skylink …"},…]
//     Account / Service / Partner / Department are each 100% populated.
//   • The portal holds 4,672 projects = 24 pages at range=200.
//
// Rate limits are per-API-endpoint, so paging /projects/ does not spend the /tasks/
// budget the dashboard needs.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { scopeProjectMeta } from '@/lib/task-scope';
import { ZOHO_PORTAL, ZOHO_PORTAL_ID, ZOHO_PROJECTS_BASE, ZOHO_V3_BASE, PROJECT_META_TTL } from '@/lib/cache';
import { conditional } from '@/lib/http';
import { kvGet, kvPut } from '@/lib/redis';
import { getAccessToken } from '@/lib/zoho';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const META_KEY = 'project_meta:v1';

interface MetaRow { n: string; c: string; u: string; s: string; p: string; d: string; a: number }

// ── v1 label reader (FALLBACK ONLY) ──────────────────────────────────────────
// v1 keys custom_fields by DISPLAY LABEL, which anyone can rename in the Zoho project
// layout. Rename "Account" to "Client" and every task silently loses its client.
// Hence: aliases, case-insensitive, trimmed — and unmatched labels are logged rather
// than nulled quietly.
const CF_ALIASES: Record<string, string[]> = {
  client:     ['account', 'client', 'customer'],
  service:    ['service', 'service line'],
  partner:    ['partner', 'engagement partner'],
  department: ['department', 'dept', 'practice'],
};

function cfAlias(proj: Record<string, any>, logical: string): string | null {
  const want = CF_ALIASES[logical];
  for (const entry of (proj.custom_fields || [])) {
    for (const [k, v] of Object.entries(entry || {})) {
      if (want.includes(String(k).trim().toLowerCase())) return v as string;
    }
  }
  return null;
}

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session?.user?.email) return NextResponse.json({ error: 'SESSION_EXPIRED' }, { status: 401 });

  const url = new URL(request.url);
  const cached = await kvGet(META_KEY);
  if (cached && url.searchParams.get('rebuild') !== '1') {
    // v27.66: the FULL map stays cached; only the wire is trimmed. Without this a member
    // whose board shows a dozen tasks could pull the firm's entire client list — 7,000+
    // project→client names — from an endpoint that merely labels their own cards.
    const scoped = await scopeProjectMeta(cached, session.user);
    // Conditional on the SCOPED bytes, never on the cache entry. A member and a partner
    // get different bodies from the same entry, so a validator derived from the entry
    // would let one caller's 304 be answered against the other's copy. See lib/http.ts.
    return conditional(request, scoped, { 'X-Cache': 'HIT' });
  }

  const { token } = await getAccessToken();
  if (!token) return NextResponse.json({ error: 'No Zoho token' }, { status: 503 });

  const headers = { Authorization: `Zoho-oauthtoken ${token}`, Accept: 'application/json' };
  const meta: Record<string, MetaRow> = {};
  let pages = 0, truncated = false, source = 'v3';

  // ── v3 first ────────────────────────────────────────────────────────────────
  // Both API versions are live on the same token and return the same data shaped
  // differently. v3 is used here deliberately:
  //   v1: custom_fields[{"Account": "..."}]  — keyed by an editable label
  //   v3: account:{value, record_id, url}, service, partner, projects_cf_0001
  // v3's names are stable API identifiers, so a layout rename cannot break the join,
  // and account.url gives a free click-through to the CRM record.
  // Tasks stay on v1: that path is proven and the two versions do NOT share a query
  // grammar — a filter contract verified on v3 does not transfer to v1.
  const readV3 = (p: Record<string, any>): MetaRow => ({
    n: p.name || '',
    c: p.account?.value || '',
    u: p.account?.url || '',
    s: typeof p.service === 'object' ? (p.service?.value || '') : (p.service || ''),
    p: typeof p.partner === 'object' ? (p.partner?.value || '') : (p.partner || ''),
    d: typeof p.projects_cf_0001 === 'object' ? (p.projects_cf_0001?.value || '') : (p.projects_cf_0001 || ''),
    a: 0,
  });

  for (let page = 1; page <= 30; page++) {
    const r = await fetch(`${ZOHO_V3_BASE}/portal/${ZOHO_PORTAL_ID}/projects?per_page=200&page=${page}`, { headers });
    if (!r.ok) { truncated = true; break; }
    const body = await r.json().catch(() => null);
    const list = (Array.isArray(body) ? body : (body?.projects || [])) as Record<string, any>[];
    for (const p of list) {
      const id = String(p.id_string || p.id || '');
      if (!id || meta[id]) continue;
      meta[id] = readV3(p);
    }
    pages++;
    if (list.length < 200) break;
    if (page === 30) truncated = true;
  }

  // HYBRID, and deliberately so.
  // v3 SILENTLY IGNORES every status parameter — status=archived, =closed,
  // project_status=archived, is_completed=true all return the identical active list
  // (probed 2026-08-15, 0 new ids on any of them). Silent ignoring is the worst kind
  // of failure: a v3-only build looks complete and quietly omits 2,338 archived
  // projects, which cost 14 of the 99 scanned projects their client name. v1 is the
  // only version that returns archived projects. Work continues on archived projects,
  // so a client name must not disappear when a project is closed out.
  // NOTE: `status=all` is rejected (Zoho 6891 "Given URL is wrong"); the two scopes
  // must be fetched separately.
  let v1Archived = 0;
  for (let i = 0; i < 30; i++) {
    const r = await fetch(
      `${ZOHO_PROJECTS_BASE}/portal/${ZOHO_PORTAL}/projects/?index=${1 + i * 200}&range=200&status=archived`, { headers });
    if (!r.ok) { truncated = true; break; }
    const body = await r.json().catch(() => ({})) as { projects?: Record<string, any>[] };
    const list = body.projects || [];
    for (const p of list) {
      const id = String(p.id_string || p.id || '');
      if (!id || meta[id]) continue;  // an active v3 entry always wins
      meta[id] = {
        n: p.name || '', u: '',
        c: cfAlias(p, 'client') || '',
        s: cfAlias(p, 'service') || '',
        p: cfAlias(p, 'partner') || '',
        d: cfAlias(p, 'department') || '',
        a: 1,
      };
      v1Archived++;
    }
    pages++;
    if (list.length < 200) break;
  }
  if (Object.keys(meta).length) source = `v3-active+v1-archived(${v1Archived})`;

  // ── v1 fallback ─────────────────────────────────────────────────────────────
  // Only if v3 produced nothing (version withdrawn, scope revoked). Keeps the
  // dashboard working on the older shape rather than showing no clients at all.
  if (!Object.keys(meta).length) {
    source = 'v1-fallback';
    pages = 0;
    const unmatched = new Set<string>();
    for (const scope of ['active', 'archived']) {
      for (let i = 0; i < 30; i++) {
        const r = await fetch(
          `${ZOHO_PROJECTS_BASE}/portal/${ZOHO_PORTAL}/projects/?index=${1 + i * 200}&range=200&status=${scope}`, { headers });
        if (!r.ok) { truncated = true; break; }
        const body = await r.json().catch(() => ({})) as { projects?: Record<string, any>[] };
        const list = body.projects || [];
        for (const p of list) {
          const id = String(p.id_string || p.id || '');
          if (!id || meta[id]) continue;
          const c = cfAlias(p, 'client');
          if (!c) for (const e of (p.custom_fields || [])) Object.keys(e || {}).forEach((k) => unmatched.add(k));
          meta[id] = {
            n: p.name || '', c: c || '', u: '',
            s: cfAlias(p, 'service') || '',
            p: cfAlias(p, 'partner') || '',
            d: cfAlias(p, 'department') || '',
            a: scope === 'archived' ? 1 : 0,
          };
        }
        pages++;
        if (list.length < 200) break;
      }
    }
    if (unmatched.size) console.log('[ProjectMeta] v1 labels seen but not mapped:', [...unmatched].join(', '));
  }

  const payload = JSON.stringify({
    built: new Date().toISOString(),
    count: Object.keys(meta).length,
    pages, truncated, source, meta,
  });
  // 12h: projects change slowly, tasks change constantly.
  await kvPut(META_KEY, payload, PROJECT_META_TTL);
  console.log(`[ProjectMeta] built ${Object.keys(meta).length} projects over ${pages} pages`);
  // Scope the freshly built map too — the cache write above keeps the full copy.
  const scopedFresh = await scopeProjectMeta(payload, session.user);
  return conditional(request, scopedFresh, { 'X-Cache': 'MISS' });
}
