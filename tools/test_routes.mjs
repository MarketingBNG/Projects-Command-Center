// THE AUTHORISATION REFUSALS, EXECUTED.
//
// Every other suite here tests a pure function. This one imports real route handlers from
// app/api/**/route.ts, hands them a real NextRequest, and asserts on the real Response —
// so the gates that decide who may read a client's task and who may write to Zoho are
// verified by RUNNING them rather than by reading them. That gap is what the audit called
// out: 898 assertions, and not one reached a route.
//
// HOW IT RUNS. tools/alias-loader.mjs resolves the '@/' alias and, with BNG_TEST_STUBS=1,
// swaps ONE module: lib/auth.ts, whose module-scope next-auth GoogleProvider cannot be
// constructed under Node's CJS interop and which is the session seam a test must control
// anyway. Everything else is the production module — the roster in lib/roles.ts, the scope
// rules in lib/task-scope.ts and lib/scorecard-scope.ts, canWrite, isFullAccess. So when a
// test below says a manager is refused, the refusal was computed by the code that ships.
//
// WHAT IS DELIBERATELY NOT ASSERTED. There is no Redis, Postgres or Zoho in this process.
// Every route here is therefore exercised only as far as its GUARD — which is the point:
// the assertions are about who gets 401/403 and who gets past, never about the payload a
// permitted caller would receive. Where a permitted caller falls through to a missing
// backend, the test says so explicitly rather than pretending the route succeeded.

import { NextRequest } from 'next/server';
import { __setSession } from '@/lib/auth';
import { ALL_ROSTER } from '@/lib/roles';

let pass = 0, fail = 0;
const t = (d, cond) => { if (cond) { pass++; console.log(`  PASS  ${d}`); } else { fail++; console.log(`  FAIL  ${d}`); } };
const eq = (d, got, want) => t(`${d}  (${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want));

// ── Identities, taken from the REAL roster ───────────────────────────────────
// A made-up address would be refused for the wrong reason: the routes look the caller up
// in lib/roles.ts. Picking them out by role keeps this working when the roster changes.
const pick = (role) => {
  const e = ALL_ROSTER.find((r) => r.role === role);
  if (!e) throw new Error(`no ${role} on the roster — this suite needs one`);
  return { email: e.email, name: e.name, role: e.role, team: e.team || '', can_see: e.can_see || [] };
};
const PARTNER = pick('partner');
const MEMBER = pick('member');
const MANAGER = pick('manager');

const as = (who) => __setSession(who);
const anon = () => __setSession(null);

const req = (url, init = {}) => new NextRequest(new Request(url, init));
const body = async (res) => { try { return await res.json(); } catch { return null; } };

// ── A. Anonymous callers ─────────────────────────────────────────────────────
console.log('=== A. No session: every route refuses, and none leaks its reason ===');
{
  const { GET: order } = await import('@/app/api/priority-order/route.ts');
  const { GET: requests } = await import('@/app/api/task-request/route.ts');
  const { GET: meta } = await import('@/app/api/projects/meta/route.ts');
  const { GET: roster } = await import('@/app/api/roster-tasks/route.ts');

  anon();
  for (const [name, handler, url] of [
    ['priority-order', order, 'https://x.test/api/priority-order'],
    ['task-request', requests, 'https://x.test/api/task-request'],
    ['projects/meta', meta, 'https://x.test/api/projects/meta'],
    ['roster-tasks', roster, 'https://x.test/api/roster-tasks?open=1'],
  ]) {
    const res = await handler(req(url));
    eq(`${name} GET refuses an anonymous caller`, res.status, 401);
    const b = await body(res);
    eq(`${name} says SESSION_EXPIRED and nothing more`, b?.error, 'SESSION_EXPIRED');
  }
}

// ── B. A session with no role is not a session ───────────────────────────────
console.log('=== B. Removed from the roster: the JWT still exists, the access does not ===');
{
  const { GET: order } = await import('@/app/api/priority-order/route.ts');
  // This is the mechanism behind "deleting a line in lib/roles.ts is the revocation": the
  // jwt callback nulls the role, and getSession() refuses a role-less session. The stub
  // reproduces that rule, so what is being checked here is that the ROUTE relies on it
  // rather than gating on the email alone — which is how read paths leaked for up to 8h.
  as({ email: PARTNER.email, name: PARTNER.name, role: null, team: '', can_see: [] });
  const res = await order(req('https://x.test/api/priority-order'));
  eq('a role-less session is refused even with a valid email', res.status, 401);
}

// ── C. Write guards: the shared priority order ───────────────────────────────
console.log('=== C. priority-order POST: members cannot set the shared order ===');
{
  const { POST } = await import('@/app/api/priority-order/route.ts');
  const post = (b) => req('https://x.test/api/priority-order', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b),
  });

  as(MEMBER);
  const refused = await POST(post({ set: { '123': 1 } }));
  eq('a member is refused', refused.status, 403);
  eq('and told why', (await body(refused))?.error, 'FORBIDDEN');

  anon();
  eq('an anonymous caller is refused first', (await POST(post({ set: {} }))).status, 401);

  // A partner passes the ROLE gate. It then fails on validation, not permission — which is
  // the distinction worth pinning: 400 proves the guard let it through.
  as(PARTNER);
  const bad = await POST(post({ nope: true }));
  eq('a partner gets past the role gate (400 = validation, not 403)', bad.status, 400);
  eq('and the complaint is about the body', (await body(bad))?.error, 'BAD_BODY');
}

// ── D. Task requests: who may triage ─────────────────────────────────────────
console.log('=== D. task-request: members submit, they do not triage ===');
{
  const { GET, DELETE } = await import('@/app/api/task-request/route.ts');

  // A member gets an EMPTY LIST, not a 403 — deliberately, so their UI renders an absent
  // panel rather than a broken one. Worth a test precisely because it looks like a hole.
  as(MEMBER);
  const list = await GET();
  eq('a member gets 200 with an empty queue, not an error', list.status, 200);
  eq('and the queue is empty', (await body(list))?.requests, []);

  const del = await DELETE(req('https://x.test/api/task-request?id=abc', { method: 'DELETE' }));
  eq('a member cannot resolve a request', del.status, 403);

  anon();
  eq('an anonymous caller cannot resolve one either', (await DELETE(
    req('https://x.test/api/task-request?id=abc', { method: 'DELETE' }))).status, 401);
}

// ── E. The leave list: partner/controller only ───────────────────────────────
console.log('=== E. timelogs/leave: only a partner or controller may edit it ===');
{
  const { GET, POST } = await import('@/app/api/timelogs/leave/route.ts');

  as(MEMBER);
  eq('a member cannot read the leave list', (await GET()).status, 403);
  as(MANAGER);
  eq('a manager cannot read it either', (await GET()).status, 403);
  anon();
  eq('anonymous is refused', (await GET()).status, 401);

  as(MEMBER);
  const w = await POST(req('https://x.test/api/timelogs/leave', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"leave":[]}',
  }));
  eq('a member cannot write it', w.status, 403);
  eq('and the message names the required role', /partner or controller/i.test(
    (await body(w))?.message || ''), true);
}

// ── F. The urgent flag: full access only ─────────────────────────────────────
console.log('=== F. task/[id]/priority PATCH: the urgent flag is partner-only ===');
{
  const { PATCH } = await import('@/app/api/task/[id]/priority/route.ts');
  const call = (id) => PATCH(
    req(`https://x.test/api/task/${id}/priority?project=999`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priority: 'high' }),
    }),
    { params: Promise.resolve({ id }) },
  );

  anon();
  eq('anonymous cannot flag a task', (await call('123')).status, 401);
  as(MEMBER);
  eq('a member cannot flag a task', (await call('123')).status, 403);
  as(MANAGER);
  eq('a manager cannot flag a task either', (await call('123')).status, 403);
}

// ── G. The Cliq announcement ─────────────────────────────────────────────────
console.log('=== G. notify/urgent: announcing must not be easier than doing ===');
{
  const { POST } = await import('@/app/api/notify/urgent/route.ts');
  const call = () => POST(req('https://x.test/api/notify/urgent', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskName: 'x', urgent: true }),
  }));

  anon();
  eq('anonymous cannot post to the firm channel', (await call()).status, 401);
  // The gate that was missing once: this was session-only, so a read-only member could
  // post arbitrary text into the firm's Cliq channel under their own verified name.
  as(MEMBER);
  const m = await call();
  eq('a member cannot post to the firm channel', m.status, 403);
  eq('and it is a permission refusal', (await body(m))?.error, 'FORBIDDEN');
}

// ── H. The Zoho proxy: reads, writes, and the reassign kill switch ───────────
console.log('=== H. The Zoho proxy: the guards that stand in front of a tasks.ALL token ===');
{
  const { GET, POST } = await import('@/app/api/zoho/[...path]/route.ts');
  const path = ['portal', 'p1', 'projects', '555', 'tasks'];
  const ctx = (p) => ({ params: Promise.resolve({ path: p }) });
  const url = (p, q = '') => `https://x.test/api/zoho/${p.join('/')}${q}`;

  anon();
  const a = await GET(req(url(path)), ctx(path));
  eq('anonymous cannot reach Zoho at all', a.status, 401);

  // A project task LIST is partner-only: the raw Zoho response is not owner-filtered, and
  // 76% of tasks here are co-owned, so it leaks cross-team work even for a project the
  // caller legitimately works in.
  as(MEMBER);
  const listPath = ['portal', 'p1', 'projects', '555', 'tasks'];
  const l = await GET(req(url(listPath)), ctx(listPath));
  eq('a member cannot enumerate a project task list', l.status, 403);
  eq('and is pointed at their own board instead', /partner-only/i.test(
    (await body(l))?.message || ''), true);

  // Members are read-only against Zoho whatever the client thinks its role is: the proxy
  // token is scoped ZohoProjects.tasks.ALL, so this is the only thing standing between a
  // tampered client and a real write.
  const writePath = ['portal', 'p1', 'projects', '555', 'tasks', '777'];
  const w = await POST(req(url(writePath), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'percent_complete=50',
  }), ctx(writePath));
  eq('a member cannot write to Zoho', w.status, 403);
  eq('and the message names the required role', /manager role or above/i.test(
    (await body(w))?.message || ''), true);

  // THE REASSIGN KILL SWITCH, at the server. person_responsible REPLACES the owner set, so
  // one reassign silently strips every other owner from a co-owned client engagement. A
  // partner is refused this too — the guard is about the semantics, not the role.
  as(PARTNER);
  const reassign = await POST(req(url(writePath), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'person_responsible=12345',
  }), ctx(writePath));
  eq('even a partner cannot reassign an owner', reassign.status, 409);
  // Read ONCE: a Response body is a stream, and a second .json() on the same response
  // resolves to null rather than the payload.
  const rb = await body(reassign);
  eq('and the refusal is the kill switch', rb?.error, 'REASSIGN_DISABLED');
  eq('which explains the co-ownership reason', /more than one owner/i.test(rb?.message || ''), true);
}

// ── I. The sweep trigger ─────────────────────────────────────────────────────
console.log('=== I. roster-tasks?sweep=1: building the index is privileged ===');
{
  const { GET } = await import('@/app/api/roster-tasks/route.ts');

  // Not a write, but it spends the whole firm's Zoho rate budget — so an unprivileged
  // caller looping it could hold every colleague's board at "0 tasks".
  as(MEMBER);
  const m = await GET(req('https://x.test/api/roster-tasks?sweep=1'));
  eq('a member cannot trigger a sweep', m.status, 403);
  as(MANAGER);
  eq('a manager cannot trigger a sweep', (await GET(
    req('https://x.test/api/roster-tasks?sweep=1'))).status, 403);
  as(MEMBER);
  eq('nor a restart', (await GET(
    req('https://x.test/api/roster-tasks?restart=1'))).status, 403);

  // Reading the cached snapshot stays open to every roster user. With no Redis in this
  // process there is no snapshot, so the honest answer is 503 "no sweep has completed" —
  // which still proves the read gate let a member through, since a refusal would be 403.
  const read = await GET(req('https://x.test/api/roster-tasks?open=1'));
  eq('a member MAY read the snapshot (503 = no store here, not a refusal)', read.status, 503);
}

// ── J. A scorecard is not team-visible ──────────────────────────────────────
console.log('=== J. scorecard: visible to that person and their manager, nobody else ===');
{
  const { GET } = await import('@/app/api/scorecard/route.ts');
  const other = ALL_ROSTER.find((r) => r.role === 'member' && r.email !== MEMBER.email);

  anon();
  eq('anonymous cannot read a scorecard', (await GET(
    req('https://x.test/api/scorecard'))).status, 401);

  if (other) {
    // WHAT THIS CAN AND CANNOT ASSERT. canReadScorecard is the rule, and it sits BEHIND the
    // caller resolution — which needs a database this process does not have — so the route
    // answers 503 before it reaches the scope check. The rule itself is covered by
    // execution in test_scorecard_gate.mjs (26 assertions); what is worth pinning HERE is
    // the property that survives a missing backend: a peer's scorecard never comes back 200.
    // Asserting 403 would be asserting the test environment, not the app.
    as(MEMBER);
    const res = await GET(req(`https://x.test/api/scorecard?email=${encodeURIComponent(other.email)}`));
    t(`a member never gets 200 for a peer's scorecard  (got ${res.status})`, res.status !== 200);
  } else {
    console.log('  SKIP  no second member on the roster to test peer access against');
  }
}

// ── K. Explaining a flag is self-only ────────────────────────────────────────
console.log('=== K. integrity/reason: nobody files an explanation on your behalf ===');
{
  const { GET, POST } = await import('@/app/api/integrity/reason/route.ts');

  anon();
  eq('anonymous cannot read pending flags', (await GET()).status, 401);
  eq('anonymous cannot file a reason', (await POST(req('https://x.test/api/integrity/reason', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eventId: 'x', reasonCode: 'client_delay' }),
  }))).status, 401);
}

// ── L. The integrity pass ────────────────────────────────────────────────────
console.log('=== L. integrity-sweep: only a partner or the scheduled job writes the marks ===');
{
  const { GET } = await import('@/app/api/integrity-sweep/route.ts');
  const saved = process.env.CRON_SECRET;
  process.env.CRON_SECRET = '';

  // No database in this process, so the route answers 503 before it reaches the role gate.
  // That is stated rather than worked around: what CAN be asserted here is that an
  // unprivileged caller never gets a 200, which is the property that matters.
  as(MEMBER);
  const m = await GET(req('https://x.test/api/integrity-sweep'));
  t(`a member never gets 200 from the integrity pass  (got ${m.status})`, m.status !== 200);
  anon();
  const a = await GET(req('https://x.test/api/integrity-sweep'));
  t(`anonymous never gets 200 from the integrity pass  (got ${a.status})`, a.status !== 200);

  if (saved === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = saved;
}

// ── M. Health tells an anonymous caller nothing useful ───────────────────────
console.log('=== M. health: the config inventory needs the monitoring key ===');
{
  const { GET } = await import('@/app/api/health/route.ts');
  const saved = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'test-monitor-key';

  anon();
  const open = await GET(req('https://x.test/api/health'));
  const ob = await body(open);
  t('an anonymous caller gets no checks object', ob?.checks === undefined);
  t('and no verdict naming the fault', ob?.verdict === undefined);
  t('but still gets a status', typeof ob?.status === 'string');

  const keyed = await GET(req('https://x.test/api/health', {
    headers: { Authorization: 'Bearer test-monitor-key' },
  }));
  const kb = await body(keyed);
  t('the keyed caller gets the checks object', !!kb?.checks);
  t('and the full verdict', typeof kb?.verdict === 'string');
  // The 503-on-stale contract is the whole reason this endpoint exists, and it must be
  // identical for both — a monitor that only goes red for authenticated callers is useless.
  eq('both callers get the same status code', open.status, keyed.status);

  if (saved === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = saved;
}

// ── S. /api/warm: the trigger has one key and no session path ────────────
console.log('=== S. warm: the external-scheduler trigger accepts the key and nothing else ===');
{
  const { GET } = await import('@/app/api/warm/route.ts');
  const saved = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'test-trigger-secret';

  // The point of this endpoint is that it answers in milliseconds, so an external cron
  // with a 30s ceiling records a success rather than a timeout — but the thing worth a
  // test is the GATE, since a trigger anyone can call is a trigger anyone can use to
  // spend the firm's Zoho budget. There is no session path here at all, which is what the
  // second assertion is for: a signed-in partner is refused exactly like an anonymous
  // caller, because being signed in is not how this door opens.
  anon();
  eq('warm refuses an anonymous caller', (await GET(req('https://x.test/api/warm'))).status, 401);

  as(PARTNER);
  eq('warm refuses even a partner session — key only', (await GET(req('https://x.test/api/warm'))).status, 401);

  anon();
  eq('warm refuses a wrong key', (await GET(req('https://x.test/api/warm', {
    headers: { authorization: 'Bearer not-the-secret' } }))).status, 401);

  // THE ACCEPT PATH IS NOT ASSERTED HERE, and the reason is worth writing down rather
  // than leaving as a gap someone fills in badly later. A keyed call schedules an
  // after() callback that fetches the sweep endpoint, and after() runs in this process,
  // so the assertion would send a real request to a made-up host and drag an unrelated
  // subsystem's failure into a suite about authorisation. Verified against the running
  // app instead — HTTP 202 {"ok":true,"dispatched":true} in 149ms — which is also the
  // only place the latency claim can honestly be measured.

  // An unset secret must refuse everyone rather than admit everyone. isKeyedCaller
  // returns false on an empty secret; this proves the route leans on that rather than
  // comparing against '' and letting a bare "Bearer " through.
  delete process.env.CRON_SECRET;
  eq('with no CRON_SECRET set, nobody is keyed', (await GET(req('https://x.test/api/warm', {
    headers: { authorization: 'Bearer ' } }))).status, 401);

  if (saved === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = saved;
}


console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
