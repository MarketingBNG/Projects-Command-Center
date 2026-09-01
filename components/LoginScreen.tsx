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
    // The radial background is the one thing here that is not a plain utility: it was
    // `radial-gradient(ellipse at 50% 30%, #1a2040 0%, var(--gl-canvas) 70%)` on #login-screen.
    // Kept verbatim as an arbitrary value rather than approximated with a from-/to-
    // gradient, which would not reproduce the ellipse or the 70% stop.
    <div
      id="login-screen"
      className="flex min-h-screen items-center justify-center
        bg-[radial-gradient(ellipse_at_50%_30%,#1a2040_0%,var(--gl-canvas)_70%)]"
    >
      <div className="w-[440px] max-w-[95vw] rounded-2xl border border-[var(--gl-line)]
        bg-[var(--gl-card)] gl-blur p-10 shadow-[var(--gl-shadow)]">
        <div className="mb-8 text-center">
          <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--gl-sub)]">
            BNG Advisors · USAIndiaCFO
          </div>
          <div className="mt-1 text-[26px] font-bold text-[var(--gl-ink)]">Command Center</div>
          <div className="mt-[3px] text-[13px] text-[var(--gl-sub)]">Team Task Dashboard</div>
        </div>

        {/* .login-error was display:none in the stylesheet and switched on with an
            inline style. Here it simply is not rendered unless there is a message,
            which is the same outcome without the override. */}
        {message && (
          <div className="mb-[14px] rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--gl-red)_30%,transparent)]
            bg-[color-mix(in_oklab,var(--gl-red)_10%,transparent)] px-[14px] py-2.5 text-[13px] leading-[1.5] text-[var(--gl-red)]">
            {message}
          </div>
        )}

        <button
          disabled={busy}
          onClick={() => { setBusy(true); signIn('google', { callbackUrl: '/' }); }}
          // border-0: no preflight, so a raw <button> otherwise keeps the UA's 2px
          // outset border. The .login-btn rule this replaces said `border: none`.
          className="w-full cursor-pointer rounded-[var(--radius)] border-0 bg-[var(--gl-pill-bg)] p-3
            text-[14px] font-semibold text-white transition-colors duration-150
            hover:bg-[var(--gl-acc-press)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? 'Opening Google…' : 'Sign in with Google →'}
        </button>

        <div className="mt-4 border-t border-[var(--gl-line)] pt-4 text-center
          text-[11px] text-[var(--gl-sub)]">
          Role-based access · 15 authorised users · @usaindiacfo.com
        </div>
      </div>
    </div>
  );
}
