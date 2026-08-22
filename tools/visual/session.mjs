// Mints a real next-auth session cookie for the LOCAL dev server, so the screenshot
// harness can reach the UI.
//
// WHY THIS EXISTS: every screen except the login page is behind Google SSO, so a
// screenshot run cannot reach the UI without a session. Driving the real Google
// consent flow from Playwright would need somebody's actual password, which is not
// something to automate or store.
//
// WHAT IT IS NOT: this is not an auth bypass and it deliberately does not add one.
// No application code is involved and no route is weakened. It calls next-auth's own
// encode() with the project's own NEXTAUTH_SECRET, producing exactly the JWE the
// server would have issued after a successful sign-in — the server then validates it
// by the completely normal path. The output is worthless to anyone without the
// secret, and this file lives under tools/ so it is never bundled or deployed.
//
// GUARDRAIL: refuses to run against anything but localhost. A cookie minted for a
// deployed origin would be a genuine credential for the real dashboard.
//
// The identity must be on the roster in lib/roles.ts, or the jwt callback in
// lib/auth.ts sets role: null and the app renders access-denied instead of the
// dashboard — which would look like a styling bug in a screenshot.

import { encode } from 'next-auth/jwt';
import { readFileSync } from 'node:fs';

/** Read NEXTAUTH_SECRET from .env.local without adding a dotenv dependency. */
function secret() {
  const raw = readFileSync(new URL('../../.env.local', import.meta.url), 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const m = /^NEXTAUTH_SECRET\s*=\s*(.*)$/.exec(line.trim());
    if (m) return m[1].replace(/^["']|["']$/g, '');
  }
  throw new Error('NEXTAUTH_SECRET not found in .env.local');
}

/**
 * @param {{email:string,name:string,role:string,team?:string,can_see?:string[]}} who
 * @param {string} [origin] Target origin; must be localhost.
 */
export async function sessionCookie(who, origin = 'http://localhost:3000') {
  const url = new URL(origin);
  if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
    throw new Error(`refusing to mint a session for a non-local origin: ${url.hostname}`);
  }

  const value = await encode({
    secret: secret(),
    maxAge: 8 * 60 * 60,   // matches authOptions.session.maxAge
    token: {
      name: who.name,
      email: who.email,
      role: who.role,
      team: who.team || '',
      can_see: who.can_see || [],
    },
  });

  return {
    // The bare name is the correct one over http; next-auth only uses the
    // __Secure- prefix when NEXTAUTH_URL is https.
    name: 'next-auth.session-token',
    value,
    domain: url.hostname,
    path: '/',
    httpOnly: true,
    sameSite: /** @type {'Lax'} */ ('Lax'),
  };
}
