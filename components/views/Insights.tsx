'use client';

// v30 (glass revamp). The aggregate view the prototype calls Insights: three headline
// numbers over four cards.
//
// ── ONE CARD IS NOT THE PROTOTYPE'S ──────────────────────────────────────────────────
// The prototype's first card is "Completion by person — done vs assigned, on-time
// approximated from due dates". THIS APP CANNOT DRAW THAT, and drawing it anyway would be
// the worst kind of wrong: a chart about colleagues' completion rates, computed from data
// that does not contain their completions.
//
// The client fetches /api/roster-tasks?open=1 and the SERVER strips closed tasks on the
// wire — about a quarter of every sweep — deliberately, so that no count in the app can
// be inflated by work that is already finished. (Same reason the "Show Completed Tasks"
// toggle was deleted from SettingsPanel; the note there says it from the other side.) A
// done-vs-assigned bar built on this set would show every person at 0% done.
//
// So the card answers the question the data CAN answer — how each person's open load is
// distributed between overdue, due this week and later — and says so in its subtitle. If
// completion rates are wanted, they need a closed-task source, and that is a data change,
// not a chart change.
//
// Everything else is lifted from the prototype: deadline load over the next 14 days,
// status mix, open work by client.
//
// EVERY NUMBER COMES FROM AN EXISTING PREDICATE. isOpenTask, isOverdueAt, isThisWeek and
// normStat are the same functions the views and the badges use. A chart that invents its
// own definition of "overdue" is a chart that disagrees with the tab beside it.

import { useMemo } from 'react';
import { avatarProps, isOverdueAt, isThisWeek, istDayNumFromMs, normStat, statLabel } from '@/lib/format';
import { dueDayNum } from '@/lib/format';
import { visibleBoardMembers } from '@/lib/roles';
import { getAlertTasks, isOpenTask } from '@/lib/tasks';
import { taskIsOwnedBy } from '@/lib/roles';
import { BigStat, BigStatRow, PageHead } from '@/components/ui/glass';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useNowMinute } from '@/lib/use-now';
import type { CurrentUser, Task, TaskStatus } from '@/lib/types';

/** Status → token. The same five lib/format.ts's normStat can return, in the order the
 *  mix bar stacks them: open work first, blocked last, because blocked is what a reader
 *  is scanning for and the right-hand end of a stacked bar is where the eye stops. */
const STATUS_TONE: { key: TaskStatus; token: string }[] = [
  { key: 'open', token: 'var(--gl-blue)' },
  { key: 'inprogress', token: 'var(--gl-amber)' },
  { key: 'review', token: 'var(--gl-purple)' },
  { key: 'done', token: 'var(--gl-green)' },
  { key: 'blocked', token: 'var(--gl-red)' },
];

export default function Insights({ user, tracked }: { user: CurrentUser; tracked: Task[] }) {
  // Read once, from the shared minute clock, and threaded into every predicate below.
  // Calling Date.now() per card would let two cards on the same screen straddle midnight
  // IST and bucket the same task differently — the exact bug lib/use-now.ts exists for,
  // and calling it during render at all is what react-hooks/purity flags.
  //
  // No `|| Date.now()` fallback: useNowMinute returns 0 on the SERVER only, and this view
  // never renders there — AppShell mounts behind a session (see the note in use-now.ts).
  const now = useNowMinute();

  const open = useMemo(() => tracked.filter(isOpenTask), [tracked]);
  const overdue = useMemo(
    () => open.filter((t) => isOverdueAt(t.dueDate, t.progress, now)).length,
    [open, now]);
  const alerts = useMemo(() => getAlertTasks(tracked).length, [tracked]);

  // ── people ─────────────────────────────────────────────────────────────────
  // visibleBoardMembers applies the caller's own scope, so a manager sees their team and
  // a partner sees everyone. Never ALL_MEMBERS: this card names individuals, and naming
  // someone a viewer is not allowed to see is a permission leak dressed as a chart.
  const people = useMemo(() => {
    const members = Object.values(visibleBoardMembers(user)).flat();
    return members
      .map((m) => {
        const mine = open.filter((t) => taskIsOwnedBy(t, m.name));
        const late = mine.filter((t) => isOverdueAt(t.dueDate, t.progress, now)).length;
        const soon = mine.filter((t) => !isOverdueAt(t.dueDate, t.progress, now) && isThisWeek(t.dueDate)).length;
        return { name: m.name, total: mine.length, late, soon, later: mine.length - late - soon };
      })
      // People with nothing open are dropped rather than drawn as an empty track. A zero
      // bar beside a name reads as "does nothing", which is a claim about a colleague and
      // is not what an empty open-task list means — see the same reasoning in the
      // three-way split at lib/tasks.ts splitMembers.
      .filter((p) => p.total > 0)
      // Most pressing first, same ordering rule the team rail uses.
      .sort((a, b) => b.late - a.late || b.total - a.total || a.name.localeCompare(b.name));
  }, [open, user, now]);

  const peopleMax = Math.max(1, ...people.map((p) => p.total));

  // ── deadline load, next 14 days ────────────────────────────────────────────
  // Bucketed on the IST day number, which is what dueDayNum returns and what the board
  // columns already use. Undated tasks fall out entirely — 41% of open work on this
  // portal has no due date (see the Active Now note in lib/tasks.ts), and putting them in
  // a "today" bucket would be an invention.
  const days = useMemo(() => {
    const today = istDayNumFromMs(now);
    const buckets = new Array(14).fill(0) as number[];
    for (const t of open) {
      const d = dueDayNum(t.dueDate);
      if (d === null) continue;
      const offset = d - today;
      if (offset >= 0 && offset < 14) buckets[offset]++;
    }
    return buckets.map((n, i) => {
      const date = new Date(now + i * 86_400_000);
      return {
        n,
        label: i === 0 ? 'Today' : date.toLocaleDateString('en-IN', { weekday: 'short' }).slice(0, 2),
        tip: `${n} due ${date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`,
      };
    });
  }, [open, now]);
  const dayMax = Math.max(1, ...days.map((d) => d.n));

  // ── status mix ─────────────────────────────────────────────────────────────
  // normStat, not t.status: Zoho's raw strings are free text and there are more spellings
  // of "in progress" in that portal than there are statuses.
  const statuses = useMemo(() => {
    const counts = new Map<TaskStatus, number>();
    for (const t of open) {
      const s = normStat(t.zohoStatus || t.status);
      counts.set(s, (counts.get(s) ?? 0) + 1);
    }
    return STATUS_TONE
      .map((s) => ({ ...s, n: counts.get(s.key) ?? 0 }))
      .filter((s) => s.n > 0);
  }, [open]);
  const statusTotal = statuses.reduce((a, s) => a + s.n, 0) || 1;

  // ── open work by client ────────────────────────────────────────────────────
  const clients = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of open) {
      // `account` is the CRM name and only exists after the project join in AppShell;
      // `project` is the Zoho title and is the honest fallback. Neither is guaranteed.
      const key = t.account || t.project || 'Unassigned project';
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([name, n]) => ({ name, n }))
      .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
      .slice(0, 8);
  }, [open]);
  const clientMax = Math.max(1, ...clients.map((c) => c.n));

  return (
    <div>
      <PageHead title="Insights" count={`across ${tracked.length} tracked tasks`} />

      <BigStatRow>
        <BigStat value={open.length} label="Open tasks" />
        <BigStat value={overdue} label="Overdue" />
        <BigStat value={alerts} label="Alerts" />
      </BigStatRow>

      {/* Two columns at desktop, one below. minmax(0,1fr) rather than 1fr on both, or a
          long client name refuses to shrink and pushes the grid wider than the page. */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card
          title="Open load by person"
          sub="Overdue · due this week · later. Completed work is not in this dataset — the server serves open tasks only."
        >
          <div className="mt-4 flex flex-col gap-3">
            {people.map((p) => {
              const av = avatarProps(p.name, 28);
              return (
                <div key={p.name} className="flex items-center gap-2.5">
                  <div
                    className="grid shrink-0 place-items-center rounded-full font-semibold"
                    style={av.style}
                  >
                    {av.initials}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex justify-between gap-2.5">
                      <span className="truncate text-[13px] text-[var(--gl-ink)]">{p.name}</span>
                      <span className="font-[var(--mono)] text-[12px] tabular-nums text-[var(--gl-sub)]">
                        {p.total}
                      </span>
                    </div>
                    {/* The track is the widest person's total, so the bars are comparable
                        between rows. Per-row normalisation would make everyone look full. */}
                    <div className="mt-1 flex h-2 overflow-hidden rounded-full bg-[var(--gl-soft)]">
                      <Seg n={p.late} of={peopleMax} tone="var(--gl-red)" title={`${p.late} overdue`} />
                      <Seg n={p.soon} of={peopleMax} tone="var(--gl-amber)" title={`${p.soon} due this week`} />
                      <Seg n={p.later} of={peopleMax} tone="var(--gl-blue)" title={`${p.later} later or undated`} />
                    </div>
                  </div>
                </div>
              );
            })}
            {!people.length && <Empty>No open work in view.</Empty>}
          </div>
          <Legend
            items={[
              ['var(--gl-red)', 'overdue'],
              ['var(--gl-amber)', 'due this week'],
              ['var(--gl-blue)', 'later or undated'],
            ]}
          />
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          <Card title="Deadline load — next 14 days" sub="Open tasks by due date. Undated work is not shown.">
            <div className="mt-4 flex h-[150px] items-end gap-1.5">
              {days.map((b, i) => (
                <div
                  key={i}
                  title={b.tip}
                  className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5"
                >
                  <span className="font-[var(--mono)] text-[12px] tabular-nums text-[var(--gl-sub)]">
                    {b.n || ''}
                  </span>
                  <div
                    className="w-full rounded-t-[5px]"
                    style={{
                      // A floor of 2px so an empty day is still a visible tick rather than
                      // a gap the eye reads as a missing column.
                      height: `${Math.max(2, (b.n / dayMax) * 100)}%`,
                      background: b.n ? 'var(--gl-acc)' : 'var(--gl-line2)',
                    }}
                  />
                  <span className="text-[12px] text-[var(--gl-sub)]">{b.label}</span>
                </div>
              ))}
            </div>
          </Card>

          <Card title="Status mix" sub="Open tasks by Zoho status, normalised.">
            <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-[var(--gl-soft)]">
              {statuses.map((s) => (
                <div
                  key={s.key}
                  title={`${statLabel(s.key)} — ${s.n}`}
                  style={{ width: `${(s.n / statusTotal) * 100}%`, background: s.token }}
                />
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-3">
              {statuses.map((s) => (
                <span key={s.key} className="flex items-center gap-1.5 text-[12px] text-[var(--gl-sub)]">
                  <span className="size-2 rounded-full" style={{ background: s.token }} />
                  {statLabel(s.key)} · {s.n}
                </span>
              ))}
            </div>
            {!statuses.length && <Empty>No open work in view.</Empty>}
          </Card>

          <Card title="Open work by client" sub="Top clients by open tasks.">
            <div className="mt-3.5 flex flex-col gap-2.5">
              {clients.map((c) => (
                <div key={c.name} className="flex items-center gap-2.5">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      {/* tabIndex, deliberately, on eight rows of a chart: the tooltip is
                          the ONLY place the full client name exists on this screen, so a
                          keyboard or screen-reader user who cannot open it cannot read the
                          chart at all. A tooltip carrying decoration would not earn a tab
                          stop; one carrying the label does. */}
                      <span
                        tabIndex={0}
                        className="w-[140px] shrink-0 truncate text-[12px] text-[var(--gl-sub)]
                          outline-none focus-visible:rounded focus-visible:ring-2
                          focus-visible:ring-[var(--gl-acc)]"
                      >
                        {c.name}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="top" align="start">{c.name}</TooltipContent>
                  </Tooltip>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--gl-soft)]">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${(c.n / clientMax) * 100}%`, background: 'var(--gl-acc)' }}
                    />
                  </div>
                  <span className="w-9 shrink-0 text-right font-[var(--mono)] text-[12px] tabular-nums text-[var(--gl-sub)]">
                    {c.n}
                  </span>
                </div>
              ))}
              {!clients.length && <Empty>No open work in view.</Empty>}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

// A NOTE ON THE TRUNCATED LABEL ABOVE, so the obvious fix is not tried a third time.
//
// The column is 140px and cuts from the right, which on this firm's data renders several
// rows as "Managed Team - VCFO ..." — identical labels beside different bars. The
// tempting fix is to truncate in the MIDDLE and keep the end, since the identifying part
// of a shared-prefix name is its tail.
//
// It was written, and it is wrong. Rendered against the recorded fixture the names are
// "SwirlX Private Limited", "Uorfi Private Limited", "Big Buddy Limited" — a shared
// SUFFIX, so keeping the tail produced eight rows of "...vate Limited" and threw away the
// only part that identified them. Whichever end is fixed, the other data set breaks, and
// no textual trick can know which it is looking at.
//
// So the label truncates plainly and the TOOLTIP is the answer to "which client is this",
// which is why it is a real tooltip with a tab stop rather than a title attribute. If the
// resting labels need to distinguish themselves too, that is a data question — a shorter
// display name on the account — not a CSS one.

/** The glass card. backdrop-filter is unconditional: --gl-blur is 0px in reduce-
 *  transparency mode, so there is nothing to branch on. */
function Card({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section
      className="min-w-0 rounded-3xl border border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur p-5
        shadow-[var(--gl-shadow)]"
    >
      <h2 className="text-[14px] font-semibold text-[var(--gl-ink)]">{title}</h2>
      {sub && <p className="mt-1 text-[12px] text-[var(--gl-sub)]">{sub}</p>}
      {children}
    </section>
  );
}

function Seg({ n, of, tone, title }: { n: number; of: number; tone: string; title: string }) {
  if (!n) return null;
  return <div title={title} style={{ width: `${(n / of) * 100}%`, background: tone }} />;
}

function Legend({ items }: { items: [string, string][] }) {
  return (
    <div className="mt-4 flex flex-wrap gap-3 text-[12px] text-[var(--gl-sub)]">
      {items.map(([tone, label]) => (
        <span key={label} className="flex items-center gap-1.5">
          <span className="size-2 rounded-full" style={{ background: tone }} />
          {label}
        </span>
      ))}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="py-4 text-[12px] text-[var(--gl-sub)]">{children}</div>;
}
