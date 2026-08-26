# BNG Command Center — Architecture

**Zoho findings last verified against the live portal:** 2026-08-15
**Platform:** Next.js 15 on Vercel (migrated from Cloudflare Pages, Aug 2026)
**Repo:** https://github.com/MarketingBNG/Projects-Command-Center

> **Migration note.** Sections 0 and 4 onward are about **Zoho**, and every one of
> them still holds — the API traps did not change when the host did. Sections 1–3
> were about **Cloudflare** and have been rewritten for Vercel. Where a section
> refers to `public/_worker.js` or `public/index.html`, those files no longer exist;
> the equivalent now lives in `app/api/*` and `components/*` respectively, and the
> comment explaining each trap was carried across with the code.

Everything below was checked against the running system, not inferred from code.
Where something is a trap that has already cost time, it says so.

---

## 0. SIX RULES THAT OVERRIDE EVERYTHING BELOW

**1. Nothing transfers between Zoho API v1 and v3 — not a field name, a filter, a
parameter, or a status value. Probe the endpoint the code actually calls.**

This has now bitten five separate times, each time producing a confident, wrong
answer rather than an error:

| What was assumed | Reality |
|---|---|
| `p.account` on projects | v3 only. **0/200** on v1, where it is `custom_fields[{"Account": …}]` |
| `last_modified_time` on tasks | v3 only. v1 sends `last_updated_time_long` — reading the wrong one reports 0% of tasks touched |
| `${all_open}` status macro + filter grammar | Verified on v3; the task path is v1 |
| `status=archived` on projects | v1 honours it. **v3 accepts and silently ignores it** |
| `?flag=allflag` | Rejected outright (400/6832) while still spending rate budget |

**2. Never trust a sample of this data — compute the population.**

Pagination follows project/creation order, so every page is a cohort, not a random
sample. Two independent reviews measured "no due date" at 74%, 41%, 8% and 0% on the
same portal, and one sorted by `DESC(last_modified_time)` before concluding the team
was active — which measures the sort order, not the firm.

`computeTaskDistribution()` runs over everything the board sweeps and is shown in the
debug panel — but read rule 3 before quoting it.

**3. State the scope of every statistic in the same breath as the number.**

Not *"74% have no due date"* but *"74% of the 200 most-recently-modified open tasks."*
Not *"the population"* but *"the 99 scanned projects, ~5,000 of 24,000+ portal tasks."*
**A number without its denominator is the vehicle every error in this project has
travelled in.**

This rule exists because I broke it. v27.14 labelled `computeTaskDistribution()` "the
full population." Measured: the board sweeps **99 of 7,010 projects (1.4%)**, and the
portal-level task endpoint still reported `has_next_page=true` at page 120 of 200 —
**at least ~24,000 tasks** against the ~5,000 held in the browser. It was a cohort
statistic wearing a population label, which is more dangerous than an obviously
biased sample, because nothing about it looks wrong.

**4. Print one real record before writing code that reads it.**

The `log_hours` field was guessed wrong four times in a row — `total_hours`, `hours`,
`log_hour`, then `log_hours` as a string. It is an object: `{billable_hours,
non_billable_hours}`. Each wrong guess shipped, rendered `[object Object]`, and one of
them produced a *false 100%* "has logged time" metric because an object is truthy. One
`console.log` of one record would have cost thirty seconds and saved all four.

**5. Verify a filter filtered. Do not assume a parameter was honoured.**

This API's signature failure is silent success: ~9 parameters accept input, return
`200`, and ignore it. Asking `/timelogs` for a *wider* date window returned *older*
rows — the window was being reinterpreted, not widened. That produced a report saying
all 17 people had logged nothing. After any filtered call, assert that the returned
set actually falls inside the filter before drawing a conclusion from it.

**6. Prove the set terminated. "I stopped reading" is not "there is no more."**

`has_next_page` is the only evidence a sweep is complete. A loop that ends because it
hit a page cap, a rate limit, or a `break` has produced a prefix, not a set — and a
prefix rendered as a total under-reports every aggregate built on it. Every endpoint
that sweeps now returns an explicit `complete` flag, and the no-log alert refuses to
render when it is false: naming someone as "did not log" off a truncated read is the
worst failure this board can produce.

The debug panel now prints its own scope and distinct-project count alongside every
figure. Widening the browser sweep is NOT the fix — 50+ paged calls per load against a
100-request/2-minute limit would throttle the dashboard. A true portal-wide statistic
needs a cron-side sweep (B7).

The only figure that has held across five independent samples is
`percent_complete = 0` on 100% of tasks: progress is a dead field, and it is the one
number in this project safe to design against.

---

## 1. The one thing to know first

**The browser makes zero Zoho calls.** It reads `/api/roster-tasks?open=1` and nothing
else. Every Zoho request is made server-side from `app/api/*`.

This is not a style preference. The old client scanned 99 hard-coded project IDs, one
call each, on every page load, against a 100-request/2-minute ceiling — so it
rate-limited mid-scan and every figure on screen was computed from a truncated set,
while roster work in the other ~6,900 projects was invisible permanently. Putting a
Zoho `fetch` back in a component re-creates both faults.

**New backend routes go in `app/api/<name>/route.ts`.** Anything a route needs that is
also needed by the UI (roster, permissions, date maths) belongs in `lib/`, which is
framework-free and unit-tested — that shared location is what stopped the old worker's
`ROSTER` and the client's `ROLES_CONFIG` drifting apart.

---

## 2. Deployment

| | |
|---|---|
| Host | Vercel |
| Trigger | Push to `main` |
| Build command | `next build` |
| Framework preset | Next.js |
| Scheduler | GitHub Actions, twice daily (`warm-index.yml`). **No Vercel cron**, no `vercel.json` — runs on Hobby |
| Rollback | Deployments → pick an earlier deployment → Promote to Production |

**There is no Vercel cron, and that is deliberate.** The migration first carried the
worker's 14-minute cron across, and it was wrong twice: it warmed `zohocache:*`, which
the new UI never reads, and it depended on `active_project_ids`, which nothing writes
any more — so it would have 404'd on every run while appearing scheduled and healthy.
That is the "looked done and wasn't" pattern this project keeps paying for.

Hobby's one-cron-a-day cap ruled out the obvious repair anyway: a full sweep is ~7
chunks spread over ~15 minutes to respect Zoho's rate window, and `maxDuration = 60` on
the route means one request advances one chunk and returns. Driving the sweep therefore
means **calling it repeatedly**, which a once-a-day cron cannot do.

Three callers do, and they are layered so that no single one is load-bearing:

| Caller | Fires when | User sees |
|---|---|---|
| The signed-in client (`lib/sweep.ts`) | the index is missing | `IndexBuilding` progress — a silent 15-minute wait reads as broken |
| A full-access viewer (`AppShell`) | their board is older than `BOARD_REFRESH_TRIGGER_MS` (90 min) | nothing; the existing board stays up and the pill keeps reporting its real age |
| GitHub Actions (`warm-index.yml`) | 07:00 and 19:00 IST | nothing; the index is warm before anyone signs in |

Actions, not Vercel, for the scheduled one: a job there has no per-step cap, so it can
loop the route until `ready:true`. It fails the run if the sweep does not finish, because
a silently-stalled index looks identical to a healthy one. All three take the same
`roster_sweep:lock`, so concurrent callers produce one build, and the index TTL is 48h —
long enough that it never expires mid-working-day.

The second row is the one to understand before touching `lib/freshness.ts`. The stale
banner tells people *"it refreshes when a partner opens the board"*, and for a while
nothing made that true: the threshold existed with no caller. A promise the UI makes and
the code does not keep is the founding failure one level up — the screen looking healthy
while nothing is happening behind it. Only full-access roles trigger it, because the
sweep spends the portal's shared Zoho budget.

Side benefit worth keeping in mind before anyone re-adds a Vercel cron: the client is the
only party that knows whether a human actually wants the data, so the Zoho budget is
spent on demand rather than on a 03:00 rebuild for nobody.

One more behaviour changed with the host:

- The worker kept an in-isolate token cache, because Cloudflare reuses V8 isolates.
  That tier is gone; Redis is the first stop. What survives is the *reason* it had a
  `clear()`: on a Zoho 401 the stored token is deleted **before** the refresh, never
  after, or a concurrent request re-reads the dead token mid-refresh.

---

## 3. Secrets and environment

Vercel → Project → Settings → Environment Variables. Full list in `.env.example`.

| Name | Purpose |
|---|---|
| `NEXTAUTH_SECRET` / `NEXTAUTH_URL` | Session signing |
| `GOOGLE_CLIENT_ID` / `_SECRET` | Google SSO |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | The cache: response cache, task index, timelog rollup, project map, sweep lock |
| `DATABASE_URL` | Prisma Postgres — the durable store: leave list and audit log |
| `ZOHO_CLIENT_ID` / `_SECRET` | OAuth client |
| `ZOHO_REFRESH_TOKEN` | Long-lived; mints access tokens |
| `ZOHO_ACCESS_TOKEN` | Legacy static fallback; usually stale |
| `ZOHO_PORTAL_NAME` | `bngadvisorsprivateltd` |
| `CRON_SECRET` | Vercel sends it as `Authorization: Bearer …` |
| `CLIQ_WEBHOOK_URL` | *Optional.* Absent = urgent flags simply don't notify |

`DASHBOARD_PASSWORD` is **retired**. Access is Google SSO, authorised against the
roster in `lib/roles.ts` — deleting a line there is now a real revocation, which the
shared password could never be (see §7). The team password is still in the *old*
repo's git history; that history was not carried into this repo.

**Never put a secret in source.** The team password sat in a code comment for months,
which is what made rotation the only available revocation.

---

## 4. Zoho token lifecycle

```
request → isolate cache (55 min, per edge isolate)
        → ZOHO_KV "access_token" (55 min TTL)
        → env.ZOHO_ACCESS_TOKEN (static, usually expired)
        → no token? mint from refresh token NOW
```

- Zoho access tokens last 60 minutes; we cache for 55.
- On a Zoho 401: clear the isolate cache, refresh, retry once.
- If the refresh fails, the dead token is **purged** from both caches. Leaving it
  meant an isolate replayed a token it already knew was dead for up to 55 minutes.
- If no token exists anywhere, the proxy mints one *before* calling Zoho. Without
  this the dashboard went hard-down and never recovered, because the only refresh
  trigger was a 401 — which requires having sent a token in the first place.

**Recovery when the refresh token is revoked:** see
[RUNBOOK_TOKEN_RECOVERY.md](RUNBOOK_TOKEN_RECOVERY.md). `/api/health` names the cause.

---

## 5. The Zoho API contract — verified, and full of traps

Base: `https://projectsapi.zoho.in/restapi` (India DC — **not** `.com`).
Portal: `bngadvisorsprivateltd`, id `60037687374`.

### Writes are form-encoded, not JSON

```
POST /portal/{portal}/projects/{pid}/tasks/{tid}/
Content-Type: application/x-www-form-urlencoded
priority=High          # capitalised
person_responsible=<ZPUID>
percent_complete=75
```

- **Priority is capitalised on write, lowercase on read.** Send `High`; Zoho returns
  `high`. Never round-trip a read value back into a write.
- **Ownership uses `person_responsible` with a ZPUID.** ZPUID is portal-scoped and is
  *not* the global ZUID. A wrong value makes Zoho accept the call and change nothing,
  so `reassignTask()` reads the task back and refuses to report success otherwise.
- The v3 `owners_and_work.owners.add/remove` JSON shape does **not** apply here.

### Reads

- `?flag=allflag` is **rejected** (400, code 6832). It was used by both cache
  pre-warmers, so every warm call failed while still spending rate budget.
  Use `?index=1&range=200` — and it must stay byte-identical to the browser's query
  or the KV cache keys never match.
- Per-project task responses **omit `project`**, which is why the client line was
  blank. Portal-level responses include it.
- Task `owner.name` is inconsistent: the same project returns `"Manish"` on one task
  and `"Krishna Hasnani"` on another. Match owners by `owner.email`, never by name —
  the portal has six shared-first-name pairs (Manish Thakur/Rajwani, Simran
  Teckchandani/Sadnani, Nidhi Jain/Kalani, Shweta Ramani/Gupta, Tanisha
  Murkya/Khandelwal, Gaurav Daiya/Bansal).

### Project custom fields

There are **no** top-level `account` / `service` / `partner` fields — measured 0/200.
They live in `custom_fields`, an array of single-key objects:

```json
"custom_fields": [{"Service":"IPR Registration India"},{"Account":"skylink …"}]
```

`Account`, `Service`, `Partner`, `Department` are each 100% populated.

`status=all` is **rejected** (6891). Active and archived must be fetched separately;
13 of 99 scanned projects were archived and invisible without it.

### Rate limits

**100 requests per API endpoint per 2 minutes** — roughly 50/min sustained. Per
*endpoint*, so paging `/projects/` does not spend the `/tasks/` budget.
Exceeding it returns HTTP 400 `URL_ROLLING_THROTTLES_LIMIT_EXCEEDED`, and the
penalty has been observed at 24 minutes.

---

## 6. Caching

| Key | TTL | Contents |
|---|---|---|
| `access_token` | 55 min | Zoho access token |
| `refresh_token` | none | Long-lived refresh token |
| `sess:{sid}` | 8 h | Per-user session (httpOnly cookie `bng_sid`) |
| `zohocache:{path}` | 14 min | Task responses — matches the browser poll |
| `zohostale:{path}` | 30 min | Served when Zoho throttles, instead of an error |
| `active_project_ids` | none | Projects that actually returned tasks |
| `project_meta:v1` | 12 h | 7,010 projects → client / service / partner / dept |

The browser paces its scan at 10 projects per 6 seconds. The old pacing (10 per 2s)
ran ~6× over Zoho's ceiling; its own comment called ~300 calls/min "still fast".

---

## 7. Access model and its real limit

| Role | Sees |
|---|---|
| `partner` (Akshay), `controller` (Nidhi Jain) | Every team member |
| `manager` (team leader) | Their own team, plus anyone in `can_see` |
| `member` | Only themselves |

Defined **once**, in `lib/roles.ts` — that one file is the roster, the permission
matrix and the sign-in allow-list. `tools/test_visibility.mjs` asserts the whole model.

> Until Aug 2026 this lived in two hand-maintained copies (`ROLES_CONFIG` in
> `index.html` decided what you saw, `ROSTER` in `_worker.js` decided whether you
> could log in) that had to be edited together. An address in one and not the other
> silently locked someone out, or let them in. The migration collapsed them.

**Removing someone from `lib/roles.ts` now revokes their access** at the next request:
the NextAuth `signIn` callback rejects any Google account not on the list, and the JWT
callback re-reads the roster on every refresh, so a mid-session removal takes effect
without waiting for the next login.

> This was **not** true before, and the old version of this section said so: under a
> single shared password, a removed person who knew it could present a current
> colleague's email — addresses are public — so rotating the password for all 25
> people was the only revocation available. That was BLOCKAGE_REGISTER **B1**, and
> Google SSO closes it.

Writes still fail closed: a request that cannot prove a role may not mutate Zoho. That
guard runs in `app/api/zoho/[...path]/route.ts`, on the server, before anything reaches
Zoho. `canWriteTask` in the UI is an affordance, not the boundary — a stale tab or a
direct call bypasses it.

---

## 8. Tests

```bash
npm test                           # all six suites, 206 assertions
node tools/test_matcher.mjs        # 42 — owner attribution, misattribution guards
node tools/test_timelog_alert.mjs  # 42 — the no-log alert, incl. exemptions and parity
node tools/test_server.mjs         # 38 — timelog scoping, write permission, cache keys, token refresh
node tools/test_render.mjs         # 33 — the "[object Object]" class of bug
node tools/test_board.mjs          # 29 — swimlane column placement, pinned to fixed dates
node tools/test_visibility.mjs     # 22 — the access model
```

They import `lib/*.ts` directly under Node's native type stripping (Node 20.9+; 23.6+
runs it unflagged). No test framework, no network, no build step.

> Four of these suites used to string-extract functions out of `public/index.html`
> via an absolute path from one developer's machine, so they threw on any clean clone
> — coverage that looked real and could not run. They import real modules now.

**206 assertions.** This list has been wrong before — it once named three suites and
135 assertions while five existed, so anyone running "the tests" silently skipped the
two that guard the feature most likely to harm someone. If you add a suite, add it
here in the same commit.

They run the real code by extracting it from the shipped files, so they fail if
someone edits the roster or the matcher and forgets to re-check.

---

## 8b. Standing rules earned the hard way

**Never return a cached object shape older than the renderer expects.**
`localStorage.task_cache` is returned verbatim on a cache hit. When the task shape
gained client/service/partner, cached objects lacked them — so a correct, deployed
feature was invisible for a full cache TTL, three times running. Every conventional
check passed: code right, deploy right, API right, screen wrong.
`TASK_CACHE_VERSION` now guards it. **Bump it whenever the task shape gains a field.**

**Zoho sends `last_updated_time_long`, not `last_modified_time`.**
Reading the wrong one returns "0% of tasks touched", which looks like a team doing
nothing. Field names here are not guessable — probe them.

**Activity, not schedule, is the primary signal on this data.**
Measured on this portal: 41% of open tasks have no due date, and
`percent_complete` is 0 on 100% of them. A due-date board is structurally blind, and
progress is a dead field. `Active Now` keys on In Progress ∪ touched-recently ∪
time-logged, and every row states which evidence put it there.

**Monitoring must watch the body, not just the status code — but here both work.**
`/api/health` deliberately returns **503** when data is stale, not a cheerful 200.
Do not assume a health endpoint always returns 200; on this one, staleness is a hard
failure by design.

---

## 9. Known gaps

- `marketing@usaindiacfo.com` is not a Zoho Projects portal user, so Karan can log
  in but has no tasks.
- The team password and client roster are in the **old** repo's git history. This repo
  starts from a clean initial commit, so neither is reachable here — but the old repo
  should be deleted or made private (BLOCKAGE_REGISTER B3).
- ~10% of projects have an empty `Account` field in Zoho — a data-entry gap. The
  debug panel shows the resolution rate and warns below 95%.
- The 99-project scan still exists. A portal-level filtered query would replace it,
  but the filter grammar needs verifying first (status must be passed as option IDs;
  `pattern` must use uppercase `AND`).

## The `deepmerge-ts` override in package.json

`package.json` carries one `overrides` entry:

```json
"overrides": { "deepmerge-ts": "^8.0.2" }
```

**Why.** `prisma` 7.10.0 depends on `@prisma/config`, which pins `deepmerge-ts` 7.1.5.
That version carries GHSA-ggr8-5vv4-36mx (stack exhaustion when merging recursive object
graphs), reported as three high-severity advisories by `npm audit`. The advisory is real
but unreachable here — the only thing `@prisma/config` merges is `prisma.config.ts`, a file
we write — so it was never an exploitable path in this app.

**Why an override rather than a version bump.** The only Prisma release that ships a fixed
`deepmerge-ts` is 8.0.0-rc, a release candidate. Pulling a pre-release ORM into a
production dashboard to silence an advisory in a config parser is the wrong trade. The
override lifts just that transitive package to 8.0.2, which is API-compatible for the
`merge` call `@prisma/config` makes.

**Verified after applying it:** `npx prisma validate` loads `prisma.config.ts` and reports
the schema valid; `npx prisma generate` produces the client; `npm audit` reports zero
vulnerabilities; the full suite and the production build pass.

**When to remove it.** As soon as `prisma` ships a stable release depending on
`deepmerge-ts` 8 — then drop the `overrides` block and confirm `npm audit` is still clean.
Leaving a stale override is how a dependency gets silently pinned behind its own upstream.
