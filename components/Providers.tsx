'use client';

import { SessionProvider } from 'next-auth/react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ToastProvider } from './Toast';
import { TimerProvider } from './useTimer';

/** Session, toasts and tooltips. Deliberately no theme provider — the app is dark-only
 *  and anything that sets `color-scheme` would repaint controls globals.css styles.
 *
 *  TooltipProvider sits here because shadcn's Tooltip does NOT provide its own: without
 *  an ancestor provider every tooltip throws at mount, and the collapsed sidebar is
 *  built entirely out of them. 300ms delay so a mouse crossing the rail on its way
 *  somewhere else does not trail eleven labels behind it. */
export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <TooltipProvider delayDuration={300}>
        {/* TimerProvider is INSIDE ToastProvider — it reports every start and stop
            through a toast, and the running block is app-wide state: the banner sits at
            the root while the ▶ buttons live inside My Work, and both read the same one
            timer. */}
        <ToastProvider>
          <TimerProvider>{children}</TimerProvider>
        </ToastProvider>
      </TooltipProvider>
    </SessionProvider>
  );
}
