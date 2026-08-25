// Authentication and authorisation.
//
// Replaces three things at once:
//   * Cloudflare Access (Google SSO in front of the whole site)
//   * the shared DASHBOARD_PASSWORD + /api/auth/login KV session (_worker.js:553-555)
//   * the legacy HMAC X-Session-Token gate (_worker.js:614)
//
// It also collapses a real source of drift. The worker carried its own ROSTER
// (_worker.js:283) that "MUST stay in step with ROLES_CONFIG in index.html" — two
// hand-maintained copies of the same list, where an address in one and not the other
// silently locked someone out or let them in. There is now one list: lib/roles.ts.
//
// This closes BLOCKAGE_REGISTER B1. Under the shared password, removing someone from
// the roster did not revoke their access — only rotating the password did, for
// everyone at once. Now the signIn callback rejects any Google account not on the
// roster, so deleting a line is the revocation.

import type { NextAuthOptions } from 'next-auth';
import GoogleProvider from 'next-auth/providers/google';
import { findUserByEmail } from './roles.ts';
import type { CurrentUser, Role } from './types.ts';

/** Only company accounts may even reach the roster check. */
const ALLOWED_DOMAINS = ['usaindiacfo.com', 'bngadvisors.com'];

export const authOptions: NextAuthOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID || '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
      // hd is a hint to Google's account chooser, not a security control — the
      // signIn callback below is the boundary.
      authorization: { params: { hd: 'usaindiacfo.com', prompt: 'select_account' } },
    }),
  ],
  session: {
    strategy: 'jwt',
    maxAge: 8 * 60 * 60,  // 8 hours, matching the old KV session TTL
  },
  callbacks: {
    async signIn({ user }) {
      const email = (user.email || '').toLowerCase();
      const domain = email.split('@')[1] || '';
      if (!ALLOWED_DOMAINS.includes(domain)) {
        console.log('[Auth] DENIED — domain not allowed:', domain);
        return false;
      }
      // findUserByEmail handles the bngadvisors↔usaindiacfo domain alias and explicit
      // emailAliases entries. It does NOT do local-part prefix matching any more — that
      // rule signed four real non-roster accounts in as roster members, one of them as
      // a CONTROLLER. See the block comment under findUserByEmail in lib/roles.ts before
      // reintroducing anything that guesses.
      const entry = findUserByEmail(email);
      if (!entry) {
        console.log('[Auth] DENIED — not on the roster:', email);
        return false;
      }
      return true;
    },
    async jwt({ token }) {
      // Re-read the roster on every token refresh rather than freezing role/team at
      // sign-in: a role change or a removal then takes effect within the session,
      // not only after the next login.
      const entry = findUserByEmail((token.email || '') as string);
      if (entry) {
        token.role = entry.role;
        token.name = entry.name;
        token.team = entry.team || '';
        token.can_see = entry.can_see || [];
      } else {
        // Off the roster now, whatever they were at sign-in. Clear the identity as well
        // as the role: getSession() refuses a role-less session, and leaving a stale
        // name/team on the token would put a removed person's team on any log line that
        // reads it.
        token.role = null;
        token.team = '';
        token.can_see = [];
      }
      return token;
    },
    async session({ session, token }) {
      session.user = {
        ...session.user,
        email: (token.email || '') as string,
        name: (token.name || '') as string,
        role: (token.role ?? null) as Role | null,
        team: (token.team || '') as string,
        can_see: (token.can_see || []) as string[],
      } as typeof session.user & CurrentUser;
      return session;
    },
  },
  pages: {
    signIn: '/',      // the app's own login screen hosts the Google button
    error: '/',
  },
};

// There is no sign-in bypass, in any environment. Google SSO plus the roster check is
// the only way in, so nothing here can hand out an identity that did not come from a
// real session. README says the same: "no shared password and no local bypass".

/**
 * The session, or null. The single source of identity for every API route.
 *
 * A session with NO ROLE is treated as no session at all. The jwt callback above
 * re-reads the roster on every refresh and sets role to null when the address is gone,
 * which is what makes "deleting a line is the revocation" true — but only if something
 * acts on it. Nothing did: almost every route gates on `session?.user?.email` alone, so
 * a removed person's existing JWT kept reading the board, the swept task index and the
 * project→client map for the remaining life of the token (up to 8h). The write guards
 * were safe by accident, because canWrite(null) is false; the READ paths were not.
 *
 * Returning null here fixes every caller at once rather than asking ~10 routes to each
 * remember a second check. Every roster entry carries a role, so no legitimate user is
 * refused by this.
 */
export async function getSession() {
  const { getServerSession } = await import('next-auth');
  const session = (await getServerSession(authOptions)) as { user: CurrentUser } | null;
  if (!session?.user?.role) {
    if (session?.user?.email) {
      console.log('[Auth] session REFUSED — no longer on the roster:', session.user.email);
    }
    return null;
  }
  return session;
}

// WRITE_ROLES and canWrite() moved to lib/roles.ts. They were here, and this module is
// not importable from a client component — it pulls in next-auth — so the client had to
// re-derive the same rule and got it wrong in the permissive direction. One definition
// now, in the pure module both sides can read. See the note there.
