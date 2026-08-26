// Server-side invariants, tested against the ported modules.
//
// This replaces the parts of test_worker.mjs that survived the migration. That suite
// ran the whole Cloudflare worker against an in-memory KV; the same logic now lives in
// lib/{zoho,timelog-scope,roles,cache,tasks}.ts, so each piece is tested where
// it actually is. Deleted along with public/_worker.js.
//
// The two things worth protecting hardest are here:
//   * scopeTimelogPayload — one cache key serves every viewer, so a scoping bug sends
//     the whole roster's hours to a member. Data leak, not a display glitch.
//   * the refresh error record — "no data" vs "token revoked 5 min ago" looked
//     identical before, which is why the original outage was undiagnosable.

import { scopeTimelogPayload } from '../lib/timelog-scope.ts';
import { taskOwnerEmails } from '../lib/task-scope.ts';
import { ALL_ROSTER, canWrite, isFullAccess, matchOwner, WRITE_ROLES } from '../lib/roles.ts';
import { doRefresh, lastRefreshError } from '../lib/zoho.ts';
import { cacheKey, staleKey, isRateLimited, retryAfterSeconds, MAX_RETRY_AFTER } from '../lib/cache.ts';

let pass = 0, fail = 0;
const t = (d, cond) => { if (cond) { pass++; console.log(`  PASS  ${d}`); } else { fail++; console.log(`  FAIL  ${d}`); } };
const eq = (d, got, want) => t(`${d}  (${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want));

// ── A. Timelog scoping — the data-leak boundary ──────────────────────────────
console.log('=== A. Timelog payload is scoped on the way OUT ===');
const FULL = JSON.stringify({
  window: { from: '2026-08-09', to: '2026-08-15', days: 7 },
  complete: true,
  roster: [
    { email: 'akshay@usaindiacfo.com', name: 'Akshay Nahar',   hours: 10, logged: true },
    { email: 'krishna@usaindiacfo.com', name: 'Krishna Hasnani', hours: 0, logged: false },
    { email: 'shweta@usaindiacfo.com', name: 'Shweta Ramani',  hours: 0,  logged: false },
    { email: 'dimple@usaindiacfo.com', name: 'Dimple Rajola',  hours: 36, logged: true },
  ],
  notLogged: ['Krishna Hasnani', 'Shweta Ramani'],
  notAssessed: [{ name: 'Karan', reason: 'not a Zoho Projects user' }],
});

const scoped = (user) => JSON.parse(scopeTimelogPayload(FULL, user));

{
  const p = scoped({ email: 'akshay@usaindiacfo.com', role: 'partner' });
  eq('partner sees all 4', p.roster.length, 4);
  eq('partner scope label', p.scope, 'all');
}
{
  const c = scoped({ email: 'nidhi.jain@usaindiacfo.com', role: 'controller' });
  eq('controller sees all 4 (same as partner)', c.roster.length, 4);
}
{
  // A MANAGER gets self only, deliberately — nothing in the UI draws a team-hours view
  // for a leader, and data no view consumes should not leave the server.
  const m = scoped({ email: 'shweta@usaindiacfo.com', role: 'manager' });
  eq('manager sees only themselves', m.roster.map(r => r.name), ['Shweta Ramani']);
  eq('manager scope label', m.scope, 'self');
}
{
  const mem = scoped({ email: 'krishna@usaindiacfo.com', role: 'member' });
  eq('member sees only themselves', mem.roster.map(r => r.name), ['Krishna Hasnani']);
  t('member is NOT sent a colleague\'s hours', !JSON.stringify(mem).includes('Shweta'));
  // Recomputed from the VISIBLE set — deriving it from the full roster would leak by
  // omission: a member could count names they were never sent.
  eq('notLogged recomputed from visible set', mem.notLogged, ['Krishna Hasnani']);
  eq('notAssessed filtered to visible set', mem.notAssessed, []);
}
{
  // An unidentified caller gets nothing. Absent identity must not default to "show all".
  const anon = scoped(null);
  eq('unidentified viewer sees nobody', anon.roster, []);
  eq('unidentified scope label', anon.scope, 'unidentified');
  eq('unidentified notLogged is empty', anon.notLogged, []);
}
{
  // A payload that will not parse is passed through untouched rather than being
  // replaced by an empty one — silently returning "nobody" would read as all-clear.
  t('unparseable payload passes through', scopeTimelogPayload('not json', { email: 'x', role: 'partner' }) === 'not json');
}

// ── B. Write permission is ROLE-based, and members have none ────────────────
console.log('\n=== B. Members are read-only; the client agrees with the server ===');
// This section previously asserted `member CAN edit their own task` — it was pinning a
// BUG. lib/permissions.ts claimed a member could write their own task while the server
// guard (WRITE_ROLES) refused every member write, so the UI enabled inputs and a Save
// button that could only ever return 403. The test passed the whole time, because it
// tested the client helper against itself rather than against the boundary.
//
// canWrite() is now the single definition, read by the proxy AND by the UI. There is no
// second opinion left to drift.
t('member CANNOT write',     canWrite('member') === false);
t('manager CAN write',       canWrite('manager') === true);
t('controller CAN write',    canWrite('controller') === true);
t('partner CAN write',       canWrite('partner') === true);

// Fail CLOSED. An absent or unrecognised role is not a role, and v27.5 made the server
// refuse rather than assume — a request that cannot prove a role may not mutate Zoho.
t('null role CANNOT write',      canWrite(null) === false);
t('undefined role CANNOT write', canWrite(undefined) === false);
t('unknown role CANNOT write',   canWrite('admin') === false);
t('empty string CANNOT write',   canWrite('') === false);

// The list itself, pinned. Adding 'member' here would silently grant every member write
// access to every task in the portal, which is the one change this file must notice.
//
// It earned its keep on 22 Aug: an attempt to add a fifth 'developer' role failed this
// line, which is the point — widening write access must be a deliberate edit here, never
// a side effect of a change somewhere else. (That attempt was dropped; marketing@ holds
// the existing partner role instead.)
eq('WRITE_ROLES is exactly the three', WRITE_ROLES.join(','), 'partner,controller,manager');
t('member is not in WRITE_ROLES', WRITE_ROLES.includes('member') === false);

// ── Full access, pinned to the predicate rather than to a list ────────────────
// isFullAccess() is the definition; five call sites re-spell ['partner','controller'] by
// hand instead of asking it (api/audit, api/timelogs/leave, lib/timelog-scope,
// TimelogAlert, Today's leadership grouping). Pinning the predicate here means a change
// to what full access MEANS fails a test, and whoever fixes it is pointed at those five
// by the note on isFullAccess in lib/roles.ts.
t('partner HAS full access',     isFullAccess('partner') === true);
t('controller HAS full access',  isFullAccess('controller') === true);
t('manager has NOT full access', isFullAccess('manager') === false);
t('member has NOT full access',  isFullAccess('member') === false);
t('null has NOT full access',    isFullAccess(null) === false);
// marketing@ (Karan) is a partner permanently, and full access has to be real on the
// SERVER, not only in the UI. The timelog payload is scoped server-side from the session
// role, so asserting the scope proves the grant reaches past the front end.
{
  const kr = scoped({ email: 'marketing@usaindiacfo.com', role: 'partner' });
  t('marketing@ sees ALL timelogs, server-side', kr.scope === 'all');
}
{
  const entry = ALL_ROSTER.find((r) => r.email === 'marketing@usaindiacfo.com');
  t('marketing@ is on the roster',            !!entry);
  t('...with the partner role',               entry?.role === 'partner');
  t('...so canWrite() lets it write to Zoho', canWrite(entry?.role) === true);
  t('...and isFullAccess() is true for it',   isFullAccess(entry?.role ?? null) === true);
  // The LABEL is 'Developer' while the ROLE stays 'partner'. Both halves are asserted
  // together on purpose: this is the pair that must not drift. Someone "tidying" the
  // label back to match the role would silently undo the naming, and someone changing
  // the role to match the label would silently change what he can do.
  t('...but the label reads Developer, not Partner', entry?.displayRole === 'Developer');
  // Akshay is the control: same role, and his label is untouched.
  const ak = ALL_ROSTER.find((r) => r.email === 'akshay@usaindiacfo.com');
  t('Akshay still reads Partner', ak?.displayRole === 'Partner' && ak?.role === 'partner');
}

// ── C. Cache keys and throttle detection ─────────────────────────────────────
console.log('\n=== C. Cache keys are a pure function of path + query ===');
// The TASKS_QUERY constant this used to pin is gone with the browser-side task fetch —
// the sweep in /api/roster-tasks owns paging now and the UI makes no Zoho task calls.
// What still matters is that a read and a write of the same request agree on the key.
eq('primary key shape', cacheKey('/portal/p/projects/9/tasks/', '?index=1&range=200'),
   'zohocache:/portal/p/projects/9/tasks/?index=1&range=200');
eq('stale key shape', staleKey('/portal/p/projects/9/tasks/', '?index=1&range=200'),
   'zohostale:/portal/p/projects/9/tasks/?index=1&range=200');
eq('an empty query still keys cleanly', cacheKey('/portal/p/projects/9/tasks/', ''),
   'zohocache:/portal/p/projects/9/tasks/');
t('primary and stale keys differ', cacheKey('/a', '') !== staleKey('/a', ''));

console.log('\n=== D. Zoho signals throttling in the BODY, not the status code ===');
t('THROTTLES detected',              isRateLimited('{"error":{"code":"THROTTLES"}}') === true);
t('"Cannot execute more than" detected', isRateLimited('Cannot execute more than 100 requests') === true);
t('a normal payload is not throttled', isRateLimited('{"tasks":[]}') === false);
t('an empty body is not throttled',    isRateLimited('') === false);

// ── D2. Retry-After: how long to wait is a FACT the server states ────────────
console.log('\n=== D2. Retry-After is read from the headers, not guessed ===');
const H = (v) => new Headers(v === null ? {} : { 'Retry-After': v });
// A fixed clock: the HTTP-date branch is relative to "now", so pinning it is what
// makes these deterministic rather than passing today and failing next week.
const NOW = Date.parse('2026-08-17T11:30:00Z');

eq('delta-seconds parsed',        retryAfterSeconds(H('120'), NOW), 120);
eq('zero is a real answer',       retryAfterSeconds(H('0'), NOW), 0);
eq('absent header -> null',       retryAfterSeconds(H(null), NOW), null);
eq('whitespace only -> null',     retryAfterSeconds(H('   '), NOW), null);
eq('garbage -> null',             retryAfterSeconds(H('soon'), NOW), null);
// null and 0 must stay distinguishable: null means "Zoho said nothing", 0 means
// "you may retry immediately". Collapsing them would invent a fact.
t('null is not 0',                retryAfterSeconds(H(null), NOW) !== 0);

eq('HTTP-date in the future',     retryAfterSeconds(H('Mon, 17 Aug 2026 11:32:00 GMT'), NOW), 120);
eq('HTTP-date in the past -> 0',  retryAfterSeconds(H('Mon, 17 Aug 2026 11:00:00 GMT'), NOW), 0);

// An absurd value must not park the dashboard for hours. The stale-cache fallback is
// good, so a wrong-but-large hint should never beat simply trying again later.
eq('a 24h hint is capped',        retryAfterSeconds(H('86400'), NOW), MAX_RETRY_AFTER);
eq('a far-future date is capped', retryAfterSeconds(H('Tue, 18 Aug 2026 11:30:00 GMT'), NOW), MAX_RETRY_AFTER);
t('the cap is 15 minutes',        MAX_RETRY_AFTER === 900);

// Independent signals: Zoho has been seen to send one without the other, so neither
// may be treated as a precondition for the other.
t('throttled body with no header', isRateLimited('THROTTLES') === true && retryAfterSeconds(H(null)) === null);
t('header with a clean body',      isRateLimited('{"tasks":[]}') === false && retryAfterSeconds(H('30'), NOW) === 30);

// ── E. Refresh failures are RECORDED, never swallowed ────────────────────────
console.log('\n=== E. A refresh failure names its reason ===');
// Before v27 this returned `data.access_token || null`, so a revoked refresh token was
// indistinguishable from a network blip — which is why the outage was undiagnosable.
const realFetch = globalThis.fetch;
const mockFetch = (body, status = 200) => {
  globalThis.fetch = async () => ({ status, json: async () => body });
};

mockFetch({ access_token: '1000.NEWTOKEN' });
t('a good refresh returns the token', await doRefresh('r', 'id', 'secret') === '1000.NEWTOKEN');
t('a good refresh clears the error record', lastRefreshError() === null);

// Zoho returns HTTP 200 with an {error} body for a revoked/invalid refresh token.
mockFetch({ error: 'invalid_code' });
t('a revoked token returns null', await doRefresh('r', 'id', 'secret') === null);
t('...and records invalid_code',  lastRefreshError() === 'invalid_code');

mockFetch({ error: 'invalid_client' });
await doRefresh('r', 'id', 'secret');
t('a bad client records invalid_client', lastRefreshError() === 'invalid_client');

globalThis.fetch = async () => { throw new Error('socket hang up'); };
t('a network error returns null', await doRefresh('r', 'id', 'secret') === null);
t('...and records network_error', lastRefreshError() === 'network_error');

t('no refresh token is refused before any call', await doRefresh('', 'id', 'secret') === null);
t('...and records no_refresh_token',             lastRefreshError() === 'no_refresh_token');
t('missing credentials are refused',  await doRefresh('r', '', '') === null);
t('...and records no_client_credentials', lastRefreshError() === 'no_client_credentials');

globalThis.fetch = realFetch;

// ── E. The swept owner shape — how a manager's reorder went silently missing ──
// The swept record spells its owners { z, e, n, w } (lib/swept-task.ts), NOT
// { email, name }. api/priority-order read them with matchOwner(), which knows only
// the Zoho spelling, so every owner resolved to null, the manager allow-set came out
// empty, and the whole drag payload was dropped behind a 200. These two assertions
// pin both halves: what the reader must accept, and why the other reader cannot.
console.log('\n=== E. Swept owner records are read by email, not by matchOwner ===');
const sweptRow = { id: '9', oe: 'megha.j@usaindiacfo.com', owners: [
  { z: '1', e: 'megha.j@usaindiacfo.com', n: 'Megha Jain', w: '' },
  { z: '2', e: 'shreya@usaindiacfo.com',  n: 'Shreya Jain', w: '' },
] };
eq('taskOwnerEmails reads owners[].e and oe', taskOwnerEmails(sweptRow).sort(),
   ['megha.j@usaindiacfo.com', 'megha.j@usaindiacfo.com', 'shreya@usaindiacfo.com']);
t('matchOwner cannot read a swept owner — it is the wrong spelling',
  matchOwner(sweptRow.owners[0]) === null);

// -- F. No $transaction anywhere -- the adapter rejects every one --------------
// PrismaNeonHttpAdapter.startTransaction() is `return Promise.reject(new Error(
// "Transactions are not supported in HTTP mode"))`. It is unconditional: not a
// capability probe, not a fallback to sequential statements. DATABASE_URL here is a
// plain postgres:// string, so that IS the runtime adapter, and any $transaction throws
// on its first call in production.
//
// This is a grep, and a grep is the right shape for it. lib/prisma.ts had the constraint
// written down in a comment and lib/leave.ts opened a transaction anyway -- the leave
// editor then answered 503 to every save, in BOTH stores, for as long as that stood. A
// comment cannot fail a build. This can.
console.log('\n=== F. Nothing calls $transaction (the HTTP adapter rejects them) ===');
{
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const offenders = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir)) {
      if (e === 'node_modules' || e === 'generated' || e === '.next' || e === '.git') continue;
      const full = join(dir, e);
      if (statSync(full).isDirectory()) { walk(full); continue; }
      if (!/\.(ts|tsx|mjs)$/.test(e)) continue;
      // lib/prisma.ts and this file NAME the banned call in order to explain the ban.
      if (/prisma\.ts$|test_server\.mjs$/.test(full)) continue;
      if (/\$transaction\s*\(/.test(readFileSync(full, 'utf8'))) offenders.push(full);
    }
  };
  for (const d of ['lib', 'app', 'tools', 'components']) walk(d);
  eq('no source file opens a $transaction', offenders, []);
}

// -- G. Nor updateMany / createMany -- Prisma compiles both to a transaction -----
// Same adapter limit, second discovery. The $transaction grep above only catches the call
// written by hand; Prisma reaches for one BY ITSELF whenever it cannot express an operation
// as a single statement. Verified against the live database on 26 Aug 2026:
//
//   create, update (by unique), upsert (with a NON-EMPTY update), deleteMany,
//   findMany/findFirst/count/groupBy, $executeRaw   -> fine
//   updateMany, createMany, upsert with `update: {}` -> "Transactions are not supported"
//
// This cost the first live integrity pass, and it had ALREADY cost the leave editor: lib/leave.ts
// called createMany, so writeLeave failed on its first statement and nothing could be saved.
// A comment could not stop that. This can.
//
// The replacements: a set UPDATE becomes $executeRaw (one statement, scoping unchanged), an
// insert-or-ignore becomes upsert with a harmless non-empty update, and a bulk insert becomes a
// create per row.
console.log('\n=== G. No updateMany / createMany / empty-update upsert ===');
{
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const bad = [];
  const walk2 = (dir) => {
    for (const e of readdirSync(dir)) {
      if (e === 'node_modules' || e === 'generated' || e === '.next' || e === '.git') continue;
      const full = join(dir, e);
      if (statSync(full).isDirectory()) { walk2(full); continue; }
      if (!/\.(ts|tsx)$/.test(e)) continue;
      // Comments are stripped first. The whole point of these files is that they EXPLAIN the
      // ban, so a grep over raw text flags its own reasoning and the check cries wolf.
      const lines = readFileSync(full, 'utf8').split('\n')
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l));
      const src = lines.join('\n');
      if (/\.(updateMany|createMany)\s*\(/.test(src)) bad.push(`${full} (updateMany/createMany)`);
      if (/update:\s*\{\s*\}/.test(src)) bad.push(`${full} (upsert with empty update)`);
    }
  };
  for (const d of ['lib', 'app', 'components']) walk2(d);
  eq('no source file uses a shape that needs a transaction', bad, []);
}
{
  const _unused = 0;
}

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
