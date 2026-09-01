'use client';

// The 1s clock from index.html:4941. Isolated into its own component on purpose: it
// re-renders every second, and anything above it in the tree would re-render with it.
//
// Renders empty on the first paint, then fills in from an effect. That is deliberate,
// not an oversight — toLocaleTimeString('en-IN') depends on the viewer's clock and
// locale, so rendering it during the first pass is exactly the hydration mismatch the
// client-only decision exists to avoid.

import { useEffect, useState } from 'react';

export default function Clock() {
  const [now, setNow] = useState('');

  useEffect(() => {
    const tick = () => setNow(new Date().toLocaleTimeString('en-IN', {
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    }));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  // The ID is kept for tools/visual/shoot.mjs, which masks '#clock' so a per-second
  // value does not make every screenshot differ from every other one.
  return (
    <span id="clock" className="font-[var(--mono)] text-[12px] tracking-[0.06em] text-[var(--gl-sub)]">
      {now}
    </span>
  );
}
