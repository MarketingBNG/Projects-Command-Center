// localStorage access. Every function here must be called from an effect or an event
// handler, never during render — the app is client-only but Next still evaluates the
// module on the server during build.

import type { Task } from './types.ts';

// Bumped from 13 (index.html:1871) for the Next.js cutover: the task shape now comes
// from the swept /api/roster-tasks record rather than the v1 per-project fetch, so
// every existing cache entry must be discarded rather than merged.
export const TASK_CACHE_VERSION = 14;

const CACHE_KEY = 'task_cache';
const CACHE_VER_KEY = 'task_cache_version';
const SETTINGS_KEY = 'cc_settings';

const available = () => typeof window !== 'undefined' && !!window.localStorage;

export function readTaskCache(): Task[] | null {
  if (!available()) return null;
  try {
    if (Number(localStorage.getItem(CACHE_VER_KEY)) !== TASK_CACHE_VERSION) {
      localStorage.removeItem(CACHE_KEY);
      return null;
    }
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeTaskCache(tasks: Task[]): void {
  if (!available()) return;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(tasks));
    localStorage.setItem(CACHE_VER_KEY, String(TASK_CACHE_VERSION));
  } catch {
    // Quota exceeded is survivable — the next fetch repopulates from the server.
  }
}

export interface Settings { pollMinutes?: number; [k: string]: unknown }

export function loadSettings(): Settings {
  if (!available()) return {};
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); } catch { return {}; }
}

export function saveSetting(key: string, value: unknown): void {
  if (!available()) return;
  const cfg = loadSettings();
  cfg[key] = value;
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(cfg)); } catch { /* see above */ }
}
