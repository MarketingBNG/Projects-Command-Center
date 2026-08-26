// Cross-site write refusal, for every API route at once.
//
// WHY MIDDLEWARE RATHER THAN A CHECK PER ROUTE. There are nine mutating endpoints, and
// adding the guard to each one means the tenth is written without it. Nothing about a
// same-origin check needs the session, the database or the roster, so it belongs at the
// edge of the app where it cannot be forgotten — and where it costs one comparison.
//
// This is the belt to SameSite=Lax's braces. That cookie attribute already blocks the
// cross-site POST a classic CSRF needs, and it is what has been protecting these routes;
// the problem was that the protection was load-bearing and written down nowhere, so a
// future change to the session cookie options would have removed it silently. Now the
// guarantee is stated and enforced in the app's own code.
//
// See crossSiteRefusal in lib/origin.ts for why an ABSENT Origin is allowed (non-browser
// callers: curl, the GitHub Actions runner, the sweep's self-continuation hop) and why
// Origin is the right header to read rather than Referer.
//
// NextAuth's own routes are matched too, and that is intentional: the sign-in POST is
// exactly the kind of endpoint a cross-site form post would target, and next-auth issues
// it same-origin from our own login screen.
//
// The guard is imported from lib/origin.ts and NOT from lib/http.ts, which holds the rest
// of the HTTP helpers. Middleware compiles for the EDGE runtime, and lib/http.ts imports
// node:crypto — pulling it in here fails the production build outright while dev, lint,
// typecheck and the tests all pass. See the header of lib/origin.ts.

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { crossSiteRefusal } from '@/lib/origin';

export function middleware(request: NextRequest) {
  return crossSiteRefusal(request) ?? NextResponse.next();
}

export const config = {
  // API routes only. The page itself is a GET and has nothing to refuse, and matching it
  // would put this on the critical path of every navigation for no benefit.
  matcher: '/api/:path*',
};
