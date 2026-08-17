'use client';

// Port of the toast() helper and #toast-container (index.html:4905-4917, :296-301).
// The slideIn keyframe and the .toast/.success/.error/.warn classes are unchanged.

import { createContext, useCallback, useContext, useMemo, useState } from 'react';

export type ToastKind = 'success' | 'error' | 'warn';
interface Toast { id: number; msg: string; kind: ToastKind }

const ICONS: Record<ToastKind, string> = { success: '✅', error: '❌', warn: '⚠️' };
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
      <div id="toast-container">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <span>{ICONS[t.kind]}</span><span>{t.msg}</span>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
