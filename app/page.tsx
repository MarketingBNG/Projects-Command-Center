'use client';

// Client-only by design. Everything is behind auth, identity comes from the session,
// and the views render en-IN local times — server rendering would gain nothing and
// would hydration-mismatch on the clock.

import { useSession } from 'next-auth/react';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import AppShell from '@/components/AppShell';
import LoginScreen from '@/components/LoginScreen';
import { StoreProvider } from '@/lib/store';
import type { CurrentUser } from '@/lib/types';

function Dashboard() {
  const { data: session, status } = useSession();
  const error = useSearchParams().get('error') || undefined;

  if (status === 'loading') {
    // Matches the old #loading-screen (index.html:395-399) exactly, with one change:
    // every colour and the font are LITERALS with the token as a fallback, not the other
    // way round.
    //
    // This screen's whole job is to be visible when nothing else has loaded yet, and it
    // used to style itself entirely with var(--text) / var(--text3) — tokens defined in
    // the stylesheet it is waiting on. When that stylesheet fails to arrive, the vars
    // resolve to nothing, colour falls back to the UA default black on the hardcoded
    // #0F1117 ground, the font drops to serif, and the only screen that could tell you
    // something is wrong renders invisible. Observed for real: a dev server killed
    // mid-session left a tab showing an apparently blank page that was in fact this
    // splash, black on black.
    //
    // The literals are the same values --text / --text3 / --font carry in globals.css,
    // so nothing changes when the stylesheet DOES load; `var(--x, literal)` keeps the
    // token authoritative and the literal as the floor.
    return (
      <div style={{
        position: 'fixed', inset: 0, background: '#0F1117', display: 'flex',
        flexDirection: 'column', alignItems: 'center', justifyContent: 'center', zIndex: 9999,
        fontFamily: "var(--font, 'Inter', system-ui, sans-serif)",
      }}>
        <div style={{ fontSize: 11, color: 'var(--text3, #5C6580)', letterSpacing: '.12em', textTransform: 'uppercase', marginBottom: 8 }}>
          BNG Advisors · USAIndiaCFO
        </div>
        <div style={{ fontSize: 22, color: 'var(--text, #E8EAF0)', fontWeight: 600, marginBottom: 32 }}>Command Center</div>
        <div style={{ fontSize: 13, color: 'var(--text3, #5C6580)' }}>Initializing…</div>
      </div>
    );
  }

  if (!session?.user?.email || !session.user.role) return <LoginScreen error={error} />;

  const user: CurrentUser = {
    email: session.user.email,
    name: session.user.name || '',
    role: session.user.role,
    team: session.user.team || '',
    can_see: session.user.can_see || [],
  };

  return <StoreProvider><AppShell user={user} /></StoreProvider>;
}

export default function Page() {
  return <Suspense fallback={null}><Dashboard /></Suspense>;
}
