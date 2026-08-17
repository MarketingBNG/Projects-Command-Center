'use client';

// Same box, same classes, same copy as public/index.html:412-433. The email +
// team-password pair is replaced by a single Google button, because identity is now
// verified by Google and authorised against the roster (see lib/auth.ts) rather than
// by a password everyone shares.

import { signIn } from 'next-auth/react';
import { useState } from 'react';

const ERRORS: Record<string, string> = {
  AccessDenied: 'That account is not on the Command Center roster. If you should have access, ask Akshay or Nidhi to add you.',
  Configuration: 'Sign-in is not configured correctly on the server. Check /api/health.',
  Verification: 'That sign-in link has expired. Try again.',
};

export default function LoginScreen({ error }: { error?: string }) {
  const [busy, setBusy] = useState(false);
  const message = error ? (ERRORS[error] || 'Sign-in failed. Try again.') : '';

  return (
    <div id="login-screen" style={{ display: 'flex' }}>
      <div className="login-box">
        <div className="login-brand">
          <div className="org">BNG Advisors · USAIndiaCFO</div>
          <div className="app">Command Center</div>
          <div className="sub">Team Task Dashboard</div>
        </div>

        {message && <div className="login-error" style={{ display: 'block' }}>{message}</div>}

        <button
          className="login-btn"
          disabled={busy}
          onClick={() => { setBusy(true); signIn('google', { callbackUrl: '/' }); }}
        >
          {busy ? 'Opening Google…' : 'Sign in with Google →'}
        </button>

        <div className="login-footer">Role-based access · 15 authorised users · @usaindiacfo.com</div>
      </div>
    </div>
  );
}
