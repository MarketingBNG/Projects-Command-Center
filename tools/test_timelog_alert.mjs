// Guards the no-log alert.
//
// This feature NAMES PEOPLE as not having logged time. That makes its failure mode
// asymmetric: a missed alert is a nuisance, a false alert is an accusation. Every
// test below exists because one specific wrong version of this feature was possible:
//
//   - the first live sweep asked for a WIDER window and got OLDER rows back, which
//     reported all 17 people as having logged nothing. Hence: never render an
//     incomplete sweep.
//   - members must not see a roster list. A nudge is personal; a list is oversight.
//   - "0 hours", "not on the roster", and "has no Zoho account" are three different
//     states. Merging any two of them produces a false accusation.
//   - the claim must stay at what the data supports. Zoho having no rows for someone
//     is not evidence they did not work — leave, holidays and part-time are invisible.
//
// Before the Next.js migration this string-extracted timelogAlertHtml() out of
// public/index.html and asserted regexes against the HTML it returned. The decision
// is now a pure model (lib/timelog.ts) and the HTML is a component, so these assert
// against the model plus its flattened copy — which is what the rules were ever about.
import { buildTimelogAlert, timelogAlertText } from '../lib/timelog.ts';

const build = (status, email, full) => buildTimelogAlert(status, email, full);
const render = (status, email, full) => timelogAlertText(build(status, email, full));

let pass = 0, fail = 0;
const t = (d, cond) => { if (cond) { pass++; console.log(`  PASS  ${d}`); } else { fail++; console.log(`  FAIL  ${d}`); } };

const WINDOW = { from: '2026-08-09', to: '2026-08-15', days: 7 };
const STATUS = {
  complete: true, window: WINDOW, builtAt: '2026-08-15T04:00:00.000Z',
  roster: [
    { name: 'Dimple',          email: 'dimple@usaindiacfo.com',  hours: 36.1, logged: true,  canLogTime: true },
    { name: 'Megha Jain',      email: 'megha.j@usaindiacfo.com', hours: 5.3,  logged: true,  canLogTime: true },
    { name: 'Krishna Hasnani', email: 'krishna@usaindiacfo.com', hours: 0,    logged: false, canLogTime: true },
    { name: 'Shweta Ramani',   email: 'shweta@usaindiacfo.com',  hours: 0,    logged: false, canLogTime: true },
  ],
  notAssessed: [],
};

console.log('=== A. An incomplete sweep renders NOTHING ===');
// The whole point. A truncated read under-reports hours, and under-reported hours
// become "did not log" — the exact false accusation this feature must never make.
t('complete:false -> empty for a member',  render({ ...STATUS, complete: false }, 'krishna@usaindiacfo.com', false) === '');
t('complete:false -> empty for a partner', render({ ...STATUS, complete: false }, 'akshay@usaindiacfo.com', true) === '');
t('null status -> empty',                  render(null, 'akshay@usaindiacfo.com', true) === '');
t('missing roster array -> empty',         render({ complete: true, window: WINDOW }, 'akshay@usaindiacfo.com', true) === '');

console.log('\n=== B. Every user sees their OWN warning ===');
const krishna = render(STATUS, 'krishna@usaindiacfo.com', false);
t('states what is actually known',      /No time entries found for you/.test(krishna));
t('does NOT claim they did not work',   !/did not work|didn't work/i.test(krishna));
t('states the literal date range',      krishna.includes('2026-08-09') && krishna.includes('2026-08-15'));
t('never says the vague "this week"',   !/this week/.test(krishna));
t('points at Zoho, not the board',      /Zoho Projects/.test(krishna));
t('acknowledges leave / other systems', /on leave/.test(krishna));
t('offers a way to correct it',         /recheck/i.test(krishna));
t('shows when it was checked',          /Checked at/.test(krishna));

console.log('\n=== C. A member NEVER sees the roster ===');
t('no colleague named to a member', !/Shweta/.test(krishna));
t('no roster header for a member',  !/No Zoho time entries found —/.test(krishna));
// Structural form of the same rule: a member's model must carry no roster block at all.
t('member model has no roster block', build(STATUS, 'krishna@usaindiacfo.com', false).missing === null);

console.log('\n=== D. Someone who DID log sees nothing at all ===');
t('Dimple 36.1h -> empty', render(STATUS, 'dimple@usaindiacfo.com', false) === '');
t('Megha 5.3h -> empty',   render(STATUS, 'megha.j@usaindiacfo.com', false) === '');

console.log('\n=== E. Partner sees the roster summary ===');
const partner = render(STATUS, 'akshay@usaindiacfo.com', true);
t('names both non-loggers',            /Krishna Hasnani/.test(partner) && /Shweta Ramani/.test(partner));
t('counts them',                       /2 people/.test(partner));
t('does not name Dimple, who logged',  !/Dimple/.test(partner));
// The under-10h list was DROPPED. It was the one thing the partner could see that the
// person could not, and "if they dont log" is a binary, not a productivity threshold.
t('Megha 5.3h is NOT named as light',  !/Megha/.test(partner));
t('claims only what is known',         /No Zoho time entries found/.test(partner) && !/did not work/i.test(partner));
// Leave is now HANDLED (v27.41), so the copy no longer says "cannot see leave" — it
// says leave IS excluded and offers the editor. Still names the one gap it can't close.
t('says leave is excluded + offers editor', /leave is excluded|leave IS excluded/i.test(partner) && /Manage leave/.test(partner));
t('still names the remaining blind spot', /another system/.test(partner));
t('tells the reader to check first',   /before raising it/i.test(partner));

console.log('\n=== E2. PARITY — nobody is named to the partner in silence ===');
// The invariant that makes the partner list fair: every name on it belongs to someone
// who is seeing the identical message on their own screen. Asserted by rendering each
// named person's own view and requiring it to be non-empty.
{
  const named  = STATUS.roster.filter(r => !r.logged);
  const silent = named.filter(r => render(STATUS, r.email, false) === '');
  t(`all ${named.length} named people see their own warning`, silent.length === 0);
}

console.log('\n=== F. A partner who has not logged is told so too ===');
// Oversight does not exempt. If Akshay has not logged, his own banner appears above
// the roster summary — both, in that order.
const bothStatus = { ...STATUS, roster: [...STATUS.roster,
  { name: 'Akshay Nahar', email: 'akshay@usaindiacfo.com', hours: 0, logged: false, canLogTime: true }] };
const both = render(bothStatus, 'akshay@usaindiacfo.com', true);
t('own warning present',     /No time entries found for you/.test(both));
t('roster summary present',  /No Zoho time entries found —/.test(both));
t('own warning comes first', both.indexOf('No time entries found for you') < both.indexOf('No Zoho time entries found —'));
// Structural form: both blocks present on one model, `mine` before `missing`.
{
  const m = build(bothStatus, 'akshay@usaindiacfo.com', true);
  t('model carries both blocks', m.mine !== null && m.missing !== null);
}

console.log('\n=== G. Nobody missing -> no ALARM, but partner keeps the leave control ===');
const allGood = { ...STATUS, roster: [{ name: 'Dimple', email: 'dimple@usaindiacfo.com', hours: 36.1, logged: true, canLogTime: true }] };
const allGoodPartner = render(allGood, 'akshay@usaindiacfo.com', true);
t('member sees nothing when all logged', render(allGood, 'dimple@usaindiacfo.com', false) === '');
t('partner: no red "not found" alarm',   !/No Zoho time entries found/.test(allGoodPartner));
t('partner: quiet "everyone accounted for"', /Everyone accounted for/.test(allGoodPartner));
t('partner: can still open the leave editor', /Manage leave/.test(allGoodPartner));

console.log('\n=== H. Off-roster viewer is not accused ===');
// Someone signed in whose email is not in the sweep has no `logged:false` row. They
// must get silence, not a warning — absent is not the same as zero.
{
  const stranger = render(STATUS, 'someone@usaindiacfo.com', false);
  t('no personal warning',   !/No time entries found for you/.test(stranger));
  t('no roster block either', !/No Zoho time entries found —/.test(stranger));
}

console.log('\n=== I. An exempt person is NEVER named, and never warned ===');
// Karan has no Zoho Projects account — verified against all 94 portal users. Without
// this he would see an unanswerable warning on every page load while his name sat on
// the partner's screen every week. The worker marks exempt rows logged:true so that
// "cannot log" can never be rendered as "did not log".
{
  const withKaran = {
    ...STATUS,
    roster: [...STATUS.roster,
      { name: 'Karan', email: 'marketing@usaindiacfo.com', hours: 0, logged: true, canLogTime: false, noLogReason: 'not a Zoho Projects user' }],
    notAssessed: [{ name: 'Karan', reason: 'not a Zoho Projects user' }],
  };
  t('exempt person gets NO personal warning', render(withKaran, 'marketing@usaindiacfo.com', false) === '');
  const pm = build(withKaran, 'akshay@usaindiacfo.com', true);
  t('exempt person is NOT in the named list', !pm.missing.people.includes('Karan'));
  t('but the omission is VISIBLE, not silent',
    /Not assessed: Karan \(not a Zoho Projects user\)/.test(timelogAlertText(pm)));
  t('parity still holds with an exempt row',
    withKaran.roster.filter(r => !r.logged).every(r => render(withKaran, r.email, false) !== ''));
}

console.log('\n=== J. Names are data, never markup ===');
// The old renderer built an HTML string and had to esc() every name. The component
// interpolates these as JSX children, which escapes by construction — so the rule is
// now "the model carries the raw name and never any markup", which is what this pins.
{
  const xss = { ...STATUS, roster: [{ name: '<img src=x onerror=1>', email: 'x@y.com', hours: 0, logged: false, canLogTime: true }] };
  const m = build(xss, 'akshay@usaindiacfo.com', true);
  t('name is carried verbatim as data', m.missing.people[0] === '<img src=x onerror=1>');
  t('model exposes no HTML field', !JSON.stringify(m).includes('<div'));
}

console.log(`\n────────────────────────\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
