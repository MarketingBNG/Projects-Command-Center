# BNG Command Center

Internal Zoho Projects dashboard for BNG Advisors / USAIndiaCFO. Shows the firm's
roster their tasks, a swimlane board, and a weekly "who hasn't logged time" check.

**Next.js 15 (App Router, React 19), deployed on Vercel.** Migrated from a
single-file vanilla SPA on Cloudflare Pages in Aug 2026 — see
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for what changed and why.

## Layout

```
app/          routes. `page.tsx` is the whole UI (client-only); `api/*` is the backend.
components/   the views — one per tab, plus the shell, panels and modals.
lib/          all logic, framework-free and unit-tested: roster, permissions,
              owner matcher, date helpers, board columns, Zoho token lifecycle.
tools/        test suites (plain node, no framework) and the xlsx seed script.
docs/         architecture, runbooks, blockage register.
```

The single most important file is [lib/roles.ts](lib/roles.ts). It is the roster, the
permission matrix **and** the sign-in allow-list. Removing someone from it revokes
their access at the next request.

## Run locally

1. `cp .env.example .env.local` and fill it in. You need Google OAuth credentials,
   an Upstash Redis database (the cache), a Prisma Postgres database (`DATABASE_URL`
   — the durable store for the leave list and the audit log), and the Zoho client
   ID/secret/refresh token. Apply the schema once with `npm run db:deploy`.
2. `npm install`
3. `npm run dev` → http://localhost:3000
4. `npm test` — 206 assertions across 6 suites, no network needed.

Sign-in requires a Google account on the roster at an allowed domain. There is no
password and no local bypass; if you cannot sign in, check `/api/health` first.

## How data flows

The browser makes **zero** Zoho calls. It reads one endpoint:

```
GET /api/roster-tasks?open=1     → the swept, roster-filtered, open-only task set
```

That set is built by a resumable sweep of the whole portal (`?sweep=1`, repeated until
`complete:true` — the client does this for you) and cached for 48h. This exists because
the old client-side scan of 99 projects hit Zoho's 100-request/2-minute ceiling on
every page load, and because roster work living in any of the other ~6,900 projects
was invisible. See [docs/SCOPE_FINDING.md](docs/SCOPE_FINDING.md).

Everything else goes through `/api/zoho/*`, which holds the token, caches responses
for 14 minutes, serves a 30-minute stale copy when Zoho throttles, and refuses writes
from anyone below manager.

## API

| Route | Purpose |
|---|---|
| `/api/auth/[...nextauth]` | Google SSO, authorised against the roster |
| `/api/zoho/[...path]` | Zoho proxy — token, cache, role write-guard, audit log |
| `/api/roster-tasks` | the portal sweep (`?sweep=1`, `?open=1`, `?restart=1`) |
| `/api/projects/meta` | client / service / partner per project (12h cache) |
| `/api/priority-order` | the shared drag-to-reorder order |
| `/api/task-request` | member task requests awaiting a partner |
| `/api/timelogs/week` | the 7-day logging sweep, scoped per viewer |
| `/api/timelogs/leave` | the leave list (partner/controller only) |
| `/api/notify/urgent` | optional Zoho Cliq ping, best-effort |
| `/api/audit` | read back the write log (partner/controller only) |
| `/api/health` | uptime probe — **503 when data is stale**, by design |

There is **no Vercel cron**. Three things keep the index warm instead, in order of
who notices first:

1. **The signed-in client**, when the index is missing — it drives the sweep
   (`lib/sweep.ts`) and shows progress, because a 15-minute silent wait reads as broken.
2. **A partner opening a board older than 90 minutes** — the same sweep, in the
   background, with the existing data left on screen (`BOARD_REFRESH_TRIGGER_MS`).
3. **GitHub Actions**, every 30 minutes (`.github/workflows/warm-index.yml`), so the
   index is warm before anyone signs in and never far behind Zoho.

A Redis lock (`roster_sweep:lock`) keeps all three to one build. Actions rather than
Vercel cron because a full sweep is ~14 chunks over ~12 minutes and one request advances
one chunk — a once-a-day cron cannot drive that sequence; an Actions job can.

### How fresh the board actually is

Worst case ~45 minutes: the 30-minute sweep cadence plus the ~12 minutes a sweep takes.
It is not real time, and it cannot cheaply be made so — Zoho's portal task endpoint
supports no "modified since" filter and no sort order (probed 24 Aug 2026: recognised
params are silently ignored, unrecognised ones 400), so there is no incremental refresh
available. Every refresh is all 158 pages or none.

Two things close the gap where it matters, without polling harder:

* **The detail panel reads its task live** from v3 on open (`/api/task/[id]`), so the
  record you are about to edit is current even if the index is 40 minutes old.
* **Zoho webhooks** would give true real time by pushing single-task updates as they
  happen. Deliberately not built yet — it is the right answer, not a quick one.

## Health

`/api/health` returns 503, not 200, when the dashboard has not reached Zoho in 90
minutes. That is deliberate: the founding incident was 78 days of stale data
rendering perfectly while every request succeeded. A monitor that only watches for
errors would have stayed silent through all of it.

## Things that will bite you

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before changing anything that
touches Zoho. The short version:

- **Tasks are v1, the project map is v3.** The two APIs disagree on keys, formats and
  query grammar. A contract verified on one does not transfer to the other.
- **Zoho silently ignores most filters.** `owner`, `status`, `is_completed`, `my_tasks`
  all return the identical unfiltered rows with HTTP 200. Verify a filter filtered.
- **Rate limit is 100 requests per endpoint per 2 minutes.** Per endpoint — paging
  `/projects/` does not spend the `/tasks/` budget.
- **Never widen a timelog window to be safe.** A wider request returns *older* rows,
  not a superset. Ask for the exact range.
- **`app/globals.css` is a verbatim port and the class names are the visual contract.**
  Do not re-author it. Read the containment comment before touching the board.
