// The display-preference seam.
//
// Four preferences — theme, accent, ambience, reduce-transparency — and one question the
// spec left open: localStorage, or a column on the user record so they follow a person
// across devices? There IS no user record. prisma/schema.prisma has nine models and none
// of them is a User; the roster is a TypeScript file (lib/roles.ts) and identity comes
// from the session. Server-backed storage therefore means a new model, a migration, a
// route, a fetch on boot and a flash-of-default to solve, for four display toggles.
//
// So: localStorage, but behind this file. Nothing outside it knows where the values live,
// which is what makes the other answer a rewrite of one module rather than a hunt through
// components. If that day comes, keep the signatures and make them async.
//
// They ride in the SAME `cc_settings` blob the app already keeps (lib/client-cache.ts), so
// there is one key to clear, and SettingsPanel's "clear local data" already names it.

import { loadSettings, saveSetting } from './client-cache.ts';
import { DEFAULT_ACCENT, type Ambience } from './ambience.ts';

export type Theme = 'glass' | 'glassdark';

export interface Prefs {
  theme: Theme;
  /** Hex from ACCENTS. Stored as the literal string, not an index — an index would
   *  silently repoint at a different colour the day the swatch list is reordered. */
  accent: string;
  ambience: Ambience;
  /** "Reduce transparency": kills the blur AND makes surfaces opaque. */
  solidSurfaces: boolean;
}

// These four are also spelled in the inline boot script in app/layout.tsx, which cannot
// import from here — it runs before any bundle. If a default changes, change it in both
// places or the first paint disagrees with the first render.
export const DEFAULT_PREFS: Prefs = {
  theme: 'glass',
  accent: DEFAULT_ACCENT,
  ambience: 'off',
  solidSurfaces: false,
};

const KEYS = { theme: 'gl.theme', accent: 'gl.accent', ambience: 'gl.ambience', solid: 'gl.solid' } as const;

/** Validated on the way OUT, not on the way in. A hand-edited localStorage value, or one
 *  written by an older build, must not be able to stamp garbage onto <html>. */
export function readPrefs(): Prefs {
  const cfg = loadSettings();
  const theme = cfg[KEYS.theme];
  const accent = cfg[KEYS.accent];
  const amb = cfg[KEYS.ambience];
  return {
    theme: theme === 'glass' || theme === 'glassdark' ? theme : DEFAULT_PREFS.theme,
    accent: typeof accent === 'string' && /^#[0-9a-f]{6}$/i.test(accent) ? accent : DEFAULT_PREFS.accent,
    ambience: amb === 'off' || amb === 'time' || amb === 'work' ? amb : DEFAULT_PREFS.ambience,
    solidSurfaces: cfg[KEYS.solid] === true,
  };
}

export function writePref<K extends keyof Prefs>(key: K, value: Prefs[K]): void {
  const map: Record<keyof Prefs, string> = {
    theme: KEYS.theme, accent: KEYS.accent, ambience: KEYS.ambience, solidSurfaces: KEYS.solid,
  };
  saveSetting(map[key], value);
  cache = { ...snapshot(), [key]: value };
  for (const l of listeners) l();
}

// ── AS AN EXTERNAL STORE ─────────────────────────────────────────────────────────────
// The obvious shape for this — useState seeded in a mount effect — is the thing React 19's
// react-hooks/set-state-in-effect rule flags, and correctly: it renders the defaults, then
// immediately renders again with the stored values, on every single page load.
//
// A lazy useState initialiser is not the fix either. The deleted sidebar could use one
// because it never rendered on the server (AppShell mounts behind a session); ThemeProvider
// sits in components/Providers.tsx, which Next DOES render on the server, so reading
// localStorage during the first render is a hydration mismatch.
//
// useSyncExternalStore is what React provides for exactly this: an external mutable source
// read consistently within a render, with a separate server snapshot. Same tool, same
// reasoning as lib/use-now.ts, which reads the other external source this app has.

let listeners: Array<() => void> = [];
/** getSnapshot must return a STABLE reference between renders or React re-renders forever,
 *  so the parsed object is cached and only replaced when something actually writes. */
let cache: Prefs | null = null;

export function subscribePrefs(onChange: () => void): () => void {
  listeners.push(onChange);
  return () => { listeners = listeners.filter((l) => l !== onChange); };
}

export function snapshot(): Prefs {
  if (!cache) cache = readPrefs();
  return cache;
}

/** DEFAULT_PREFS by identity, not a fresh object: it is the same value app/layout.tsx
 *  renders and the same one the first client pass must agree with. */
export function serverSnapshot(): Prefs {
  return DEFAULT_PREFS;
}
