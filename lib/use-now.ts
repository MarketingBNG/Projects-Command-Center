'use client';

// The current time, as something a component may legitimately read while rendering.
//
// WHY THIS EXISTS. Several views need "now" during render — the board buckets chips into
// IST day columns, Active Now and Gone Quiet score staleness, the What Changed digest
// compares against a stored baseline. They each called `Date.now()` in the component body,
// which React 19's react-hooks/purity rule flags, and correctly: a render that reads a
// clock is not idempotent, so two renders of the same props can disagree. In this app that
// was not hypothetical — Board read the clock three separate times in one render, and a
// render straddling midnight IST could bucket two chips of the SAME task into different
// columns.
//
// useSyncExternalStore is the tool React provides for exactly this: an external mutable
// source, read consistently within a render and subscribed to for changes. The clock is
// the most external source there is.
//
// GRANULARITY IS THE POINT. getSnapshot must return a value that is stable between
// renders or React warns (and can loop), so it never returns raw milliseconds — it
// returns the current whole minute. Every caller here reasons in days or in "how many
// days stale", so a minute is already far finer than anything that can change what they
// display, and it means a re-render happens at most once a minute rather than never or
// constantly.

import { useSyncExternalStore } from 'react';

/** One interval shared by every subscriber, rather than one per component. */
let listeners: Array<() => void> = [];
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(onChange: () => void): () => void {
  listeners.push(onChange);
  if (!timer) {
    // Ticks on the minute-ish. Not aligned to the wall clock on purpose: alignment would
    // buy nothing here (nothing displays seconds) and would need a self-correcting
    // timeout chain.
    timer = setInterval(() => { for (const l of listeners) l(); }, 60_000);
  }
  return () => {
    listeners = listeners.filter((l) => l !== onChange);
    if (!listeners.length && timer) { clearInterval(timer); timer = null; }
  };
}

/** The whole minute, as epoch ms. Stable for 60s, so React can cache it. */
const snapshot = () => Math.floor(Date.now() / 60_000) * 60_000;

// The SERVER snapshot is 0, not Date.now(). None of these components render on the server
// — AppShell mounts only once useSession() reports a session — so this is unreachable in
// practice; returning a constant keeps it that way rather than inventing a server clock
// that could disagree with the client's and trip a hydration mismatch.
const serverSnapshot = () => 0;

/**
 * Now, to the minute, as epoch ms. Re-renders the caller about once a minute.
 *
 * Use this instead of `Date.now()` anywhere the value is read during render. In an EVENT
 * HANDLER or an effect, call `Date.now()` directly — those are not renders, and routing
 * them through here would only give a staler answer.
 */
export function useNowMinute(): number {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}
