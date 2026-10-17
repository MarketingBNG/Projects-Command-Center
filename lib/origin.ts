// The same-origin guard for state changes.
//
// IT LIVES IN ITS OWN MODULE BECAUSE OF THE EDGE RUNTIME, and that is not a stylistic
// choice. middleware.ts is the only sensible place to apply this — nine mutating routes
// means the tenth gets written without it — and Next compiles middleware for the EDGE
// runtime, which has no node: builtins. It was first written into lib/http.ts alongside
// the ETag helpers, and that module imports node:crypto for createHash/timingSafeEqual,
// so the whole build failed:
//
//   Module build failed: UnhandledSchemeError: Reading from "node:crypto" is not handled
//   by plugins (Unhandled scheme).
//   Import trace for requested module: node:crypto -> ./lib/http.ts
//
// Only the production build catches this; `next dev`, lint, typecheck and the test suite
// were all perfectly happy. So this module must stay free of node: imports — anything
// added here has to run on the edge.

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

/** The deployment's public origin, or null when NEXTAUTH_URL is unset or invalid. */
function publicOrigin(): string | null {
  try {
    return process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).origin : null;
  } catch {
    return null;
  }
}

/**
 * Reject a cross-site state change. Null when the request may proceed.
 *
 * WHAT THIS REPLACES. No state-changing route validated an origin; each authenticated
 * from the NextAuth session cookie alone. In practice that cookie is SameSite=Lax, which
 * does block the cross-site POST a classic CSRF needs — so this was a latent risk rather
 * than a live hole. It is worth closing anyway because the protection was LOAD-BEARING
 * AND UNSTATED: nothing in the code recorded the dependency, so a future change to
 * cookie options could have removed it with no test failing and nothing to read.
 *
 * WHY Origin AND NOT Referer. Origin is sent on every cross-origin request with a body
 * and carries no path, so it leaks nothing and cannot be stripped by a referrer policy.
 * Referer is absent often enough (privacy settings, some proxies) that requiring it
 * would break legitimate callers.
 *
 * AN ABSENT Origin IS ALLOWED, and that is not a hole. Browsers always send it on
 * cross-origin writes, which is the threat here; the requests that omit it are non-browser
 * callers — curl, the GitHub Actions runner, the sweep's own self-continuation hop — none
 * of which can be driven by a hostile page. Requiring it would break the recovery paths
 * and buy nothing, because a browser cannot be made to omit it.
 *
 * GET is never checked: this guards state changes, and a GET that changes state is a
 * different bug.
 */
export function crossSiteRefusal(request: NextRequest): NextResponse | null {
  if (request.method === 'GET' || request.method === 'HEAD') return null;

  const origin = request.headers.get('origin');
  if (!origin) return null;   // non-browser caller — see the note above

  // Behind a TLS-terminating proxy (Cloudflare -> Traefik) request.url arrives as http://
  // while the browser's Origin is https://, so the public origin from NEXTAUTH_URL is
  // accepted as well.
  let sameSite = false;
  try {
    const seen = new URL(origin).origin;
    sameSite = seen === new URL(request.url).origin || seen === publicOrigin();
  } catch {
    sameSite = false;         // an unparseable Origin is not a same-origin one
  }
  if (sameSite) return null;

  console.log(`[Auth] CROSS-SITE ${request.method} REFUSED origin=${origin}`);
  return NextResponse.json({
    error: 'CROSS_SITE',
    message: 'This request did not come from the dashboard.',
  }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
}
