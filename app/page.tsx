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

// TEMPORARY — sign-in bypass. Set NEXT_PUBLIC_AUTH_BYPASS=1 in .env.local to skip the
// Google login screen and render the dashboard as the partner account. Declared here
// rather than imported from lib/auth so the GoogleProvider config stays server-only.
// Mirrors AUTH_BYPASS / BYPASS_USER in lib/auth.ts — keep the two in step, and unset
// the variable before deploying.
const AUTH_BYPASS = process.env.NEXT_PUBLIC_AUTH_BYPASS === '1';
const BYPASS_USER: CurrentUser = {
  email: 'akshay@usaindiacfo.com',
  name: 'Akshay Nahar',
  role: 'partner',
  team: '',
  can_see: [],
};

function Dashboard() {
  const { data: session, status } = useSession();
  const error = useSearchParams().get('error') || undefined;

  // Bypass: skip both the loading gate and the login screen entirely.
  if (AUTH_BYPASS) return <StoreProvider><AppShell user={BYPASS_USER} /></StoreProvider>;

  if (status === 'loading') {
    // Matches the old #loading-screen (index.html:395-399) exactly.
    return (
      <div style={{
        position: 'fixed', inset: 0, background: '#0F1117', display: 'flex',
        flexDirection: 'column', alignItems: 'center', justifyContent: 'center', zIndex: 9999,
      }}>
        <div style={{ fontSize: 11, color: 'var(--text3)', letterSpacing: '.12em', textTransform: 'uppercase', marginBottom: 8 }}>
          BNG Advisors · USAIndiaCFO
        </div>
        <div style={{ fontSize: 22, color: 'var(--text)', fontWeight: 600, marginBottom: 32 }}>Command Center</div>
        <div style={{ fontSize: 13, color: 'var(--text3)' }}>Initializing…</div>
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
