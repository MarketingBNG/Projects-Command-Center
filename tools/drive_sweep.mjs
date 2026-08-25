// Drives the portal sweep to completion from a terminal.
//
//   node tools/drive_sweep.mjs                 # localhost:3000
//   node tools/drive_sweep.mjs --prod          # the deployed app
//   node tools/drive_sweep.mjs --url https://…  # anywhere else
//
// WHY THIS EXISTS AS A TOOL. The sweep is normally driven by whichever browser notices
// the index is missing (lib/sweep.ts) or by .github/workflows/warm-index.yml. Neither
// helps when the index is broken and nobody is signed in, which is exactly the case
// app/api/roster-tasks/route.ts keeps the CRON_SECRET keyed-caller path for: "recovering
// a broken index at 2am should not require signing in". This is that path's client.
//
// Replaces _prod.mjs and _sweep.mjs, which were the same twenty lines twice — one
// pointed at localhost, one at Vercel, and they had already drifted apart on retry
// count, pause length and which fields they printed, so the two gave different accounts
// of the same failure. One driver, one output format, target chosen by a flag.
//
// Reads CRON_SECRET from .env.local rather than the environment because that is where
// the value actually lives for whoever is debugging at the time.

import fs from 'node:fs';

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args[i + 1] ?? true) : null;
};

// The deployed target. Kept as a constant rather than read from the environment: it is
// the one URL a person debugging at 2am should not have to look up, and --url overrides
// it for any other deployment.
const PROD_URL = 'https://projects-command-center.vercel.app';

const base = flag('url') || (args.includes('--prod') ? PROD_URL : 'http://localhost:3000');
const isRemote = !base.includes('localhost');

const env = {};
for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}
if (!env.CRON_SECRET) {
  console.error('No CRON_SECRET in .env.local — the sweep endpoint gates ?sweep=1 to a '
    + 'partner/controller session or the keyed caller, so this cannot run without it.');
  process.exit(1);
}

const headers = { Authorization: `Bearer ${env.CRON_SECRET}` };
const url = `${base}/api/roster-tasks?sweep=1`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A chunk closes on a 40s wall-clock budget (CHUNK_BUDGET_MS), so a full ~158-page sweep
// is ~14 passes. 30 leaves headroom on a slow day. The pause stays inside Zoho's
// 100-request/2-minute window.
const MAX_CALLS = 30;
const PAUSE_MS = 15_000;

// A fresh deploy answers before it is promoted, and that first reply is from the old
// build. Only relevant remotely; skipped locally so the common case is not slowed.
if (isRemote && args.includes('--wait')) {
  console.log('waiting 90s for the deployment to promote…');
  await sleep(90_000);
}

console.log(`driving ${url}`);
for (let i = 1; i <= MAX_CALLS; i++) {
  const t0 = Date.now();
  const r = await fetch(url, { headers }).catch(() => null);
  const secs = Math.round((Date.now() - t0) / 1000);

  if (!r) {
    console.log(`call ${i}: request died after ${secs}s`);
    await sleep(PAUSE_MS);
    continue;
  }

  const b = await r.json().catch(() => ({ parse: 'fail' }));

  if (b.ready) {
    console.log(`READY after ${i} calls:`, JSON.stringify(b.counts));
    process.exit(0);
  }

  // One line, every field that distinguishes the failure modes: a time-boxed chunk
  // (BUDGET) from a lock (LOCKED) from a stall (STALLED, which does not advance the
  // cursor and is the one that needs a human).
  console.log(`call ${i}: ${r.status} ${secs}s page=${b.nextPage ?? '-'} `
    + `soFar=${b.rosterTasksSoFar ?? '-'}`
    + `${b.budgetHit ? ' BUDGET' : ''}${b.locked ? ' LOCKED' : ''}${b.stalled ? ' STALLED' : ''}`
    + ` ${b.fetchError || b.error || ''}`.trimEnd());

  // A stall means the cursor did not move. Retrying immediately just burns the rate
  // window; the server has already said what went wrong.
  if (b.stalled || b.error) {
    console.log('stopped:', b.message || b.error || 'no progress');
    process.exit(1);
  }

  await sleep(PAUSE_MS);
}

console.log(`did not finish in ${MAX_CALLS} calls — check /api/health.`);
process.exit(1);
