'use client';

// Port of checkEOD / dismissEOD (index.html:4555-4573). Polls once a minute, as the
// original did. Renders nothing on the first pass: the hour comes from the viewer's
// clock, so deciding visibility during render would differ between passes.

import { useEffect, useState } from 'react';
import { useStore } from '@/lib/store';
import { loadSettings } from '@/lib/client-cache';

const EOD_HOUR = 6 + 12;  // DEFAULT_CONFIG.eod_time_hour was 20; the 6 PM copy fires from 18:00

export default function EodBanner() {
  const { state, dispatch } = useStore();
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    const check = () => {
      if (loadSettings().eod === false) { setMsg(null); return; }
      const hr = new Date().getHours();
      if (hr < 18) { setMsg(null); return; }
      setMsg(hr >= EOD_HOUR + 2
        ? '⚠️ 8 PM — Incomplete tasks have been auto-flagged for partner review.'
        : '🕕 6 PM EOD — Please update all your task statuses before close of business.');
    };
    check();
    const id = setInterval(check, 60000);
    return () => clearInterval(id);
  }, []);

  if (!msg || state.eodDismissed) return <div id="eod-banner" />;

  return (
    <div id="eod-banner" className="show">
      <span id="eod-msg">{msg}</span>
      <span
        style={{ marginLeft: 'auto', cursor: 'pointer', fontWeight: 700 }}
        onClick={() => dispatch({ type: 'dismissEod' })}
      >✕</span>
    </div>
  );
}
