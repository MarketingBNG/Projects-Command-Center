// The HTTP-layer guards: conditional GET, the shared-key check, and the cross-site
// refusal. Plus the wiring assertions that keep them attached to the routes.
//
// WHY THIS SUITE EXISTS. Every other suite here tests a pure function from lib/, and the
// audit that produced these changes found that not one of the 898 assertions invoked a
// route handler or rendered a component — so every authorisation gate in the app was
// verified by READING it. Three of the fixes are new security primitives, and shipping
// them with the same "verified by reading" status would have repeated the mistake.
//
// WHAT IS AND IS NOT COVERED, stated rather than implied:
//   * COVERED, by execution: etagOf / matchesEtag / conditional, isKeyedCaller and
//     crossSiteRefusal. These are the real functions the middleware and the routes call.
//   * COVERED, statically: that each mutating route actually calls the rate limiter and
//     that no route still accepts the retired x-cron-key header. A static check is a weak
//     proof of behaviour but a STRONG proof against the failure that actually happens
//     here — the tenth route written without the guard.
//   * NOT COVERED: the route handlers themselves. app/api/**/route.ts cannot be imported
//     by plain Node: lib/auth.ts does `import GoogleProvider from 'next-auth/providers/
//     google'`, and under Node's CJS interop that default is a namespace object, so the
//     module throws "GoogleProvider is not a function" at import time. Making it work
//     needs a runner with module mocking (vitest or similar), which is a larger change
//     than the audit fixes and is called out as its own piece of work rather than
//     smuggled in here.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { conditional, etagOf, isKeyedCaller, matchesEtag } from '@/lib/http';
import { crossSiteRefusal } from '@/lib/origin';
import { BUDGETS, rateLimit } from '@/lib/ratelimit';

let pass = 0, fail = 0;
const t = (d, cond) => { if (cond) { pass++; console.log(`  PASS  ${d}`); } else { fail++; console.log(`  FAIL  ${d}`); } };
const eq = (d, got, want) => t(`${d}  (${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want));

const ROOT = path.resolve(import.meta.dirname, '..');
const req = (url, init = {}) => new Request(url, init);

// ── A. ETag ──────────────────────────────────────────────────────────────────
console.log('=== A. The validator is derived from the bytes, not from a build stamp ===');
{
  const a = JSON.stringify({ tasks: [1, 2, 3] });
  const b = JSON.stringify({ tasks: [1, 2, 4] });

  t('same body -> same tag', etagOf(a) === etagOf(a));
  t('different body -> different tag', etagOf(a) !== etagOf(b));
  t('tag is quoted (a strong validator)', /^"[A-Za-z0-9_-]+"$/.test(etagOf(a)));

  // THE ONE THAT MATTERS. /api/projects/meta scopes its body per caller, so a member and
  // a partner receive different documents from the same cache entry. Hashing the response
  // is what makes a shared validator impossible; if this ever passes, one caller's 304
  // could be answered against another's copy.
  const memberView = JSON.stringify({ meta: { 1: 'a' } });
  const partnerView = JSON.stringify({ meta: { 1: 'a', 2: 'b' } });
  t('a scoped body cannot share a tag with a wider one', etagOf(memberView) !== etagOf(partnerView));

  // ?open=1 re-serialises a filtered array and must not collide with the full payload.
  const full = JSON.stringify({ tasks: [{ closed: true }, { closed: false }] });
  const open = JSON.stringify({ tasks: [{ closed: false }], filtered: 'open' });
  t('filtered and unfiltered payloads get different tags', etagOf(full) !== etagOf(open));
}

console.log('=== B. If-None-Match is parsed as a list, not string-compared ===');
{
  const tag = etagOf('body');
  const other = etagOf('different');
  const withHeader = (v) => matchesEtag(req('https://x.test/a', { headers: { 'If-None-Match': v } }), tag);

  t('no header -> no match', matchesEtag(req('https://x.test/a'), tag) === false);
  t('exact tag matches', withHeader(tag) === true);
  t('a different tag does not match', withHeader(other) === false);
  // A client or proxy sending several cached tags is the case a naive === would miss,
  // silently disabling the whole mechanism.
  t('tag present in a LIST matches', withHeader(`${other}, ${tag}`) === true);
  t('tag absent from a list does not match', withHeader(`${other}, ${etagOf('third')}`) === false);
  t('list with spaces matches', withHeader(`  ${tag}  ,  ${other}  `) === true);
  // A strong tag echoed back weakly must still match — RFC 9110 says compare weakly here.
  t('weak echo of a strong tag matches', withHeader(`W/${tag}`) === true);
  t('the * wildcard matches', withHeader('*') === true);
}

console.log('=== C. conditional() answers 304 with no body, 200 with a validator ===');
{
  const body = JSON.stringify({ tasks: [1, 2, 3] });
  const tag = etagOf(body);

  const fresh = conditional(req('https://x.test/api/roster-tasks'), body, { 'X-Cache': 'HIT' });
  eq('cold caller gets 200', fresh.status, 200);
  eq('200 carries the tag', fresh.headers.get('etag'), tag);
  eq('200 keeps the extra headers', fresh.headers.get('x-cache'), 'HIT');
  eq('200 is JSON', fresh.headers.get('content-type'), 'application/json');
  // private, because these bodies are per-caller; no-cache rather than no-store, or the
  // browser may not store the copy the ETag exists to revalidate.
  t('200 is private and revalidated', /private/.test(fresh.headers.get('cache-control')) && /no-cache/.test(fresh.headers.get('cache-control')));

  const known = conditional(
    req('https://x.test/api/roster-tasks', { headers: { 'If-None-Match': tag } }), body);
  eq('caller holding the tag gets 304', known.status, 304);
  eq('304 repeats the tag', known.headers.get('etag'), tag);
  // The saving IS the empty body: 1.36 MB per poll, ~960 polls per session.
  t('304 has no body', known.body === null);

  const stale = conditional(
    req('https://x.test/api/roster-tasks', { headers: { 'If-None-Match': etagOf('old') } }), body);
  eq('caller holding an old tag gets the new body', stale.status, 200);
}

// ── D. The shared key ────────────────────────────────────────────────────────
console.log('=== D. isKeyedCaller: constant-time, Authorization only, closed by default ===');
{
  const saved = process.env.CRON_SECRET;

  process.env.CRON_SECRET = '';
  t('no secret configured -> nobody is keyed', isKeyedCaller(req('https://x.test/a', {
    headers: { Authorization: 'Bearer ' } })) === false);
  // The important half of that: an unset variable must not become an open door.
  t('no secret + no header -> not keyed', isKeyedCaller(req('https://x.test/a')) === false);

  process.env.CRON_SECRET = 's3cret-value';
  t('correct Bearer token is keyed', isKeyedCaller(req('https://x.test/a', {
    headers: { Authorization: 'Bearer s3cret-value' } })) === true);
  t('surrounding whitespace is tolerated', isKeyedCaller(req('https://x.test/a', {
    headers: { Authorization: '  Bearer s3cret-value  ' } })) === true);
  t('wrong token is refused', isKeyedCaller(req('https://x.test/a', {
    headers: { Authorization: 'Bearer wrong-value1' } })) === false);
  t('a prefix of the token is refused', isKeyedCaller(req('https://x.test/a', {
    headers: { Authorization: 'Bearer s3cret-valu' } })) === false);
  t('the bare secret without the scheme is refused', isKeyedCaller(req('https://x.test/a', {
    headers: { Authorization: 's3cret-value' } })) === false);
  t('no header is refused', isKeyedCaller(req('https://x.test/a')) === false);
  // The retired header. It carried the same secret and a bare header is far more likely
  // to be captured in a proxy log than an Authorization one.
  t('x-cron-key is no longer accepted', isKeyedCaller(req('https://x.test/a', {
    headers: { 'x-cron-key': 's3cret-value' } })) === false);

  if (saved === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = saved;
}

// ── E. Cross-site writes ─────────────────────────────────────────────────────
console.log('=== E. crossSiteRefusal: state changes must come from our own origin ===');
{
  const at = (method, origin) => crossSiteRefusal(req('https://board.test/api/timer', {
    method,
    ...(origin ? { headers: { Origin: origin } } : {}),
    ...(method === 'GET' || method === 'HEAD' ? {} : { body: '{}' }),
  }));

  t('GET is never refused', at('GET', 'https://evil.test') === null);
  t('HEAD is never refused', at('HEAD', 'https://evil.test') === null);
  t('same-origin POST passes', at('POST', 'https://board.test') === null);
  // An absent Origin is a non-browser caller: curl, the CI runner, the sweep's own
  // self-continuation hop. A browser always sends it on a cross-origin write, so allowing
  // the absent case costs nothing and keeps the recovery paths working.
  t('POST with no Origin passes', at('POST', null) === null);

  for (const [label, origin] of [
    ['a different host', 'https://evil.test'],
    ['the same host on another scheme', 'http://board.test'],
    ['the same host on another port', 'https://board.test:8443'],
    ['a subdomain', 'https://sub.board.test'],
    ['an unparseable Origin', 'not-a-url'],
  ]) {
    const r = at('POST', origin);
    t(`cross-site POST refused: ${label}`, r !== null && r.status === 403);
  }

  for (const m of ['PUT', 'PATCH', 'DELETE']) {
    const r = at(m, 'https://evil.test');
    t(`cross-site ${m} refused`, r !== null && r.status === 403);
  }

  // Behind a TLS-terminating proxy the app sees http:// while the browser sends https://.
  // The public origin from NEXTAUTH_URL is accepted; nothing else widens.
  {
    const saved = process.env.NEXTAUTH_URL;
    process.env.NEXTAUTH_URL = 'https://board.test';
    const behind = (origin) => crossSiteRefusal(req('http://board.test/api/timer', {
      method: 'POST', headers: { Origin: origin }, body: '{}',
    }));
    t('behind a proxy: the public https origin passes', behind('https://board.test') === null);
    t('behind a proxy: another host is still refused', behind('https://evil.test')?.status === 403);
    if (saved === undefined) delete process.env.NEXTAUTH_URL; else process.env.NEXTAUTH_URL = saved;
  }

  // 'null' is what a sandboxed iframe or a data: document sends. It is not our origin.
  const opaque = at('POST', 'null');
  t('an opaque "null" Origin is refused', opaque !== null && opaque.status === 403);
}

// ── F. Rate-limit budgets ────────────────────────────────────────────────────
console.log('=== F. Rate limiting fails open and every budget is sane ===');
{
  // No Redis configured in a test process, which is the fail-open path: a limiter that
  // refuses real work when the cache is down has turned a cache outage into an outage.
  const r = await rateLimit('zohoWrite', 'someone@usaindiacfo.com');
  t('no store -> the caller proceeds', r === null);

  const names = Object.keys(BUDGETS);
  t('there is at least one budget per protected surface', names.length >= 7);
  for (const n of names) {
    const b = BUDGETS[n];
    t(`${n}: limit is a positive integer`, Number.isInteger(b.limit) && b.limit > 0);
    t(`${n}: window is a positive integer`, Number.isInteger(b.windowSec) && b.windowSec > 0);
    // A limit a real person can reach by hand is a bug report, not a guard. The bulk
    // reschedule writes sequentially and can legitimately run twenty-plus in a burst.
    t(`${n}: limit clears ordinary human use`, b.limit >= 20);
  }
  // The outbound Cliq webhook is the one path that leaves the building, so it should not
  // be the loosest budget in the set.
  t('the outbound notify budget is no looser than the Zoho write budget',
    BUDGETS.notify.limit <= BUDGETS.zohoWrite.limit);
}

// ── G. Wiring ────────────────────────────────────────────────────────────────
// Static, and honest about it: this proves the guard is ATTACHED, not that it behaves.
// It is aimed squarely at the failure that actually recurs — a new mutating route written
// without the limiter, or the retired header creeping back.
console.log('=== G. Every mutating route is wired to the guards ===');
{
  const routes = [];
  (function walk(dir) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name === 'route.ts') routes.push(full);
    }
  })(path.join(ROOT, 'app', 'api'));

  t('the route scan found the API surface', routes.length >= 18);

  const MUTATES = /export\s+(async\s+)?(function|const)\s+(POST|PUT|PATCH|DELETE)\b/;
  let checked = 0;
  for (const file of routes) {
    const src = readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');

    // NextAuth's own handler is exempt: it re-exports the library's POST and has no body
    // of its own to guard. The middleware still covers it for cross-site writes.
    const isNextAuth = rel.includes('[...nextauth]');
    // The Zoho proxy exports its verbs by assignment (export const POST = proxy), which
    // the pattern above catches, so it is checked like the rest.
    if (MUTATES.test(src) && !isNextAuth) {
      checked++;
      t(`${rel} rate-limits its writes`, /rateLimit\(/.test(src));
    }
    t(`${rel} does not accept the retired x-cron-key`, !/headers\.get\(['"]x-cron-key/.test(src));
  }
  t('all nine mutating routes were checked', checked === 9);

  // The Origin guard is applied once, in middleware, precisely so a new route cannot be
  // written without it. If the matcher stops covering /api, that protection is gone for
  // every route at once and nothing else in this suite would notice.
  const mw = path.join(ROOT, 'middleware.ts');
  t('middleware.ts exists', existsSync(mw));
  const mwSrc = readFileSync(mw, 'utf8');
  t('middleware calls the cross-site guard', /crossSiteRefusal\(/.test(mwSrc));
  t('the middleware matcher covers /api', /matcher:\s*'\/api\/:path\*'/.test(mwSrc));

  // The health endpoint has no session gate by design, so the key check is the only thing
  // standing between an anonymous caller and the deployment's configuration inventory.
  const health = readFileSync(path.join(ROOT, 'app', 'api', 'health', 'route.ts'), 'utf8');
  t('health gates its detail on the shared key', /isKeyedCaller\(request\)/.test(health));
  t('health still answers 503 when not ok', /status:\s*ok\s*\?\s*200\s*:\s*503/.test(health));

  // The three read-modify-write paths the audit found. Each reads a JSON document from
  // one Redis key, mutates it and writes it all back, so an unlocked write is a silent
  // lost update.
  for (const rel of ['app/api/task-request/route.ts', 'app/api/priority-order/route.ts']) {
    const src = readFileSync(path.join(ROOT, rel), 'utf8');
    t(`${rel} takes the lock around its read-modify-write`, /withKvLock\(/.test(src));
  }
}

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
