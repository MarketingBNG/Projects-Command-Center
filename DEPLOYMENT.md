# Deployment

Next.js 15 on **Vercel**. Superseded the Cloudflare Pages deployment in Aug 2026.

## First-time setup

### 1. Google OAuth

Google Cloud Console → APIs & Services → Credentials → **Create OAuth client ID** →
Web application.

- Authorised JavaScript origins: `https://<your-vercel-domain>`
- Authorised redirect URIs: `https://<your-vercel-domain>/api/auth/callback/google`

Add `http://localhost:3000` and `http://localhost:3000/api/auth/callback/google` too
if you want local sign-in.

Copy the client ID and secret into `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`.

> Only accounts on the roster in [`lib/roles.ts`](../lib/roles.ts) can sign in, at
> `@usaindiacfo.com` or `@bngadvisors.com`. The `hd` parameter on the Google button is
> a hint to the account chooser, **not** the boundary — the `signIn` callback is.

### 2. Upstash Redis — the cache

Vercel → Storage → Upstash Redis (or upstash.com directly). The integration sets
`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` automatically.

This replaces the Cloudflare `ZOHO_KV` namespace. Everything in it is either derived
from Zoho or expendable — losing the lot costs one slow reload, nothing else:

| Key | TTL | What |
|---|---|---|
| `access_token` | 55 min | Current Zoho access token |
| `refresh_token` | none | Long-lived; mints access tokens |
| `zohocache:*` | 14 min | Primary Zoho response cache |
| `zohostale:*` | 30 min | Stale backup, served when Zoho throttles |
| `last_data_ok` | none | Timestamp `/api/health` measures staleness against |
| `roster_tasks:v2` | 48 h | The completed portal sweep. Key lives in `lib/cache.ts` (`ROSTER_TASKS_KEY`) — bump it whenever the stored record's shape changes, so a stale payload misses instead of being read with fields missing |
| `roster_sweep:acc:v2` / `:cursor:v2` | 6 h | In-progress sweep state. Versioned with the record shape — a part-built v1 accumulator must never be resumed into a v2 sweep |
| `project_meta:v1` | 12 h | Client / service / partner per project |
| `timelogs:week:7` | 6 h | The weekly logging sweep |
| `timelogs:leave` | none | Mirror of the leave list — read only when the database is down |
| `audit:YYYY-MM-DD` | 90 d | Fallback audit sink — written only when the database is down |
| `roster_sweep:lock` | short | Sweep lock. **Stays in Redis** — it needs atomic `SET NX` |

### 2b. Prisma Postgres — the durable store

The leave list and the audit log used to live in Redis and should not have. The leave
list is user-entered, exists nowhere else, and was stored with **no TTL in a store that
is allowed to evict** — and an empty leave list makes the no-log alert accuse someone
who was on approved leave. The audit log rewrote one JSON array per day on every
append, so two concurrent writes could silently lose one, and a 2000-entry cap dropped
the oldest events of a busy day.

Provision, then apply the schema:

```bash
npx prisma init --db        # or create the database in the Prisma Data Platform
# put the prisma+postgres://… URL in DATABASE_URL (Vercel + .env.local)
npm run db:deploy           # prisma migrate deploy
npm run db:backfill         # one-time: copy the existing Redis data across
```

| Table | Retention | What |
|---|---|---|
| `leave_entry` | none | The approved-leave list |
| `audit_event` | 90 d, pruned on read | One row per write against a Zoho record |

Postgres has no TTL, so the 90-day expiry Redis gave for free is now an explicit prune
in `lib/audit.ts`, called from `/api/audit`. There is no scheduler in this app, and a
partner reads that log often enough that piggybacking beats a cron nobody owns.

Both paths keep Redis as an **outage fallback**, so an unreachable database degrades
rather than breaks: leave reads fall back to the mirror, audit writes fall back to the
old day-array sink, and `/api/health` reports `database_reachable: false` so the
degradation is visible instead of silent. Leave *writes* are the exception — they are
refused with a 503, because telling someone their save worked when it did not is how
the list quietly goes wrong.

### 3. Zoho

`ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_REFRESH_TOKEN`, `ZOHO_PORTAL_NAME`.

Scopes on the refresh token:

```
ZohoProjects.portals.READ,ZohoProjects.projects.READ,ZohoProjects.tasks.ALL,ZohoProjects.users.READ
```

The dashboard never asks a user to paste a token. There is no browser OAuth flow —
the refresh token lives server-side only. If it is revoked, `/api/health` says so by
name (`last_refresh_error: invalid_code`); see
[docs/RUNBOOK_TOKEN_RECOVERY.md](docs/RUNBOOK_TOKEN_RECOVERY.md).

### 4. Remaining env

`NEXTAUTH_SECRET` (`openssl rand -base64 32`) and `NEXTAUTH_URL` (the production URL)
are required.

`CRON_SECRET` and `CLIQ_WEBHOOK_URL` are **optional**. `CRON_SECRET` only enables
driving the sweep from a terminal without signing in; leave it unset and that path is
simply refused.

### 5. First sign-in — no manual step

**There is nothing to run.** The browser reads a pre-built task index, and if that
index is missing the app builds it itself: sign in, and it shows *"Building the task
index — N tasks found"* until it is ready.

That takes **10–15 minutes on the very first sign-in**, almost all of it deliberate
waiting to stay inside Zoho's 100-requests-per-2-minutes limit. You can leave the tab
open. It happens again only if nobody signs in for two days (the index has a 48-hour
TTL), and a server-side lock means several people signing in at once produce one
build, not several.

If you would rather drive it from a terminal — recovering a broken index without
signing in, for instance — the endpoint still accepts a shared key:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" \
  "https://<domain>/api/roster-tasks?sweep=1"
```

Repeat until `complete: true` (roughly 5–7 calls), **~2 minutes apart**. A response
with `stalled: true` means the cursor did not advance — read `fetchError`, wait, retry.
It will not silently claim progress.

## Routine deploys

Push to `main`. Vercel builds and promotes automatically.

Rollback: Deployments → pick an earlier one → **Promote to Production**.

## No scheduler

There is **no cron and no `vercel.json`**, which means **no plan requirement** — this
runs on Hobby.

That is a deliberate reversal. The port originally carried the worker's 14-minute cron
across, and it was wrong twice over: it warmed `zohocache:*`, which the new UI does not
read, and it depended on `active_project_ids`, which nothing writes any more — so it
would have returned `404` on every run while looking scheduled and healthy. Hobby's
one-cron-a-day limit then made the obvious fix impossible anyway, because a single
invocation cannot finish a multi-chunk sweep inside the function timeout.

The client drives the sweep instead. It is the only party that knows whether anyone
actually needs the data, so the Zoho budget is spent on real demand rather than on a
03:00 rebuild for nobody.

## Verifying a deploy

```bash
curl -i https://<domain>/api/health
```

**200** = connected and fresh. **503** = act on the `verdict` field, which is written
in plain English for a non-developer.

A 503 for staleness is intentional. The founding incident was 78 days of stale data
rendering perfectly while every request returned 200 — a monitor that only watches for
errors would have stayed silent through all of it. Point an uptime monitor at this
endpoint and let it go red.

### Prove the gate is actually closed

`/api/health` is public by design, so a 200 from it says nothing about access control.
Test the gate the only way that counts — by external behaviour, from an unauthenticated
client, against a route that holds real data:

```bash
# No session cookie. Both MUST refuse.
curl -s -o /dev/null -w '%{http_code}\n' https://<domain>/api/roster-tasks   # expect 401
curl -s -X POST -o /dev/null -w '%{http_code}\n' https://<domain>/api/zoho/portal/x/projects/1/tasks/1/   # expect 401
```

A 200 from either means every client's task data is readable by anyone with the URL.

Do not substitute a green tick in the Google Cloud or Vercel console for this. A
console shows what was *configured*; the curl shows what the server actually *does*,
and the two have disagreed before. This standard is inherited from the Cloudflare
Access runbook that used to live in `docs/` — the mechanism it described is long gone,
but the way it proved enforcement is the part worth keeping. Re-run these after any
change to [lib/auth.ts](lib/auth.ts) or the roster.

## What is gone

| Was | Now |
|---|---|
| `DEPLOY.cmd` / `wrangler pages deploy` | `git push` |
| Cloudflare Cron Trigger / `/api/cron/refresh` | the client builds the index on demand |
| `/api/projects/save` | deleted — nothing read what it wrote |
| `public/_headers` | `headers()` in `next.config.ts` |
| `public/_redirects` (SPA fallback) | App Router |
| `functions/` (dead code — Pages ignored it) | deleted |
| `server.js` local proxy | `npm run dev` |
| `DASHBOARD_PASSWORD` | Google SSO + the roster |
| Cloudflare Access | Google SSO |
