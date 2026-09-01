// The ambience veil — a low-opacity tint laid over the canvas gradient.
//
// The RULES live here rather than in globals.css because neither mode is static: `time`
// has to be recomputed as the hour turns, and `work` is a function of the task list. CSS
// can express the veil (see the html[data-ambience] rule in app/globals.css) but not the
// decision, so the decision is one table in one file and the stylesheet only ever reads
// --gl-amb-tint and --gl-amb-pct.
//
// THE OPACITY CAP IS A CONTRACT, NOT A STYLE CHOICE. Every value below sits in 13-18%.
// Past roughly 18% the veil starts eating the contrast of text that sits DIRECTLY on the
// canvas — the sync label, the date subline — and that is the one place --gl-on-canvas
// cannot compensate, because it is already the darkest/lightest on-canvas ink there is.
// Raising a number here is an accessibility change; see §4 and §7 of
// New/BNG-Command-Center-Revamp-Spec.md.
//
// No motion, deliberately. A veil that animates would redraw a full-viewport gradient on
// a timer, and the screenshot harness runs with reducedMotion 'reduce'.

export type Ambience = 'off' | 'time' | 'work';

/** What the veil resolves to: a tint, an opacity, and the label the profile menu shows. */
export interface Veil { tint: string; pct: string; label: string }

/**
 * `time` — by clock hour. Windows are local, not IST: this is about the light in the room
 * the person is actually sitting in, which is the only thing the mode is for. Everything
 * else in this app that reasons about days uses IST (see lib/format.ts) and must keep
 * doing so; this is the deliberate exception.
 */
export function veilForHour(hour: number): Veil {
  if (hour >= 5 && hour < 9) return { tint: '#E8A87C', pct: '14%', label: 'Dawn' };
  if (hour >= 9 && hour < 12) return { tint: '#9BC4E8', pct: '13%', label: 'Morning' };
  if (hour >= 12 && hour < 17) return { tint: '#8FB8D4', pct: '13%', label: 'Afternoon' };
  if (hour >= 17 && hour < 20) return { tint: '#D98E70', pct: '16%', label: 'Golden hour' };
  return { tint: '#5A6BA8', pct: '18%', label: 'Night' };
}

/**
 * `work` — by load. `ratio` is overdue-or-at-risk tasks over total tasks in the current
 * scope; `closedOut` is the day-is-done state, which wins over the ratio because a
 * finished day should not read as heavy just because it contained heavy work.
 *
 * A scope with no tasks in it is Calm, not Heavy: 0/0 is not a crisis. The caller is
 * responsible for not dividing by zero — pass 0.
 */
export function veilForLoad(ratio: number, closedOut: boolean): Veil {
  if (closedOut) return { tint: '#7FD6A3', pct: '14%', label: 'Day closed' };
  if (ratio > 0.35) return { tint: '#E8735F', pct: '18%', label: 'Heavy' };
  if (ratio > 0.18) return { tint: '#E6A95C', pct: '16%', label: 'Busy' };
  return { tint: '#8AB6E8', pct: '13%', label: 'Calm' };
}

/** The five accent swatches, in the order the profile menu shows them. All pale by
 *  design — which is why --gl-pill-fg is a fixed dark ink and not white. */
export const ACCENTS = ['#F6D465', '#C9DBB2', '#BFD7EA', '#F2B8A0', '#A78BFA'] as const;

export const DEFAULT_ACCENT = ACCENTS[0];
