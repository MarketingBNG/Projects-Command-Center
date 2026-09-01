'use client';

// Owns the four runtime display axes from the glass revamp: theme, accent, ambience and
// reduce-transparency. Its entire output is a handful of attributes on <html> —
// data-theme, data-solid, data-ambience, --gl-acc, --gl-amb-tint, --gl-amb-pct — because
// every actual rule that reads them lives in app/globals.css.
//
// WHY THE ACCENT IS A VARIABLE AND NOT A BUILT GRADIENT. The dark canvas mixes the accent
// into all four of its radial stops via color-mix(). color-mix() referencing a custom
// property resolves live, so setting --gl-acc here repaints the whole background with no
// gradient string assembled in JS and nothing to keep in sync. Same for --gl-acc-soft.
//
// WHY THE `work` LOAD ARRIVES BY PUSH. This provider sits in components/Providers.tsx,
// which is above StoreProvider (mounted in app/page.tsx behind the session), so it cannot
// call useStore(). Rather than reorder the tree — StoreProvider is deliberately inside the
// auth gate — AppShell reports the ratio down via useAmbienceLoad(). That keeps this file
// ignorant of tasks, which is right: it is a theming provider, not a view.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { veilForHour, veilForLoad, type Ambience, type Veil } from '@/lib/ambience';
import { serverSnapshot, snapshot, subscribePrefs, writePref, type Prefs, type Theme } from '@/lib/prefs';
import { useNowMinute } from '@/lib/use-now';

interface Load { ratio: number; closedOut: boolean }

interface ThemeCtx extends Prefs {
  setTheme: (t: Theme) => void;
  setAccent: (hex: string) => void;
  setAmbience: (a: Ambience) => void;
  setSolidSurfaces: (v: boolean) => void;
  /** The active veil, or null when ambience is off. The profile menu shows `veil.label`
   *  as its "Now: …" line, which is the only reason the label travels with the colours. */
  veil: Veil | null;
  /** Called by AppShell with the current scope's load. Ignored unless ambience is 'work'. */
  reportLoad: (l: Load) => void;
}

const Ctx = createContext<ThemeCtx | null>(null);

export default function ThemeProvider({ children }: { children: React.ReactNode }) {
  // Read as an EXTERNAL STORE, not as state seeded from an effect — see the long note at
  // the bottom of lib/prefs.ts for why neither an effect nor a lazy initialiser works
  // here. The server snapshot is DEFAULT_PREFS, which is what app/layout.tsx renders; the
  // real values arrive on the client pass. No flash either way, because the inline boot
  // script in layout.tsx has already stamped them onto <html> before first paint — this
  // provider is catching React up to a DOM that is already correct.
  const prefs = useSyncExternalStore(subscribePrefs, snapshot, serverSnapshot);
  const [load, setLoad] = useState<Load | null>(null);

  // Ticks once a minute; the `time` windows turn on the hour, so a minute is already far
  // finer than anything that can change the answer. Shared with the rest of the app rather
  // than a second interval — see the note in lib/use-now.ts.
  const nowMinute = useNowMinute();

  const veil = useMemo<Veil | null>(() => {
    if (prefs.ambience === 'off') return null;
    if (prefs.ambience === 'time') return veilForHour(new Date(nowMinute).getHours());
    // 'work' with nothing reported yet is Calm, not Heavy: an unknown load is not a crisis,
    // and this is the state for the second or two before the first snapshot lands.
    return veilForLoad(load?.ratio ?? 0, load?.closedOut ?? false);
  }, [prefs.ambience, nowMinute, load]);

  // ONE effect writing every attribute, rather than one per axis. They are read together
  // by selectors that combine them ([data-solid][data-theme]), and splitting them would
  // let a render land with data-theme updated and data-solid not.
  useEffect(() => {
    const el = document.documentElement;
    el.dataset.theme = prefs.theme;
    el.dataset.solid = prefs.solidSurfaces ? 'true' : 'false';
    el.dataset.ambience = prefs.ambience;
    el.style.setProperty('--gl-acc', prefs.accent);
    // `dark` is a CLASS, not a data attribute, because globals.css scopes shadcn's dark:
    // variant to `.dark *`. Every shadcn component in the app resolves to its light branch
    // without it, which is why layout.tsx used to hardcode it.
    el.classList.toggle('dark', prefs.theme === 'glassdark');
    if (veil) {
      el.style.setProperty('--gl-amb-tint', veil.tint);
      el.style.setProperty('--gl-amb-pct', veil.pct);
    } else {
      el.style.removeProperty('--gl-amb-tint');
      el.style.removeProperty('--gl-amb-pct');
    }
  }, [prefs, veil]);

  // Stable identities so a consumer that only calls a setter is not re-rendered by a
  // ratio change it does not read.
  const reportLoad = useCallback((l: Load) => {
    // Guarded, not because the value is expensive but because AppShell recomputes it on
    // every snapshot: without this, an unchanged ratio would still produce a new object,
    // a new state, and a re-render of every theme consumer once every poll.
    setLoad((prev) => (prev && prev.ratio === l.ratio && prev.closedOut === l.closedOut ? prev : l));
  }, []);

  const value = useMemo<ThemeCtx>(() => {
    // writePref updates the store and notifies; there is no local copy to keep in step.
    const set = <K extends keyof Prefs>(k: K) => (v: Prefs[K]) => writePref(k, v);
    return {
      ...prefs,
      veil,
      reportLoad,
      setTheme: set('theme'),
      setAccent: set('accent'),
      setAmbience: set('ambience'),
      setSolidSurfaces: set('solidSurfaces'),
    };
  }, [prefs, veil, reportLoad]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useTheme must be used inside ThemeProvider');
  return c;
}

/** Report the current scope's load for the `work` ambience mode. Safe to call
 *  unconditionally — the provider ignores it unless that mode is selected. */
export function useAmbienceLoad(ratio: number, closedOut: boolean): void {
  const { reportLoad } = useTheme();
  useEffect(() => { reportLoad({ ratio, closedOut }); }, [reportLoad, ratio, closedOut]);
}
