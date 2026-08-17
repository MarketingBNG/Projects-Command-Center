# Runbook — "The dashboard shows no tasks"

**Last updated:** 2026-08-16 (rewritten for Vercel; the 🔑 in-app flow is gone)

The one page to read when the dashboard loads but shows zero tasks, or the Zoho
connection is broken.

> **What changed in the migration.** There is no longer a 🔑 button, and no browser
> OAuth flow. The refresh token lives **server-side only** — it is an environment
> variable in Vercel, never in anyone's browser. Recovery is therefore a console task
> for whoever holds Vercel access, not something a partner does from the UI. That is a
> deliberate trade: one fewer person can fix it, and a compromised laptop no longer
> carries a Zoho credential.

---

## Step 1 — Ask the dashboard what's wrong

Open in any browser (no sign-in needed):

```
https://<domain>/api/health
```

It replies in plain English under `verdict`:

| verdict | Means | Do |
|---|---|---|
| `Healthy — dashboard is connected to Zoho.` | The connection is fine. | If tasks still look wrong, go to **Step 3** — it is a data problem, not a token one. |
| `No live token, but a refresh token exists — it should self-heal…` | The hourly token lapsed; the system can renew itself. | Wait a minute, reload. No action. |
| `ACTION NEEDED: no Zoho token and no refresh token…` | **The Zoho connection is fully broken.** | **Step 2.** |
| `STALE: … has not successfully fetched Zoho data for N minutes` | Serving, but with old numbers. | **Step 3.** This is the dangerous one — it looks fine on screen. |
| `Vercel setup incomplete…` | An env var is missing. | Read the `checks` list for whichever line is `false`. |

`checks.last_refresh_error` tells you *why* renewal failed:

- `invalid_code` → the refresh token was **revoked** at Zoho. **Step 2 required.**
- `invalid_client` → `ZOHO_CLIENT_ID`/`ZOHO_CLIENT_SECRET` don't match the Zoho app.
- `no_refresh_token` → nothing stored; never connected.
- `network_error` → temporary. Retry before doing anything.

---

## Step 2 — Mint a new refresh token (about 5 minutes)

Needs **Vercel access**. It replaces the Zoho connection for the whole team.

### 2·0. FIRST — save the token you already have

**Copy the current `ZOHO_REFRESH_TOKEN` out of Vercel and put it somewhere you can
reach in 30 seconds** (password manager — not a file, not chat).

Why: a new grant issues a **new** refresh token and may invalidate the old one
immediately. If the new grant is wrong — a mistyped scope, a code from the wrong Zoho
app, a dropped character — you are holding no working credential and the dashboard is
down while you work it out. With the old value in hand it is a 30-second restore.

This matters most when **adding a scope**, because the scope string is the one input
that cannot be verified until after the grant is made.

### 2a. Generate a code at Zoho

1. **https://api-console.zoho.in**
2. Open the **Self Client** entry → **Generate Code**.

   > ⚠️ **Use the correct app.** The code must come from the same Zoho app whose
   > Client ID is in Vercel (`ZOHO_CLIENT_ID`). Open that variable and check. There is
   > more than one Zoho app in this account, and a code from the wrong one fails with
   > `invalid_code` — indistinguishable from an expired code, and it wastes a lot of
   > time.

3. Paste these four scopes, comma-separated, no spaces:

   ```
   ZohoProjects.portals.READ,ZohoProjects.projects.READ,ZohoProjects.tasks.ALL,ZohoProjects.users.READ
   ```

   > ⚠️ **`tasks.ALL`, not `tasks.READ`.** An earlier version of this runbook said
   > `.READ`. That is wrong and the failure is silent: tasks load, health goes green,
   > the incident looks closed — but every write (progress slider, status dropdown,
   > comments, urgent flag) is then rejected by Zoho. The server-side role guard still
   > says the user is allowed, so the UI reports a bare "Zoho 400" with nothing
   > pointing back to the scope chosen during recovery.

4. Duration: **10 minutes**. Create, then copy the code.

   > 💡 Best done signed in to Zoho as **zoho.one@usaindiacfo.com** (portal admin). An
   > admin token fetches everything in far fewer API calls, which is what keeps the
   > sweep under Zoho's rate limit.

### 2b. Exchange the code for a refresh token

The code is single-use and expires in 10 minutes. Run this immediately:

```bash
curl -X POST 'https://accounts.zoho.in/oauth/v2/token' \
  -d 'grant_type=authorization_code' \
  -d 'client_id=<ZOHO_CLIENT_ID>' \
  -d 'client_secret=<ZOHO_CLIENT_SECRET>' \
  -d 'code=<THE_CODE>'
```

The response contains `refresh_token`. **If it does not, stop and generate a fresh
code** — Zoho sometimes returns only an access token, and storing that leaves you
broken again in an hour.

### 2c. Store it

1. **Vercel → Settings → Environment Variables** → set `ZOHO_REFRESH_TOKEN`.
2. **Redeploy** — env changes need one.
3. **Clear the dead cached token** in Upstash, or it is replayed for up to 55 minutes:
   ```
   DEL access_token
   ```

### 2d. Confirm it stuck

Re-open `/api/health`:

- `access_token_stored: true`
- `refresh_token_stored: true` ← **the important one**
- `last_refresh_error: null`

---

## Step 3 — Tasks still empty, or data is stale

The token being healthy does not mean the task set is. The browser reads a
**pre-built sweep**, and a sweep that never completed shows as zero tasks.

```bash
curl https://<domain>/api/roster-tasks          # as a signed-in user
```

- `ready: false` → **no sweep has completed.** Run it:
  ```bash
  curl -H "Authorization: Bearer $CRON_SECRET" \
    "https://<domain>/api/roster-tasks?sweep=1"
  ```
  Repeat until `complete: true` — about 5–7 calls, **~2 minutes apart** to stay inside
  Zoho's rate window. A response with `stalled: true` means the cursor did not
  advance; read `fetchError`, wait, retry. It will not falsely claim progress.
- `counts.tasks: 0` with `ready: true` → the sweep worked and matched nothing. That is
  a roster or owner-attribution question, not a platform one.

---

## Why the original outage happened (Aug 2026)

The stored refresh token had been revoked at Zoho's end, so hourly auto-renewal
silently failed. Three things made it worse, all fixed and all carried into the
Next.js version:

1. The renewal function discarded Zoho's error message, so failures were invisible —
   "revoked token" and "network blip" looked identical. Now recorded and surfaced as
   `last_refresh_error`.
2. A rejected token stayed cached for up to 55 minutes, so the system kept retrying a
   token it already knew was dead. Now the token is deleted **before** the refresh.
3. `/api/health` didn't report refresh-token status — the one fact that would have
   identified the cause immediately.

---

## Notes for whoever maintains this

- **Deploying:** push to `main`; Vercel builds and promotes. Rollback is
  Deployments → **Promote to Production** on an earlier one, which is instant.
- **Never** put a secret in a tracked file — it is in git history permanently. Read
  everything from Vercel environment variables.
- **There is no `/api/save-tokens` or `/api/exchange-token`.** Both were removed with
  the browser OAuth flow. The old warning on them still generalises: the refresh token
  is stored with no expiry, so any endpoint that could write it must never be
  anonymous. Do not reintroduce one.
