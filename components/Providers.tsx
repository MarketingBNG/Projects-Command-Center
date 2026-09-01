'use client';

import { SessionProvider } from 'next-auth/react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ToastProvider } from './Toast';
import ThemeProvider from './ThemeProvider';
import { TimerProvider } from './useTimer';

/** Session, theme, toasts and tooltips.
 *
 *  ThemeProvider is OUTERMOST of the four. It writes to document.documentElement rather
 *  than rendering anything, so its position is about who can read it, not about paint
 *  order: the topbar's profile menu is the control surface and sits deep in the tree.
 *  Note that it is still ABOVE StoreProvider, which app/page.tsx mounts behind the auth
 *  gate — so it cannot see tasks, and the `work` ambience ratio is pushed in from
 *  AppShell via useAmbienceLoad(). See the note in ThemeProvider.tsx.
 *
 *  TooltipProvider sits here because shadcn's Tooltip does NOT provide its own: without
 *  an ancestor provider every tooltip throws at mount. 300ms delay so a mouse crossing
 *  a control on its way somewhere else does not trail labels behind it. */
export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <ThemeProvider>
      <TooltipProvider delayDuration={300}>
        {/* TimerProvider is INSIDE ToastProvider — it reports every start and stop
            through a toast, and the running block is app-wide state: the banner sits at
            the root while the ▶ buttons live inside My Work, and both read the same one
            timer. */}
        <ToastProvider>
          <TimerProvider>{children}</TimerProvider>
        </ToastProvider>
      </TooltipProvider>
      </ThemeProvider>
    </SessionProvider>
  );
}
