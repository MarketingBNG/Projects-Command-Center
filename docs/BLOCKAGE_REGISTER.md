# BNG Command Center — Blockage Register

**As at:** 2026-08-16
**Platform:** migrating to Next.js on Vercel; the Cloudflare Pages site is still the
live one until cutover.

> **Migration update, 16 Aug 2026.** The Next.js rewrite lands in a **new repo**
> (`MarketingBNG/Projects-Command-Center`) as a single clean initial commit, with no
> history carried over. That closes **B3** and **B11** together, and Google SSO closes
> **B1**. Statuses below are updated; the evidence for each is stated inline. **B2 is
> unaffected and still red** — the Zoho client secret is live, is in the old repo's
> history, and must be rotated regardless of what happens to that repo.

Every item below was probed against the live system before being written down.
Where something is listed as fixed, the evidence is stated. Where it is open, the
owner is named — because the single most expensive pattern in this project has been
work that *looked* done and wasn't.

**Three categories, by who can clear it:**

| | Meaning |
|---|---|
| 🔴 **MANUAL** | Only Akshay. Needs credentials, a terminal, or a decision. I cannot do these and will not pretend otherwise. |
| 🟠 **CHROME** | I can drive the browser; you type any secret. Shared work. |
| 🟢 **CODE** | I can complete alone. |

---

## PART 1 — OPEN BLOCKAGES

### 🔴 B2. Rotate the Zoho client secret — **the only red item left**

**Why it blocks:** the secret was rendered into a session transcript when the API
Console page was read. Nothing was exposed publicly, but by your own standing rule a
secret seen in chat is burned. It is **also in the old repo's git history**, which
still exists — so this is not resolved by the new repo being clean.

**Fix:** api-console.zoho.in → the Self Client → regenerate secret → set
`ZOHO_CLIENT_SECRET` in Vercel → mint a fresh refresh token and set
`ZOHO_REFRESH_TOKEN` (see [RUNBOOK_TOKEN_RECOVERY.md](RUNBOOK_TOKEN_RECOVERY.md)).

**Do this deliberately, not mid-outage** — it invalidates the current refresh token,
so the dashboard is down until the new one is in place. `/api/health` will report
`last_refresh_error: invalid_client` while it is wrong, which is how you will know.

**Effort:** 10 minutes.

---

### ✅ B11. Repo in a personal GitHub account — **CLEARED 16 Aug**

Was: `akshaynahar07-crypto` held the firm's operating dashboard, access model, team
structure and deploy pipeline for a 120-person practice, under a single owner.

**Cleared by:** the Next.js rewrite is published to
`MarketingBNG/Projects-Command-Center`, a firm-controlled account, and Vercel deploys
from there.

**Still worth doing:** move that repo into a GitHub **Organisation with at least two
owners**. A single-owner firm account is better than a single-owner personal account,
but it is the same failure mode. Downgraded from red, not eliminated.

---

### ✅ B3. Client roster in git history — **CLEARED 16 Aug**

Was: `data/initial_tasks.json` (6,946 lines of client task data) was deleted from the
tree but remained readable in every earlier commit.

**Cleared by:** the new repo starts from a single clean initial commit. No history was
carried across, so there are no earlier commits to read it from — exactly the combined
path the old B11 entry recommended.

`docs/purge-history.sh` has been **deleted**. It was never run, it is no longer needed,
and leaving a script that rewrites history and force-pushes sitting in a repo where the
history is already clean is a foot-gun with no remaining upside.

**Verified before publishing:** the working tree contains no `data/`, `.env`, `.xlsx`,
`wrangler.toml` or token files (`.gitignore` covers all of them), and no
`DASHBOARD_PASSWORD` value. The only credential-shaped strings are the Zoho **client
ID** — not a secret on its own — and obviously-fake test fixtures.

**The old repo still holds the full history.** Delete it or make it private; until
then B3 is cleared for the *new* repo only.

---

### ✅ B1. Shared `DASHBOARD_PASSWORD` — **CLEARED 16 Aug**

Was: one shared secret for ~25 people with public email addresses. Removing someone
from the roster did not revoke anything; rotating the password for everyone at once
was the only revocation available. Four people had been removed from the roster
(Gaurav, Abhuday, Shrishti, Mukund) and could all still sign in.

**Cleared by:** Google SSO via NextAuth, restricted to `@usaindiacfo.com` /
`@bngadvisors.com` and authorised against the roster in `lib/roles.ts`. There is no
password to leak or rotate. **Deleting a line from that file is now the revocation**,
and it takes effect at the next request rather than the next login, because the JWT
callback re-reads the roster on every refresh.

The old entry's target state was Cloudflare Zero Trust Access; the migration to Vercel
made Google SSO the equivalent, and it is stronger in one respect — the roster check
means a valid company Google account is still not sufficient.

This also makes **C12** and **C13** permanently moot rather than repeatedly managed.

---

### ✅ B13. Time-log roster was visible to everyone signed in — **CLEARED 15 Aug**

Found while building the no-log alert, not reported by anyone. `/api/timelogs/week`
returned **every person's hours to every signed-in caller**, and the browser simply
chose not to draw them. Any member who opened devtools had the whole roster —
directly contrary to the access model you confirmed ("team member can only see
their").

Now scoped in the worker: partner/controller see everyone, a team leader sees their
own team, a member sees only themselves. Two details that would otherwise have made
the fix cosmetic:

- Scoping happens **as the response leaves**, not before caching. One cache key
  serves every viewer, so scoping on the way in would have let the first requester's
  permissions decide what everyone else saw.
- `notLogged` is rebuilt from the visible set. Passing the original list through
  would leak by omission — a member could count names never sent to them.

**Evidence:** `tools/test_server.mjs` asserts the scoping function directly, on emails
rather than names (a team label legitimately contains its leader's name), including
that an unidentified caller receives nobody rather than everybody.

**This entry originally overstated the fix, and the correction matters more than the
fix.** The old `handleAuthLogin` validated only the **shared** `DASHBOARD_PASSWORD`
and then minted a session for **whatever roster email the client sent**. So any of the
17 could sign in as `akshay@usaindiacfo.com` with the team password and receive a
genuine `role: partner` session — and with it, the full roster. Scoping the payload
raised the bar from *"open devtools"* to *"deliberately sign in as a colleague"*, which
is a real improvement — the first is accidental discovery, the second is a decision
someone has to make — but it was **not** confidentiality.

**Now closed properly (16 Aug).** Identity comes from Google, so the email is proved
rather than asserted, and the role is read from the roster on the server. Claiming to
be Akshay now requires Akshay's Google account. Both halves are needed: scoping alone
was insufficient, and SSO without scoping would have shipped the whole roster to
everyone.

**Limit worth stating:** live confirmation with real signed-in sessions needs you
logged in — I don't handle the password, so the proof here is the suite against the
real worker code, plus the live anonymous request returning 401.

---

### ✅ B14. No alert when someone doesn't log time — **CLEARED 15 Aug**

Your ask: *"if they dont log there should be an alert on their portal and it should
reflect me also."*

Built narrow, on purpose. Every user sees their own missing-log warning; partners and
controllers additionally see who across the roster is missing, plus anyone under 10
hours. A member is **never** shown a colleague list — a nudge is personal, a roster
view is oversight, and merging them turns a reminder into a leaderboard.

The alert **refuses to render unless the sweep reports `complete`**. This is not
caution for its own sake: the first live run of this endpoint asked for a wider date
window, got older rows back, and would have reported all 17 people as having logged
nothing. A missed alert is a nuisance; a false one is an accusation.

Measured for 9–15 Aug (1,179 entries, 6 pages, sweep complete): 12 of 17 logged, led
by Dimple 36.1h and Darshan 33.8h; **no entries found — Akshay Nahar, Nidhi Jain,
Shweta Ramani, Krishna Hasnani.**

**An adversarial review then found the first version of this would have named two
people wrongly, and it shipped that way for about forty minutes.** Both are now fixed:

- **Karan** has no Zoho Projects identity at all — verified against all 94 portal
  users. `marketing@` is a shared mailbox. The first version showed him an unanswerable
  "you haven't logged" banner on every page load *and* put his name on your screen
  weekly, with no action available to him. He is now `canLogTime: false` and appears in
  neither list; the omission is shown as *"Not assessed: Karan (not a Zoho Projects
  user)"* so it is visible rather than silent.
- **Tanisha Murkya** has zero entries across all 6,613 swept tasks while a *different*
  Tanisha (Khandelwal) holds `tanisha@`. Either she logs nothing, or
  `tanisha.murkya@` is not her Zoho login and she is in Karan's position. **This is not
  resolvable from the repo** and needs someone to check the portal user list, so she is
  excluded from naming until it is settled. → open question below.

Three further corrections from that review, each verified before acting: the window was
computed in **UTC for an IST team** (before 05:30 IST it labelled and trimmed the wrong
day, then the 6-hour cache carried that into the working morning); a **401 retry was
unbounded** and could spin on the same page forever if the OAuth grant lacked a
timesheets scope; and the alert said *"this week"* when the window is a rolling 7 days.

The **"under 10 hours" list was removed entirely.** It was the one thing you could see
that the person could not, it was a productivity judgment rather than "did they log",
and it isn't what you asked for. What remains has a testable invariant: **every name on
your screen belongs to someone seeing the identical message on their own screen.**

Wording is now limited to what the data supports — *"no Zoho time entries found"*, not
*"did not work"* — because approved leave, public holidays, part-time hours and time
logged in another system are all invisible to it.

---

### ✅ B12. Nobody was watching for staleness — **CLEARED 15 Aug**

The founding failure was never an error. Every request succeeded while the dashboard
served 78-day-old data, so anything watching only for failures would have stayed
silent through the whole incident.

Now: the proxy stamps `last_data_ok` whenever real Zoho data is served, and
`/api/health` returns **503 / `ok:false`** once data is older than 90 minutes, with
`data_age_minutes` in the body. Verified live (`data_age_minutes: 1`).

**Deliberately not built on Pages cron.** The `scheduled` handler was added three
months ago, yet the active-project cache was found 1,895 hours (79 days) cold — if
cron had ever fired, it would have been warm. Building the alarm on cron would have
produced another silent failure.

**Follow-up, 22 Aug — the banner now does what it says.** Detecting staleness and
*fixing* it were separate jobs, and only the first had been built. The stale banner told
partners *"it refreshes when a partner opens the board"*, but `BOARD_REFRESH_TRIGGER_MS`
in `lib/freshness.ts` had no caller, so the only thing that rebuilt the index was the
twice-daily Action. `AppShell` now kicks a background sweep when a full-access viewer's
board is older than 90 minutes, keyed on the snapshot's build time so a failed attempt
does not retry against the same one on every 30s poll. Worth naming as the same class of
bug this entry is about: not a broken alarm, but a *promise on screen with nothing behind
it*.

🔴 **Your remaining step:** point any uptime monitor (UptimeRobot, Better Stack,
Cloudflare Notifications) at `/api/health` and alert on non-200. Two minutes.
Without that, this is an honest signal nobody reads — which is how we got here.

---

### ✅ B5. Preventing the next committed secret — **CLEARED 15 Aug**

`.gitleaks.toml` plus a pre-commit hook (`tools/install-hooks.cmd`) and a GitHub
Actions scan. Rules target the shapes that actually leaked here: Zoho `1000.*`
tokens (access *and* refresh), client secrets, `DASHBOARD_PASSWORD` assignments, and
literal `X-Cron-Key` headers — which is exactly how the team password got into the
worker source.

The pre-commit hook is the layer that matters: it blocks the commit before the object
exists, which is the only interception that avoids a history rewrite.
🔴 **Run `tools\install-hooks.cmd` once per machine** — a hook cannot be committed.

> CI scans full history. It used to fail on the historical commits, accurately, and
> the instruction was to fix it by purging rather than by reducing `fetch-depth`.
> **Since 16 Aug the history is clean from the first commit, so a full-history scan
> should now pass.** If it fails, that is a real finding about new work — do not
> reduce `fetch-depth` to silence it.

---

### 🔴 B4. Add `marketing@usaindiacfo.com` as a Zoho Projects portal user

> **Challenge the requirement first.** Karan is refining the *interface*. He does not
> need live client data to do that, and giving a marketing collaborator sight of every
> engagement is the same exposure this project has spent two days reducing.
> **A demo mode with synthetic data is better on all three axes** — no Zoho licence,
> no client exposure, and it doubles as a permanent safe surface for screenshots and
> sales demos, which should never show real client names anyway.
> Take the portal-user route only if he genuinely needs live data.

**Why it blocks:** Karan can sign in to the dashboard but has no Zoho identity, so
he will always show zero tasks. Not a bug — he simply does not exist in the portal.
Confirmed: he is absent from all 94 portal users.

**Fix:** Zoho Projects → Portal → Users → invite. Then his tasks appear automatically
(the roster already maps him by email).
🟠 I can drive the navigation; you approve the invite.

---

### 🟠 B13. Optional: GitHub Secret Protection (paid) — *downgraded*

Was a 🔴 gap. Now largely covered by B5's gitleaks layer, which is free and
intercepts earlier (pre-commit, before the object exists — GitHub's push protection
can only act once the commit reaches the remote).

The paid add-on still buys partner-provider detection and remote-side push
protection, which is worth pricing **if the repo gains more contributors** —
particularly relevant alongside B11's move to an Organisation.
**A decision, not a task.** No longer urgent.

---

### 🟠 B6. `CLIQ_WEBHOOK_URL` — optional

Urgent flags work today and write Zoho's native priority. They just do not post to
Cliq, because no webhook is configured. Add the secret in Cloudflare and notifications
start working with no code change. Absent, the endpoint honestly returns
`sent:false` rather than claiming success.

---

### 🟢 B7. The 99-project scan still exists

**Why it matters:** every cold load walks 99 projects. Paced correctly now (10 per
6s) and shielded by a 14-minute KV cache plus cron pre-warm, so it is no longer
*breaking* anything — but it is the largest remaining inefficiency.

**Why it is not done yet, honestly:** the replacement is a portal-level filtered
query, and the filter grammar supplied to me was verified against **v3** while the
task path runs **v1**. The two do not share a query model. Building on that contract
would repeat the exact mistake that produced `?flag=allflag`.

**Correct sequence when we do it:**
1. Derive the v1 filter grammar by probing, not from any document.
2. Enumerate statuses and build the open set from every status with
   `is_closed_type: false`. Your board has *In Progress* — filtering on `Open`
   alone silently drops live work and looks like it is working.
3. Run both paths in parallel behind a flag; ship only on count parity.
4. Keep the fallback for a week.

---

### 🟢 B8. Client click-through to CRM

The project map now carries `account.url` for 4,586 projects. Clicking a client name
could open the CRM record directly. Small, and the data is already there.

---

### 🟢 B9. Density toggle and group-by

Comfortable/Compact (compact restores the pre-v27.7 single-line row), and
**group by Client or Partner** instead of Team. Group-by-client answers "what is open
for this client right now" across all five teams — a question the board cannot answer
today. Worth doing only once the join is proven stable, which it now is.

---

### ⚪ B10. Data quality — not a code problem

~10% of projects (and 10 of the 99 scanned) have an empty `Account` field in Zoho, so
they show a service line but no client name. One scanned project is missing from the
map entirely. This is data entry in Zoho, not something code can invent. The debug
panel now reports the resolution rate and warns below 95% so it stays visible.

---

## PART 2 — CLEARED THIS SESSION

Each was verified live after the fix, not assumed.

### Outage and reliability

| # | Blockage | Evidence it is fixed |
|---|---|---|
| C1 | Zoho refresh token revoked — dashboard dead | Live health `Healthy`; 1,142 tasks syncing |
| C2 | No self-heal: refresh only fired on a 401, which needs a token to send | Watched live: `access_token_in_kv false → 200 → true` |
| C3 | Rejected token cached up to 55 min, replayed while known dead | Purged from isolate + KV on failed refresh |
| C4 | Refresh errors swallowed — outage undiagnosable | `/api/health` reports `last_refresh_error` |
| C5 | `?flag=allflag` rejected by Zoho (400/6832) in both pre-warmers | Replaced; cache keys now match the browser query |
| C6 | Scan paced ~6× over Zoho's limit; its own comment called it "still fast" | 10 per 6s; the recurring throttle stopped |
| C7 | Cron warmed a cache key the browser never read | Single shared `TASKS_QUERY` |

### Security

| # | Blockage | Evidence |
|---|---|---|
| C8 | `/api/save-tokens` open to the internet — anyone could permanently brick the dashboard | Live: **401** |
| C9 | `/api/exchange-token` open to the internet | Live: **401** |
| C10 | Write guard ran only with a cookie — members could write using the shared token | Live: **403** |
| C11 | `session_token` survived sign-out on shared laptops | Cleared in both logout paths |
| C12 | `/api/verify-password` never consulted the roster — removal revoked nothing | Live: removed user → `{"valid":false}` |
| C13 | Team password in a source comment | 0 occurrences served (history still open → B1) |
| C14 | Wildcard CORS on `/api/*` | Restricted to the site origin |

### Correctness

| # | Blockage | Evidence |
|---|---|---|
| C15 | Owner matching by fuzzy first name — one person's client work on another's card | Email-first matching; 37/37 tests |
| C16 | Six shared-first-name pairs in the portal could collide | Each asserted non-matching |
| C17 | Access model unverified | 22/22 tests: partner+controller all, leader own team, member self |
| C18 | Project/client name blank on every task | Hybrid map, 98% resolved |
| C19 | My own map fetched 1 unpaginated page (~100 of 4,672) | 7,010 projects over 36 pages |
| C20 | Archived projects invisible — 14 of 99 unresolved | v1 archived scope; 2,338 recovered |

### Process

| # | Blockage | Evidence |
|---|---|---|
| C21 | GitHub never deployed; only wrangler from one PC — repo ~3 months behind live | Git connected; push → build verified |
| C22 | Wrangler token expired 27 May, refresh rejected | Bypassed entirely by the Git connection |
| C23 | `functions/` proposed twice by outside contributors — it never executes | Documented in ARCHITECTURE.md §1 |
| C24 | Recovery runbook prescribed `tasks.READ`; app needs `tasks.ALL` | Corrected |
| C25 | No architecture doc — nobody could rebuild this | [ARCHITECTURE.md](ARCHITECTURE.md) |

---

## PART 3 — THE PATTERN WORTH KEEPING

Four separate plans in this project were built on premises that were true elsewhere
but false here:

- `functions/` routes — correct for standard Pages, dead in advanced mode.
- `p.account` top-level — correct on v3, **0/200** on v1.
- The filter contract — verified on v3, the task path runs v1.
- `status=archived` on v3 — accepted, and **silently ignored**.

None were careless; each was verified against *something*. The failure was verifying
against a different system than the one running.

**The rule this earns:** probe the endpoint the code actually calls, then build.
Treat any supplied contract — including mine — as a hypothesis until it has been run
against this stack. Silent-success failures (v3 ignoring `status`) are the dangerous
ones, because they produce a confident, complete-looking, wrong answer.

---

## Suggested order

*Rewritten 16 Aug. B1, B3 and B11 were the top three and are now cleared by the
migration; what remains is what the migration did **not** touch.*

**Before the Vercel cutover — do not go live without these**
1. **B2 — rotate the Zoho client secret.** The one remaining red item. It is live, it
   is in the old repo's history, and it has to be re-entered in Vercel anyway.
2. **Delete or privatise the old repo** (`akshaynahar07-crypto/bng-command-center`).
   Until then the password and client roster remain readable there, and B3 is cleared
   for the new repo only.
3. **Point a monitor at `/api/health`** (B12) and **run `tools\install-hooks.cmd`**
   (B5). Four minutes combined; both are already built. The health endpoint returns
   503 on stale data specifically so a monitor can catch the failure mode that ran
   undetected for 78 days.

**Soon after**
4. **Confirm the Vercel plan supports the 14-minute cron.** Hobby is daily-only and
   fails silently — the dashboard still works, but every 14-minute window's first
   visitor waits on a live Zoho call.
5. **B11 (remainder) — move the new repo into a GitHub Organisation** with at least
   two owners. A single-owner firm account is better than a personal one, but it is
   the same failure mode.
6. **B4 — demo mode** rather than giving Karan live client data.

**Then — improvement**
8. **B8/B9** — CRM click-through, density toggle, group-by-client.
9. **B7** — the scan replacement. Probe the v1 grammar first; and evaluate incremental
   delta sync (daily full scan + `last_modified_time` deltas) seriously before
   committing — it may be the better engineering answer, not merely the fallback,
   because it does not depend on filter grammar at all.
10. **B10** — turn the ~10% missing-`Account` projects into an exception worklist a
   partner can clear, rather than a percentage nobody acts on.
