// THE motion vocabulary. One definition, imported by every animated component.
//
// Springs were the first attempt and they were wrong for this app. A spring is defined
// by stiffness and damping, so it overshoots and settles — which reads as *lively*, and
// liveliness is the opposite of what a dashboard someone stares at for eight hours
// wants. The sidebar sprang past 220px and back; the detail panel arrived with a small
// bounce. Correct-looking in isolation, and wearing over a day of triage.
//
// So: tweens on a single easing curve, no overshoot, nothing that draws attention to
// the fact that it moved. The curve is the standard decelerate cubic-bezier — quick to
// leave, slow to arrive — which is what "smooth" means to a viewer's eye.
//
// Durations are deliberately close together. Motion that varies in tempo across a UI
// reads as several UIs; one tempo, scaled slightly by how far the thing travels, reads
// as one.

/** Decelerate. Fast out of the gate, easing into rest, and never past it. */
export const EASE = [0.32, 0.08, 0.24, 1] as const;

/** Layout moves — a panel or rail whose width the content has to follow. */
export const MOVE = { duration: 0.26, ease: EASE } as const;

/** Content swaps — a view replacing another. Shorter: nothing travels, it only fades. */
export const FADE = { duration: 0.18, ease: EASE } as const;

/** Small chrome — a label appearing, a badge changing. Barely perceptible by design. */
export const CHROME = { duration: 0.12, ease: EASE } as const;

/**
 * The reduced-motion form of any of the above.
 *
 * Not merely a courtesy: tools/visual/shoot.mjs drives the browser with
 * reducedMotion 'reduce', so an animation that ignores the preference lands
 * half-finished in a screenshot and reads as a layout regression on every run.
 */
export const STILL = { duration: 0 } as const;

/** `transition={when(still, MOVE)}` — the one line every call site uses. */
export function when(still: boolean | null, t: typeof MOVE | typeof FADE | typeof CHROME) {
  return still ? STILL : t;
}
