# BNG Command Center — Break-Glass Incident Plan
## Last updated: 2026-08-16 (rewritten for Vercel + Google SSO)

Access control is now **Google SSO checked against the roster in `lib/roles.ts`**.
There is no shared password and no Cloudflare Access policy. That changes the first
move in almost every incident below: revoking one person is a code change and a
deploy, not a dashboard toggle — but it is exact, and it is auditable in git.

---

## INCIDENT TYPE 1 — Zoho Token Leaked

**Signs:** Token shared in the wrong channel, screenshot exposed, unauthorised access
suspected.

**Response (execute in order — do not skip steps):**

1. **Revoke immediately**
   - **accounts.zoho.in → My Profile → Active Sessions → Revoke all**
   - **api-console.zoho.in → Self Client → Active Tokens → Revoke all**
   - This takes the dashboard down. That is correct — a leaked token reads every
     client's task data.

2. **Clear the stored copies**, or the app will keep replaying the revoked token
   until its 55-minute TTL expires:
   ```bash
   # Upstash console → CLI, or redis-cli against the REST URL
   DEL access_token refresh_token
   ```

3. **Audit what was accessed**
   - **Zoho Projects audit log:** Settings → Admin → Audit Log — task changes,
     project access, exports in the last 24h.
   - **This dashboard's own write log:** `GET /api/audit?days=7` as a partner. It
     records who wrote what, when, from which IP. Check `unloggedWrites` — if
     non-zero, some writes were not captured and the log is incomplete.

4. **Rotate secrets** — follow [SECRET_ROTATION.md](SECRET_ROTATION.md).

5. **Restore** — set the new `ZOHO_REFRESH_TOKEN` in Vercel and redeploy. Confirm
   with `curl -i https://<domain>/api/health` → expect **200**.

6. **Notify** — WhatsApp Akshay immediately. If client data was potentially accessed,
   within 1 hour.

---

## INCIDENT TYPE 2 — Dashboard Unreachable (502/503/404)

**Signs:** Team reports the site is down, or a Vercel error page.

**Response:**

1. Check **https://www.vercel-status.com** — if it is a platform outage, wait.
2. **`curl -i https://<domain>/api/health`.** Read the `verdict` field; it is written
   in plain English. A **503 with `data_is_stale: true` is not "down"** — the site is
   serving, but with old numbers. Treat it as Type 3.
3. **Vercel → Deployments** — if a bad deploy caused it, find the last good one →
   **Promote to Production**. This is instant and does not rebuild.
4. Check **Vercel → Logs** (filter by Function) for the failing route.
5. Notify the team with an estimated resolution time.

---

## INCIDENT TYPE 3 — Dashboard Loads but Shows 0 Tasks

**Signs:** Sign-in works, the shell renders, the task list is empty.

**This is the most important incident in this document.** The founding failure was 78
days of stale data rendering perfectly while every request returned 200. "Zero tasks"
and "the sweep never completed" look identical on screen and mean very different things.

**Response:**

1. **`curl -i https://<domain>/api/health`** first, before touching anything. It
   distinguishes the cases: `data_is_stale`, `access_token_stored`,
   `last_refresh_error`, `can_auto_recover`.
2. **`curl https://<domain>/api/roster-tasks`** as a signed-in user.
   - `ready: false` → **no sweep has ever completed.** Run the sweep (below). This is
     the expected state on a fresh deploy.
   - `counts.tasks: 0` with `ready: true` → the sweep ran and genuinely matched
     nothing. That points at the roster or at owner attribution, not at the platform.
3. **Run/resume the sweep** — resumable, ~5–7 calls, wait ~2 min between them:
   ```bash
   curl -H "Authorization: Bearer $CRON_SECRET" \
     "https://<domain>/api/roster-tasks?sweep=1"
   ```
   Repeat until `complete: true`. If a response has **`stalled: true`**, the cursor did
   not advance — read `fetchError` (usually a Zoho rate limit), wait, call again. It
   will not falsely claim progress.
   If the stored shape looks wrong, add `&restart=1` to discard a part-built sweep;
   resuming across a shape change produces a half-right set, which is worse than one
   that is plainly incomplete.
4. **One user only** → have them sign out and back in, then Settings → ↻ Refresh
   (clears their local `task_cache`).
5. **All users** → check **https://status.zoho.com**, then Vercel function logs for
   repeated 401/403 (token) or 400 with `THROTTLES` (rate limit).
6. If the portal name changed in Zoho, update `ZOHO_PORTAL_NAME` in Vercel and
   `ZOHO_PORTAL_ID` in `lib/cache.ts`, then redeploy.

---

## INCIDENT TYPE 4 — Unauthorised Access Suspected

**Signs:** Task changes nobody recognises, an unfamiliar sign-in, reports from the team.

**Response:**

1. **Immediately: remove the account from the roster** in
   [`lib/roles.ts`](../lib/roles.ts), commit, push. Vercel deploys in ~1 minute and the
   next request from that account is rejected — the JWT callback re-reads the roster on
   every refresh, so it does not wait for their session to expire.
2. **Suspend the Google account** in Google Workspace admin if the account itself is
   compromised rather than the person being untrusted. Step 1 blocks this app; only
   this blocks everything else.
3. Review **`GET /api/audit?days=7`** — writes by actor, with IP and timestamp. Note
   `reassignAttempts`, which is the signature a destructive reassign leaves.
4. Review the **Zoho Projects audit log** for creates/edits/deletes under that account.
5. Restore access by re-adding the roster line, only after direct voice/video
   confirmation with the team member.
6. Document below: date, what was accessed, resolution.

> There is no "revoke session" button and no password to change. Access is entirely
> Google identity plus the roster file, which is why step 1 is a commit.

---

## INCIDENT TYPE 5 — Zoho Token Refresh Failing

**Signs:** `/api/health` returns 503 with `access_token_stored: false`, or
`last_refresh_error` is set. Users see stale or empty data.

**`last_refresh_error` names the cause — read it before doing anything:**

| Value | Meaning | Fix |
|---|---|---|
| `invalid_code` | The refresh token is **revoked**. It will never work again. | Mint a new one — [RUNBOOK_TOKEN_RECOVERY.md](RUNBOOK_TOKEN_RECOVERY.md) |
| `invalid_client` | Client ID/secret wrong or rotated without updating Vercel | Fix `ZOHO_CLIENT_ID` / `ZOHO_CLIENT_SECRET`, redeploy |
| `no_refresh_token` | `ZOHO_REFRESH_TOKEN` is unset and none is stored | Set it in Vercel |
| `no_client_credentials` | Client env vars empty | Set them in Vercel |
| `network_error` | Transient — Zoho unreachable | Check status.zoho.com; usually self-heals |

This field exists because a revoked token and a network blip used to be
indistinguishable, which is what made the original outage undiagnosable.

**After fixing:** delete the dead token so nothing replays it —
`DEL access_token` in Upstash — then re-check `/api/health`.

---

## Emergency Contacts

| Role | Name | Contact |
|---|---|---|
| Primary | Akshay Nahar | akshay@usaindiacfo.com |
| Vercel Support | — | vercel.com/help |
| Zoho Support | — | help.zoho.com |
| Google Workspace | — | admin.google.com → Support |

---

## Incident Log

| Date | Type | Description | Resolved by | Time to resolve |
|---|---|---|---|---|
| 2026-05-27 | — | (Initial document — no incidents yet) | — | — |
