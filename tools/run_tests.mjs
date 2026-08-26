// Runs every suite in tools/ and reports one total. `npm test`.
// Each suite is a separate process: test_server.mjs stubs global fetch and asserts on
// module-level state in lib/zoho.ts, so it must not share a process with the others.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// Most suites are plain Node: they import lib/*.ts, which uses explicit relative
// specifiers, and native type stripping handles the rest.
//
// test_http.mjs is the exception. It imports '@/lib/http' and '@/lib/ratelimit' — the same
// alias the route handlers use — so it needs the resolve hook in tools/alias-loader.mjs.
// Declared per-suite rather than applied to all of them: the loader is a workaround for one
// suite's needs, and quietly changing module resolution for the other nineteen is how a
// test starts passing for a reason nobody can find.
// --import, NOT --experimental-loader: the latter works but warns on every run that it
// "may be removed in the future", and CI floats to the latest Node 22.x. See
// tools/register-loader.mjs.
const LOADER = ['--import', './tools/register-loader.mjs'];
const SUITE_FLAGS = { 'test_http.mjs': LOADER, 'test_routes.mjs': LOADER };

// test_routes.mjs additionally needs BNG_TEST_STUBS=1, which tells the loader to swap
// lib/auth.ts for tools/stubs/auth.ts. Without it the route handlers cannot be imported at
// all: lib/auth.ts builds a next-auth GoogleProvider at module scope, and under Node's CJS
// interop that default is a namespace object, so it throws before any test runs. Scoped to
// the one suite — the stub must never be in force while another suite resolves lib/auth.
const SUITE_ENV = { 'test_routes.mjs': { BNG_TEST_STUBS: '1' } };

const SUITES = [
  'test_matcher.mjs',
  'test_visibility.mjs',
  'test_render.mjs',
  'test_entities.mjs',
  'test_status.mjs',
  'test_board.mjs',
  'test_viewcounts.mjs',
  'test_touch.mjs',
  'test_timelog_alert.mjs',
  'test_zoho_date.mjs',
  'test_freshness.mjs',
  'test_sort.mjs',
  'test_capacity.mjs',
  'test_timer.mjs',
  'test_integrity.mjs',
  'test_integrity_persist.mjs',
  'test_scorecard_gate.mjs',
  'test_reschedule.mjs',
  'test_server.mjs',
  'test_http.mjs',
  'test_routes.mjs',
];

let total = 0, failedSuites = [];
for (const s of SUITES) {
  const r = spawnSync(
    process.execPath,
    [...(SUITE_FLAGS[s] || []), path.join(here, s)],
    // cwd is the repo root, not tools/: the loader resolves '@/' against its own location
    // so it does not depend on this, but test_http.mjs walks app/api from the root.
    {
      encoding: 'utf8',
      cwd: path.resolve(here, '..'),
      env: { ...process.env, ...(SUITE_ENV[s] || {}) },
    },
  );
  const out = (r.stdout || '') + (r.stderr || '');
  const m = out.match(/RESULT:\s*(\d+) passed,\s*(\d+) failed/);
  const passed = m ? +m[1] : 0, failed = m ? +m[2] : 0;
  total += passed;
  const bad = r.status !== 0 || failed > 0 || !m;
  if (bad) { failedSuites.push(s); console.log(out); }
  console.log(`${bad ? 'FAIL' : 'ok  '}  ${s.padEnd(24)} ${passed} passed${failed ? `, ${failed} failed` : ''}`);
}

console.log(`\n════════════════════════\n${total} assertions passed across ${SUITES.length} suites`);
if (failedSuites.length) {
  console.log(`FAILED: ${failedSuites.join(', ')}`);
  process.exit(1);
}
