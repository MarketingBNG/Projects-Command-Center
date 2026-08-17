'use client';

import { SessionProvider } from 'next-auth/react';
import { ToastProvider } from './Toast';

/** Session and toasts. Deliberately no theme provider — the app is dark-only and
 *  anything that sets `color-scheme` would repaint controls globals.css styles. */
export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <ToastProvider>{children}</ToastProvider>
    </SessionProvider>
  );
}
