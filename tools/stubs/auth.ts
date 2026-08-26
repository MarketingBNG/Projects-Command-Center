// Test double for lib/auth.ts, substituted by tools/alias-loader.mjs when
// BNG_TEST_STUBS=1.
//
// WHY A STUB AND NOT THE REAL MODULE. app/api/**/route.ts cannot otherwise be imported by
// plain Node at all. lib/auth.ts does `import GoogleProvider from
// 'next-auth/providers/google'` at module scope, and under Node's CJS interop that default
// is a namespace object rather than the function next-auth's own types promise — so
// constructing authOptions throws "GoogleProvider is not a function" before a single line
// of any route runs. That, and nothing deeper, is what kept every authorisation gate in
// this app verified by reading rather than by execution.
//
// WHAT IS AND IS NOT REPLACED, because a stubbed auth module in a test that exists to
// check authorisation deserves suspicion:
//
//   * getSession() is replaced. It is the SEAM — the thing a test has to control to ask
//     "what does this route do for a member / a manager / a partner / nobody". Replacing
//     it is the entire point, exactly as a mocking library would.
//
//   * NOTHING ELSE IS. The real roster (lib/roles.ts), the real scope rules
//     (lib/task-scope.ts, lib/scorecard-scope.ts), canWrite, isFullAccess and every
//     comparison the routes actually make are the genuine modules under test. So a test
//     here can prove "a manager is refused this write", and the refusal is computed by the
//     same code production runs.
//
// The identity a test hands in still has to be a real roster entry: the routes look the
// address up in lib/roles.ts, and a made-up one would be refused for the wrong reason.

import type { CurrentUser } from '../../lib/types.ts';

let current: { user: CurrentUser } | null = null;

/** Set the session the next getSession() call will return. null = signed out. */
export function __setSession(user: CurrentUser | null) {
  current = user ? { user } : null;
}

/**
 * The stub. Mirrors the real contract in one respect that matters: the real getSession()
 * refuses a session with NO ROLE, because that is what makes "deleting a roster line is
 * the revocation" true. A test that sets a role-less user must see the same null the app
 * would see, or it would be testing a more permissive system than the one that ships.
 */
export async function getSession() {
  if (!current?.user?.role) return null;
  return current;
}

/** Present so a route importing it still resolves; never exercised by these tests. */
export const authOptions = {} as unknown;
