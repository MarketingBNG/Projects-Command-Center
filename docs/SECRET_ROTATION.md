# BNG Command Center — Secret Rotation Procedure
## Last updated: 2026-08-16 (rewritten for Vercel + Google SSO)

> **The biggest change: offboarding is no longer a rotation.**
> Under the shared team password, someone leaving meant rotating one secret for all
> ~25 people and telling everyone the new value. Now you delete their line from
> [`lib/roles.ts`](../lib/roles.ts) and push. Nobody else is disturbed, it is exact,
> and git records who removed whom and when.

---

## When to rotate

- **Immediately:** a token or credential is suspected leaked, or appears in a chat,
  screenshot or transcript.
- **Immediately:** a Zoho, Google or Vercel security alert.
- **Routine:** every 90 days.
- **Routine:** after any third-party audit.

**Not on offboarding** — that is a roster removal (see below), not a rotation.

---

## Secrets in use

| Secret | Where stored | Rotation method |
|---|---|---|
| Zoho OAuth Client Secret | Vercel env `ZOHO_CLIENT_SECRET` | Regenerate in api-console.zoho.in, update Vercel |
| Zoho Refresh Token | Vercel env `ZOHO_REFRESH_TOKEN` + Upstash `refresh_token` | Mint a new one via Self Client |
| Zoho Access Token | Upstash `access_token` (55 min TTL) | Derived — delete the key, it re-mints |
| Google OAuth Client Secret | Vercel env `GOOGLE_CLIENT_SECRET` | Google Cloud Console → Credentials |
| `NEXTAUTH_SECRET` | Vercel env | `openssl rand -base64 32` — rotating signs everyone out |
| `CRON_SECRET` | Vercel env | Any long random string |
| Upstash REST token | Vercel env `UPSTASH_REDIS_REST_TOKEN` | Upstash console → rotate |
| `CLIQ_WEBHOOK_URL` | Vercel env | Regenerate the webhook in Zoho Cliq |

**No secret is stored in the browser any more.** The old design kept Zoho access and
refresh tokens in each user's `localStorage`; they now live server-side only, so a
compromised laptop no longer carries a Zoho credential.

The Zoho **client ID** is not a secret — it is useless without the client secret.

---

## Offboarding someone (replaces "rotate the team password")

1. Delete their entry from `ROLES_CONFIG` in [`lib/roles.ts`](../lib/roles.ts).
2. Commit and push. Vercel deploys in ~1 minute.
3. Their next request is rejected — the NextAuth `signIn` callback refuses any account
   not on the roster, and the JWT callback re-reads it on every refresh, so an active
   session dies without waiting to expire.
4. Verify: `node tools/test_visibility.mjs` still passes (it asserts the whole access
   model), and confirm they cannot sign in.
5. Suspend their Google Workspace account separately if they have left the firm —
   step 1 blocks this app only.

---

## Rotation steps — Zoho OAuth Client Secret

**Do this deliberately, not mid-outage.** Regenerating invalidates the current refresh
token, so the dashboard cannot reach Zoho until the new one is in place.

1. **api-console.zoho.in → Self Client → Client Secret → Regenerate.** Copy it.
2. **Vercel → Settings → Environment Variables** → update `ZOHO_CLIENT_SECRET`.
3. Mint a new refresh token — see
   [RUNBOOK_TOKEN_RECOVERY.md](RUNBOOK_TOKEN_RECOVERY.md) — and update
   `ZOHO_REFRESH_TOKEN`.
4. **Redeploy** (env changes need one).
5. **Clear the dead stored tokens**, or the app replays them for up to 55 minutes:
   ```
   DEL access_token refresh_token
   ```
6. **Verify:** `curl -i https://<domain>/api/health` → **200**, with
   `last_refresh_error: null`. A 503 with `invalid_client` means step 2 is wrong;
   `invalid_code` means step 3 is.
7. Record the date in the log below.

No user action is needed — nobody holds a Zoho token to refresh.

---

## Rotation steps — Google OAuth Client Secret

1. **Google Cloud Console → APIs & Services → Credentials →** the OAuth client →
   **Add secret**, then remove the old one *after* step 2.
2. Update `GOOGLE_CLIENT_SECRET` in Vercel, redeploy.
3. Test a sign-in before deleting the old secret. Google allows two live at once,
   which makes this the one rotation with no downtime window.

---

## Rotation steps — `NEXTAUTH_SECRET`

Rotating this invalidates every session immediately: everyone is signed out and signs
in again with Google. There is no data loss and no password to redistribute, so it is
cheap — do it if session hijacking is suspected.

---

## After any rotation

- [ ] `curl -i https://<domain>/api/health` returns **200**
- [ ] `last_refresh_error` is `null`
- [ ] Sign in end-to-end as one team member
- [ ] Tasks load (not the cached copy — Settings → ↻ Refresh first)
- [ ] Update the log below
- [ ] If done by someone other than Akshay: notify him within 30 minutes

---

## Rotation Log

| Date | Secret rotated | Rotated by | Reason |
|---|---|---|---|
| 2026-05-27 | (Initial document — no rotation yet) | Akshay | SOP creation |
| | **`ZOHO_CLIENT_SECRET` — OUTSTANDING (B2)** | | Exposed in a session transcript; also in the old repo's history |
