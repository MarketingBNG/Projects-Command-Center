// Visual regression harness. Captures every view as a PNG so a restyle can be
// compared before and after, instead of being declared identical on faith.
//
// This exists because the repo has no browser tests at all: the 351 assertions in
// tools/run_tests.mjs are pure logic and not one of them renders a component. A
// Tailwind/shadcn migration verified only against compiled CSS looked correct and
// shipped a visibly broken modal. This closes that gap.
//
//   node tools/visual/shoot.mjs before
//   node tools/visual/shoot.mjs after --diff
//
// SHOOT_AS picks the identity (partner | manager | member | a roster email) and
// SHOOT_THEME the display mode (glass | dark | solid | darksolid | ambience). Both
// matter: the three roles render different components, and the revamp ships four
// display combinations. A run covers ONE of each, so a full pass is several runs into
// separately named directories.
//
// READ-ONLY BY CONSTRUCTION. .env.local points at live Zoho, Upstash and Postgres,
// so this only navigates, waits and captures. Navigation is keyboard-only ('[' and
// ']' walk the sidebar), which means it cannot land on a control that writes. The two
// dialogs it opens are opened by shortcut and closed with Escape, never submitted.

import { chromium } from '@playwright/test';
import { mkdirSync, existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sessionCookie } from './session.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ORIGIN = process.env.SHOOT_ORIGIN || 'http://localhost:3000';

// NOT 'networkidle'. This app never reaches network idle by design: AppShell polls the
// snapshot every 30s while the tab is visible (LIVE_REFRESH_MS) and pulls the shared
// priority order every 60s, and `next dev` adds its own long-poll on top. So the wait
// either got lucky or spent its full 30s and threw — and it threw on the LAST capture of
// the run, so `login.png` was the one shot the harness reliably failed to take:
//   page.goto: Timeout 30000ms exceeded.
//     - navigating to "http://localhost:3000/", waiting until "networkidle"
//
// domcontentloaded is the honest wait here. It was never the real signal anyway: every
// call site already follows its goto with an explicit waitForSelector for the thing it is
// about to photograph, plus settle() (see the note on settle below), and those are what
// actually establish that the page is ready. This just stops the run hanging on a
// condition that cannot occur.
const WAIT_UNTIL = 'domcontentloaded';

// A partner sees every tab, so one identity covers the widest surface — but NOT the
// whole app. Manager and member get a different tab set (getTabsForRole), a different
// Today (TodayManager / TodayMember, which are separate components, not a partner view
// with rows hidden) and a narrower board. Capturing only the partner meant two of the
// three renderers were never once looked at.
//
// SHOOT_AS picks the identity: a roster email, or 'partner' | 'manager' | 'member' for
// the defaults below. Read-only either way — this harness never submits anything.
const IDENTITIES = {
  partner: { email: 'akshay@usaindiacfo.com', name: 'Akshay Nahar', role: 'partner', team: null },
  manager: { email: 'simran@usaindiacfo.com', name: 'Simran Teckchandani', role: 'manager', team: 'CFO 3 · Simran' },
  member:  { email: 'darshan@usaindiacfo.com', name: 'Darshan Surana', role: 'member', team: 'CFO 3 · Simran' },
};
const WHO = IDENTITIES[process.env.SHOOT_AS || 'partner'] || IDENTITIES.partner;

// SHOOT_THEME picks one of the four display combinations the glass revamp introduced.
// Without this the harness could only ever see one of them — and "verified" would mean
// the light, translucent, ambience-off screen, while three others shipped unlooked-at.
// That is the same gap the harness itself was built to close, one level up.
//
// Written straight into localStorage before the first paint, which is where
// lib/prefs.ts reads them from and what the inline script in app/layout.tsx stamps onto
// <html>. Nothing in the app is special-cased for the harness.
//
// AMBIENCE IS OFF IN EVERY PRESET EXCEPT `ambience`, deliberately: the `time` veil is a
// function of the clock hour, so leaving it on would tint the whole canvas differently
// depending on when the run happened and report every screen as moved. The one preset
// that does enable it exists to prove the veil renders, and its shots are expected to
// differ between morning and evening runs — do not diff them against yesterday's.
const THEMES = {
  glass:      { 'gl.theme': 'glass',     'gl.solid': false, 'gl.ambience': 'off' },
  dark:       { 'gl.theme': 'glassdark', 'gl.solid': false, 'gl.ambience': 'off' },
  solid:      { 'gl.theme': 'glass',     'gl.solid': true,  'gl.ambience': 'off' },
  darksolid:  { 'gl.theme': 'glassdark', 'gl.solid': true,  'gl.ambience': 'off' },
  ambience:   { 'gl.theme': 'glass',     'gl.solid': false, 'gl.ambience': 'time' },
};
const THEME = THEMES[process.env.SHOOT_THEME || 'glass'] || THEMES.glass;

const VIEWPORTS = [
  { tag: 'desktop', width: 1440, height: 900 },
  { tag: 'narrow', width: 1024, height: 800 },
];

// Anything that renders the current time changes between two runs and would show up as
// a diff on every file, drowning the real ones. These are hidden before capture:
// #clock ticks every second (components/Clock.tsx), the sync pill and stale banner carry
// "updated 42h ago" style relative times, and the EOD banner and time-log alerts embed
// "Checked at 11:00 am IST".
// [data-volatile] is the time-log banners (components/TimelogAlert.tsx). They needed
// an explicit hook: they are inline-styled divs with no class or id, they embed
// "Checked at 11:00 am IST", and they appear or disappear with the 6h cache — which
// pushes every element below them down and made a whole view read as changed.
// Verified against the live page — every selector here matches something. A selector
// that matches nothing is dead weight and hides that a real volatile region was missed.
const VOLATILE = ['#clock', '#eod-banner', '#stale-banner', '.sync-pill', '[data-volatile]'];

async function main() {
  const label = process.argv[2];
  if (!label || label.startsWith('--')) {
    console.error('usage: node tools/visual/shoot.mjs <before|after|label> [--diff]');
    process.exit(2);
  }
  const outDir = path.join(HERE, 'shots', label);
  mkdirSync(outDir, { recursive: true });

  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: VIEWPORTS[0],
    // Stable across machines and runs: a different locale or zone reorders dates and
    // renumbers the week, which reads as a styling change when it is not.
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
    reducedMotion: 'reduce',      // no half-finished transitions in a capture
  });
  await ctx.addCookies([await sessionCookie(WHO, ORIGIN)]);
  // The SAME key the app uses (cc_settings, lib/client-cache.ts). addInitScript runs
  // before any page script, so the pre-paint stamp in app/layout.tsx reads it on the
  // very first load and there is no flash of the default theme in the capture.
  await ctx.addInitScript((prefs) => {
    try {
      const cfg = JSON.parse(localStorage.getItem('cc_settings') || '{}');
      localStorage.setItem('cc_settings', JSON.stringify({ ...cfg, ...prefs }));
    } catch { /* private window: the defaults are a correct screen */ }
  }, THEME);
  await installFixture(ctx, process.argv.includes('--record'));
  const page = await ctx.newPage();

  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));

  // Hide the volatile regions with CSS rather than Playwright's mask option.
  //
  // mask: draws opaque rectangles onto the finished image at each element's box, with
  // no notion of stacking — so when a dialog is open, the banners BEHIND it are still
  // masked and their rectangles land on top of the dialog, black-barring the very
  // thing being verified. visibility:hidden removes the content from the paint while
  // keeping the element's layout box, so nothing moves and nothing overpaints.
  const hideVolatile = () => page.addStyleTag({
    content: `${VOLATILE.join(',')} { visibility: hidden !important; }`,
  }).catch(() => {});

  const shot = async (name) => {
    await settle(page);
    await page.screenshot({ path: path.join(outDir, `${name}.png`) });
    console.log(`  ${name}.png`);
  };

  /** Slug of the selected sidebar view, for filenames. innerText arrives as
   *  icon / label / count on separate lines — the icon is not ASCII and the count
   *  moves with the data, so both are dropped, or every run renames its own files
   *  and the diff is all noise. */
  const activeTab = async () => {
    try {
      const raw = await page.locator('.nav-item.active').first().innerText();
      const parts = raw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
      const words = parts.filter((x) => /[a-z]/i.test(x));
      return (words[0] || 'unknown')
        .replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'unknown';
    } catch { return 'unknown'; }
  };

  console.log(`shooting -> ${outDir}`);
  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto(ORIGIN, { waitUntil: WAIT_UNTIL });
    await page.waitForSelector('.nav-item', { timeout: 30_000 });
    await page.waitForTimeout(800);
    await blurAnyInput(page);
    await hideVolatile();

    // Start at the FIRST view, not wherever the app opens. The default tab is Today,
    // which sits mid-list, so walking forward from it silently skipped My Work, Board
    // and Active Now — three views that would have gone unverified. '1' is the
    // jump-to-first shortcut.
    await page.keyboard.press('1');
    await page.waitForTimeout(400);

    // Then walk with ']' rather than assuming a tab count: a partner has 11 views and
    // the digit shortcuts only reach 9. Stops when the active tab stops changing,
    // which is what ']' does at the end of the list.
    const seen = new Set();
    for (let i = 0; i < 20; i++) {
      const name = await activeTab();
      if (seen.has(name)) break;
      seen.add(name);
      await page.waitForTimeout(400);
      await shot(`${vp.tag}-${String(seen.size).padStart(2, '0')}-${name}`);
      await page.keyboard.press(']');
      await page.waitForTimeout(350);
    }
    console.log(`  (${vp.tag}: ${seen.size} views)`);
  }

  // The two dialogs, at the widest viewport. '?' is the shortcut list, 'n' the task
  // form — the one that broke. Neither is submitted.
  await page.setViewportSize(VIEWPORTS[0]);
  await page.goto(ORIGIN, { waitUntil: WAIT_UNTIL });
  await page.waitForSelector('.nav-item', { timeout: 30_000 });
  await page.waitForTimeout(800);
  await blurAnyInput(page);
  await hideVolatile();
  for (const [key, name] of [['Shift+Slash', 'modal-shortcuts'], ['n', 'modal-newtask']]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(600);
    await shot(name);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  }

  // ── The four surfaces the sidebar/view walk cannot reach ───────────────────────
  //
  // Without these, DetailPanel, SettingsPanel, the requests modal and LoginScreen are
  // invisible to the harness — which means converting them is guesswork, the exact
  // failure this whole tool exists to prevent.
  //
  // Still read-only. Opening a flyout, a drawer or a list is a view change; none of
  // these clicks writes. The controls that DO write inside them — "Create task",
  // "Dismiss", the settings toggles — are deliberately never touched.
  await captureExtras(page, shot, blurAnyInput, hideVolatile);

  // LoginScreen needs a context with NO session cookie, so it gets its own.
  {
    const anon = await browser.newContext({
      viewport: VIEWPORTS[0], locale: 'en-IN', timezoneId: 'Asia/Kolkata', reducedMotion: 'reduce',
    });
    await anon.addInitScript((prefs) => {
      try { localStorage.setItem('cc_settings', JSON.stringify(prefs)); } catch { /* see above */ }
    }, THEME);
    const p2 = await anon.newPage();
    await p2.goto(ORIGIN, { waitUntil: WAIT_UNTIL });
    // Wait for the login box itself, not just the page: the app renders an
    // "Initializing…" splash first, and settle() happily calls that stable — which
    // captured the splash instead of LoginScreen and reported it as a 1.6% diff.
    await p2.waitForSelector('#login-screen button', { timeout: 30_000 }).catch(() => {});
    await p2.waitForTimeout(600);
    // settle() for the same reason every other shot gets one: this bypassed it at
    // first and reported a 1.48% diff on a run where LoginScreen had not been touched.
    await settle(p2);
    await p2.screenshot({ path: path.join(outDir, 'login.png') });
    console.log('  login.png');
    await anon.close();
  }

  await browser.close();

  if (problems.length) {
    console.log(`\n${problems.length} browser error(s):`);
    for (const p of [...new Set(problems)].slice(0, 20)) console.log(`  ${p}`);
  } else {
    console.log('\nno browser errors');
  }

  if (process.argv.includes('--diff')) diff(label);
}

/**
 * Compare against before/ per PIXEL, not by hash.
 *
 * A content hash was the first attempt and it is worthless for this: one antialiased
 * edge or a task count ticking over between runs flips the hash, so every file reads
 * as "changed" and a real regression is indistinguishable from noise. What matters is
 * how many pixels moved and where, so this reports a percentage and writes a diff PNG
 * with the changed pixels highlighted.
 *
 * THRESHOLD is a judgement, not a fact: below it the change is subpixel rendering
 * noise, above it something actually moved. It does not decide whether a change is
 * GOOD — only that it is real and worth opening.
 */
const THRESHOLD = 0.05;   // percent of pixels

function diff(label) {
  const a = path.join(HERE, 'shots', 'before');
  const b = path.join(HERE, 'shots', label);
  if (!existsSync(a) || a === b) { console.log('\nno before/ baseline to diff against'); return; }
  const diffDir = path.join(HERE, 'shots', `${label}-diff`);
  mkdirSync(diffDir, { recursive: true });

  const names = [...new Set([...readdirSync(a), ...readdirSync(b)])].filter((n) => n.endsWith('.png'));
  const moved = [], clean = [], lopsided = [];

  for (const n of names) {
    const fa = path.join(a, n), fb = path.join(b, n);
    if (!existsSync(fa) || !existsSync(fb)) { lopsided.push(n); continue; }
    const A = PNG.sync.read(readFileSync(fa));
    const B = PNG.sync.read(readFileSync(fb));
    if (A.width !== B.width || A.height !== B.height) {
      moved.push([n, 100, `size ${A.width}x${A.height} -> ${B.width}x${B.height}`]);
      continue;
    }
    const out = new PNG({ width: A.width, height: A.height });
    const n_diff = pixelmatch(A.data, B.data, out.data, A.width, A.height, { threshold: 0.1 });
    const pct = (n_diff / (A.width * A.height)) * 100;
    if (pct >= THRESHOLD) {
      writeFileSync(path.join(diffDir, n), PNG.sync.write(out));
      moved.push([n, pct, '']);
    } else {
      clean.push(n);
    }
  }

  console.log(`\npixel diff vs before  (>=${THRESHOLD}% counts as moved)`);
  console.log(`  unchanged: ${clean.length}`);
  console.log(`  moved:     ${moved.length}`);
  for (const [n, pct, note] of moved.sort((x, y) => y[1] - x[1])) {
    console.log(`    ${pct.toFixed(2).padStart(6)}%  ${n}${note ? '  ' + note : ''}`);
  }
  for (const n of lopsided) console.log(`  one-side:  ${n}`);
  if (moved.length) console.log(`\n  highlighted diffs -> ${path.relative(process.cwd(), diffDir)}`);
  console.log('\nA moved file is not automatically a regression — open the PNGs and look.');
}

/**
 * Freeze the data the app renders from, so two runs are comparable.
 *
 * Without this the harness cannot verify anything on the busy views. "Active Now" is
 * defined as work touched in the last 3 days and My Work/Board/Today all read the live
 * Zoho snapshot, so runs minutes apart legitimately show different tasks and different
 * counts — a 2-5% pixel diff of pure content churn, which is larger than most real
 * styling regressions and completely hides them.
 *
 * `--record` captures every /api/ GET to fixture.json; every run after that replays it.
 * A frozen fixture also means a screenshot run stops touching live Zoho and Upstash at
 * all, which is the safer default for something executed repeatedly.
 *
 * Re-record deliberately (delete fixture.json, run with --record) when the UI starts
 * depending on a shape the fixture does not contain. A stale fixture is the one failure
 * mode here: the app renders happily against old data and a genuinely broken empty
 * state would never be exercised.
 */
async function installFixture(ctx, record) {
  const file = path.join(HERE, 'fixture.json');
  const isApi = (u) => new URL(u).pathname.startsWith('/api/');

  if (record) {
    const captured = {};
    ctx.on('response', async (res) => {
      try {
        const u = res.url();
        if (!isApi(u) || res.request().method() !== 'GET') return;
        captured[new URL(u).pathname + new URL(u).search] = {
          status: res.status(),
          body: await res.text(),
          contentType: res.headers()['content-type'] || 'application/json',
        };
      } catch { /* a response that cannot be read is not worth failing the run over */ }
    });
    process.on('beforeExit', () => {
      writeFileSync(file, JSON.stringify(captured, null, 1));
      console.log(`\nrecorded ${Object.keys(captured).length} API responses -> fixture.json`);
    });
    console.log('(recording API responses; not replaying)');
    return;
  }

  if (!existsSync(file)) {
    console.log('(no fixture.json — running against LIVE data, diffs will include content churn)');
    console.log('  create one with:  node tools/visual/shoot.mjs before --record');
    return;
  }
  const fixture = JSON.parse(readFileSync(file, 'utf8'));
  await ctx.route('**/api/**', async (route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.abort();   // never let a write through
    const url = new URL(req.url());
    const key = url.pathname + url.search;
    const hit = fixture[key] ?? fixture[url.pathname];
    if (hit) {
      // /api/auth/session is WHO THE APP THINKS YOU ARE, and the fixture was recorded
      // as the partner. Replaying it verbatim meant SHOOT_AS was silently ignored: a
      // manager run minted a manager cookie, the client asked who it was, and the
      // fixture answered "Akshay Nahar, partner" — so three roles produced one identical
      // set of screenshots and the role-specific renderers stayed unlooked-at. Rewrite
      // this one response to the identity being shot; everything else replays as
      // recorded, which is what keeps the runs comparable.
      if (url.pathname === '/api/auth/session') {
        const base = JSON.parse(hit.body || '{}');
        return route.fulfill({
          status: hit.status,
          contentType: hit.contentType,
          body: JSON.stringify({
            ...base,
            // role/team/can_see live INSIDE user (that is where lib/auth.ts's session
            // callback puts them and where AppShell reads them). Setting only the
            // top-level copy left user.role as the recorded 'partner', so the sidebar
            // said Simran while the app still handed her every team's tasks.
            user: {
              ...(base.user || {}),
              name: WHO.name, email: WHO.email,
              role: WHO.role, team: WHO.team || '', can_see: WHO.can_see || [],
            },
            role: WHO.role, team: WHO.team || '', can_see: WHO.can_see || [],
          }),
        });
      }
      return route.fulfill({ status: hit.status, contentType: hit.contentType, body: hit.body });
    }

    // A sweep must never be allowed through. It is a GET, so the write-guard above does
    // not stop it, and it is not in the fixture because a recording run has a warm index
    // and never asks for one — so it used to fall through to route.continue() and hit
    // LIVE Zoho, spending the portal's real rate budget from a screenshot run. It also
    // hung the run outright once AppShell learned to self-heal a stale board: the sweep
    // loops with 20s pauses, so `waitUntil: 'networkidle'` never arrives and every
    // goto() times out. Answer it as an already-built index and the client stops asking.
    if (url.pathname.startsWith('/api/roster-tasks') && url.searchParams.has('sweep')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ready: true, complete: true, counts: {} }),
      });
    }

    // Anything else missing is worth SAYING rather than silently proxying. A fixture
    // that has gone stale against the UI is the documented failure mode here, and a
    // quiet route.continue() is exactly how it stays invisible.
    console.log(`  (fixture miss: ${key} — passed through to the dev server)`);
    return route.continue();
  });
  console.log(`(replaying ${Object.keys(fixture).length} API responses from fixture.json)`);
}

/**
 * Capture the detail flyout, the settings drawer and the requests modal.
 *
 * Each step is defensive: if the surface cannot be opened (no task rows in the fixture,
 * a role without Settings, no pending requests) it logs and moves on rather than failing
 * the run. A missing screenshot shows up as "one side only" in the diff, which is the
 * honest signal — better than a green run that quietly skipped three components.
 */
async function captureExtras(page, shot, blurAnyInput, hideVolatile) {
  const goHome = async () => {
    await page.goto(ORIGIN, { waitUntil: WAIT_UNTIL });
    await page.waitForSelector('.nav-item', { timeout: 30_000 });
    await page.waitForTimeout(700);
    await blurAnyInput(page);
    await hideVolatile();
  };

  // ── v29/v30 surfaces. Buttons, not shortcuts, so the keyboard walk cannot reach them ──
  //
  // These three were built without ever being looked at, which is the exact failure this
  // harness exists to prevent. All read-only: the scorecard and the close-out only GET on
  // open, and Submit/Save is never pressed.
  //
  // NOT CAPTURED, deliberately: the running-timer banner. It renders only while a timer is
  // running, and starting one is a WRITE to the live timesheet — and this account is
  // canLogTime:false anyway, so it would be refused. It stays unverified, and saying so is
  // better than a harness that implies it was checked.
  const openFromMyWork = async (label, name) => {
    try {
      await goHome();
      await page.keyboard.press('1');                    // My Work is the first view
      await page.waitForTimeout(700);
      const btn = page.getByRole('button', { name: label }).first();
      if (!(await btn.count())) { console.log(`  (no "${label}" button — ${name} skipped)`); return; }
      await btn.click();
      // 3.5s, not 1.4s: /api/scorecard measured 2,985ms on a cold client (it runs several
      // queries and resolves standard times), and a short wait captured the Loading...
      // state and reported it as the finished screen.
      await page.waitForTimeout(3500);
      await blurAnyInput(page);
      await hideVolatile();
      await shot(name);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    } catch (e) { console.log(`  (${name} skipped: ${e.message.split('\n')[0]})`); }
  };
  await openFromMyWork(/my scorecard/i, 'modal-scorecard');
  await openFromMyWork(/close out day/i, 'modal-closeout');

  // My Work itself, which now carries the estimate pill, the Committed Today card and both
  // new buttons. The view walk already shoots it, but at whatever scroll position it opens
  // at — this one is explicitly the top of the page where those three things live.
  try {
    await goHome();
    await page.keyboard.press('1');
    await page.waitForTimeout(800);
    await shot('view-mywork-top');
  } catch (e) { console.log(`  (view-mywork-top skipped: ${e.message.split('\n')[0]})`); }

  // ── THE FLOATING SURFACES ────────────────────────────────────────────────────
  // Menus, dropdowns and the palette only exist while something is open, and the view
  // walk above navigates by keyboard precisely so it cannot land on a control — so none
  // of them had ever been photographed. That is how a profile menu shipped at 8% opacity
  // with the page reading straight through its own labels: every surface it was built
  // from was verified, and the surface it actually rendered on was not.
  //
  // Read-only, like everything else here: opening a menu, a filter list or the palette
  // changes nothing, and each is closed with Escape rather than by choosing an item.
  const openAndShoot = async (name, open) => {
    try {
      await goHome();
      await open();
      await page.waitForTimeout(600);
      await hideVolatile();
      await shot(name);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
    } catch (e) { console.log(`  (${name} skipped: ${e.message.split('\n')[0]})`); }
  };

  await openAndShoot('pop-profile-menu', () =>
    page.getByRole('button', { name: /Account and display settings/ }).click());
  await openAndShoot('pop-more-menu', () =>
    page.getByRole('button', { name: /^More$/ }).click());
  await openAndShoot('pop-palette', () => page.keyboard.press('Control+k'));
  // The listbox lives on the flat list views, so this one walks there first.
  await openAndShoot('pop-listbox', async () => {
    await page.keyboard.press('1');
    for (let i = 0; i < 12; i++) {
      const label = await page.locator('.nav-item.active').first().innerText().catch(() => '');
      if (/all tasks/i.test(label)) break;
      await page.keyboard.press(']');
      await page.waitForTimeout(150);
    }
    await page.waitForTimeout(900);
    await page.getByRole('button', { name: 'Filter by status' }).click();
  });

  // Detail flyout: open the first task row on All Tasks. Clicking a row only reads.
  try {
    await goHome();
    await page.keyboard.press('1');
    for (let i = 0; i < 12; i++) {                       // walk to All Tasks
      const label = await page.locator('.nav-item.active').first().innerText();
      if (/all tasks/i.test(label)) break;
      await page.keyboard.press(']');
      await page.waitForTimeout(200);
    }
    await page.waitForTimeout(700);
    const row = page.locator('.tt-row').first();
    if (await row.count()) {
      await row.click();
      await page.waitForSelector('#detail-panel.open', { timeout: 10_000 });
      await page.waitForTimeout(700);
      await shot('panel-detail');
    } else {
      console.log('  (no .tt-row to open — panel-detail skipped)');
    }
  } catch (e) { console.log(`  (panel-detail skipped: ${e.message.split('\n')[0]})`); }

  // Settings drawer, opened from the sidebar. Read-only; no toggle is clicked.
  try {
    await goHome();
    const cog = page.getByText('⚙️ Settings', { exact: false }).first();
    if (await cog.count()) {
      await cog.click();
      await page.waitForTimeout(800);
      await shot('panel-settings');
    } else {
      console.log('  (no Settings action — panel-settings skipped)');
    }
  } catch (e) { console.log(`  (panel-settings skipped: ${e.message.split('\n')[0]})`); }

  // Requests modal. The list is read-only here; Create/Dismiss are never pressed.
  try {
    await goHome();
    const req = page.getByText('📥 Requests', { exact: false }).first();
    if (await req.count()) {
      await req.click();
      await page.waitForTimeout(900);
      await shot('modal-requests');
    } else {
      console.log('  (no Requests action — modal-requests skipped)');
    }
  } catch (e) { console.log(`  (modal-requests skipped: ${e.message.split('\n')[0]})`); }
}

/**
 * Wait until the rendered content stops changing, then capture.
 *
 * Without this the harness is worthless: a self-comparison with no code change at all
 * reported seven views moved, one by 17%, because the board renders from a snapshot
 * fetched after mount. Early shots caught the empty state — stat cards reading 0 and
 * sidebar badges at 0 — and later ones caught the loaded state. Every real regression
 * would have been indistinguishable from that noise.
 *
 * networkidle is not sufficient on its own: the fetch resolves and React then re-renders
 * a large tree, so the paint lands after the network has gone quiet. This polls the
 * rendered text of #content until two consecutive reads match, which is the cheapest
 * signal that both the data and the render have finished.
 */
async function settle(page, { quietMs = 350, timeoutMs = 15_000, streak = 3 } = {}) {
  // `streak` reads in a row must agree, not just two.
  //
  // One match was not enough on All Tasks and No Due Date, the 2,274- and 2,013-row
  // views. Those rows carry content-visibility:auto (deliberate zero-JS virtualisation
  // — see globals.css), so the browser paints them lazily and both the painted set and
  // the measured innerText keep shifting after the network is idle. Two reads could
  // agree by luck between two lazy passes; three in a row means it has actually
  // stopped.
  const started = Date.now();
  let last = null;
  let agreed = 0;
  while (Date.now() - started < timeoutMs) {
    const now = await page.evaluate(() => {
      // document.body, NOT #content. Watching only #content missed the topbar, which
      // lives outside it and repaints its title a beat after a tab switch — so shots
      // caught a stale heading and every view reported a small topbar-shaped diff.
      // Length, not the text itself: cheap to compare and enough to detect a re-render.
      return document.body.innerText.length + ':' + document.querySelectorAll('*').length;
    });
    if (now === last) {
      if (++agreed >= streak - 1) return true;
    } else {
      agreed = 0;
    }
    last = now;
    await page.waitForTimeout(quietMs);
  }
  console.log('    (warning: content still changing at timeout — shot may be unstable)');
  return false;
}

/**
 * The app autofocuses a search input on load, and Shortcuts.tsx deliberately ignores
 * every single-key shortcut while a field has focus — so keyboard navigation is inert
 * until something blurs it. Without this the harness silently captures the same view
 * eleven times and the run looks like a success.
 */
async function blurAnyInput(page) {
  await page.evaluate(() => {
    const el = document.activeElement;
    if (el && el !== document.body && 'blur' in el) el.blur();
  });
  await page.waitForTimeout(150);
}

main().catch((e) => { console.error(e); process.exit(1); });
