'use client';

// Port of the toast() helper and #toast-container (index.html:4905-4917, :296-301).
//
// @keyframes slideIn stays in globals.css — a keyframe block is legitimately CSS, and
// animate-[slideIn_.2s_ease] below binds to it by name. Keyframes are global regardless
// of @layer, so this works; the one hazard would be a name Tailwind also defines
// (spin/ping/pulse/bounce), and slideIn is not one of them.

import { createContext, useCallback, useContext, useMemo, useState } from 'react';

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
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`flex max-w-[300px] items-center gap-2 rounded-[var(--radius)]
              border px-[14px] py-2.5 text-[12px] shadow-[var(--gl-shadow)]
              animate-[slideIn_.2s_ease] ${TONE[t.kind]}`}
          >
            <span>{ICONS[t.kind]}</span><span>{t.msg}</span>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
