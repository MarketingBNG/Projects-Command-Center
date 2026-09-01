'use client';

// Port of the toast() helper and #toast-container (index.html:4905-4917, :296-301).
//
// The entrance was @keyframes slideIn in globals.css; it is motion now, for one reason a
// keyframe cannot cover: a CSS animation only plays on the way IN. React unmounts the
// toast the instant its timer fires, so a confirmation that slid in politely then
// vanished mid-sentence — and with several stacked, the ones below it jumped up to fill
// the gap. AnimatePresence holds the node long enough to fade out, and layout animation
// closes the gap it leaves instead of snapping.
//
// Reduced motion is not optional here (see lib/motion.ts): shoot.mjs captures with
// reducedMotion 'reduce', and a toast frozen 30px off-screen reads as a broken corner.

import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { MOVE, when } from '@/lib/motion';

export type ToastKind = 'success' | 'error' | 'warn';
interface Toast { id: number; msg: string; kind: ToastKind }

const ICONS: Record<ToastKind, string> = { success: '✅', error: '❌', warn: '⚠️' };

// .toast.success / .error / .warn — each tints border, ground and text together.
const TONE: Record<ToastKind, string> = {
  success: 'border-[color-mix(in_oklab,var(--gl-green)_40%,transparent)] bg-[color-mix(in_oklab,var(--gl-green)_7%,transparent)] text-[var(--gl-green)]',
  error: 'border-[color-mix(in_oklab,var(--gl-red)_40%,transparent)] bg-[color-mix(in_oklab,var(--gl-red)_8%,transparent)] text-[var(--gl-red)]',
  warn: 'border-[color-mix(in_oklab,var(--gl-amber)_40%,transparent)] bg-[color-mix(in_oklab,var(--gl-amber)_7%,transparent)] text-[var(--gl-amber)]',
};
const LIFETIME_MS = 3200;

const Ctx = createContext<(msg: string, kind?: ToastKind) => void>(() => {});

export function useToast() { return useContext(Ctx); }

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const still = useReducedMotion();

  const push = useCallback((msg: string, kind: ToastKind = 'success') => {
    // Date.now() alone collides when two toasts fire in the same millisecond, which
    // duplicates React keys and drops one of them.
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), LIFETIME_MS);
  }, []);

  const value = useMemo(() => push, [push]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {/* z-[500]: above the modals at 200 and the settings drawer at 100 — a toast
          confirming a save must be readable while the dialog that triggered it is
          still open. */}
      <div id="toast-container" className="fixed bottom-5 right-5 z-[500] flex flex-col gap-2">
        <AnimatePresence initial={false}>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              // layout, so a toast leaving the middle of the stack lets the ones below
              // it slide up rather than teleport.
              layout={!still}
              initial={still ? false : { opacity: 0, x: 30 }}
              animate={{ opacity: 1, x: 0 }}
              exit={still ? { opacity: 0 } : { opacity: 0, x: 30 }}
              transition={when(still, MOVE)}
              className={`flex max-w-[300px] items-center gap-2 rounded-[var(--radius)]
                border px-[14px] py-2.5 text-[12px] shadow-[var(--gl-shadow)] ${TONE[t.kind]}`}
            >
              <span>{ICONS[t.kind]}</span><span>{t.msg}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  );
}
