// Runs every suite in tools/ and reports one total. `npm test`.
// Each suite is a separate process: test_server.mjs stubs global fetch and asserts on
// module-level state in lib/zoho.ts, so it must not share a process with the others.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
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
];

let total = 0, failedSuites = [];
for (const s of SUITES) {
  const r = spawnSync(process.execPath, [path.join(here, s)], { encoding: 'utf8' });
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
