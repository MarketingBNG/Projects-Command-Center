'use client';

// Port of renderBoard (public/index.html:3802-3899).
//
// STRUCTURE IS LOAD-BEARING — read the comment block in globals.css before changing
// the nesting here. .bd-row carries content-visibility:auto, which implies paint
// containment; .bd-row.bd-head is position:sticky. The header sticks only because it
// is a SIBLING of the contained rows inside an uncontained .bd-scroll. Wrapping the
// rows in a new element, or moving the header inside one, breaks the sticky header.
// The chain must stay exactly:
//   .bd-scroll (no containment, hosts sticky)
//     .bd-grid
//       .bd-row.bd-head   <- sticky
//       .bd-row           <- contained, sibling of the header
//
// Read-only, deliberately. Movement (drag / plannedFor) is a LATER layer: the spec
// says ship the board read-only and look at the layout for a day first.

import { useStore } from '@/lib/store';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useNowMinute } from '@/lib/use-now';
import { initials2, taskOwnerMembers, teamColor, visibleBoardMembers } from '@/lib/roles';
import { boardColTargetIso, RESCHEDULE_COLUMNS } from '@/lib/reschedule';
import { boardColumnFor, boardColumnsFor, boardMemberNote, boardVisible, boardWorkingSet } from '@/lib/tasks';
import { parseDate } from '@/lib/format';
import type { CurrentUser, Task } from '@/lib/types';

// .bd-chip.ov/.td/.tm/.wk/.ur/.up/.un — the 3px left edge that says WHY a task is in
// this cell. c.cls comes from BOARD_COLS, so this stays a lookup keyed on the same
// values rather than a second place deciding what "overdue" looks like.
const CHIP_EDGE: Record<string, string> = {
  ov: 'border-l-[var(--red)]',
  td: 'border-l-[var(--accent)]',
  tm: 'border-l-[var(--cyan)]',
  wk: 'border-l-[var(--purple)]',
  ur: 'border-l-[var(--red)]',
  up: 'border-l-[var(--text4)]',
  un: 'border-l-[var(--yellow)]',
};

// .bd-fbtn / .bd-fbtn.on — same filter-button look as TabPanels uses.
const FBTN = 'cursor-pointer rounded-[var(--radius)] border border-[var(--border)] '
  + 'bg-[var(--bg2)] px-[11px] py-[5px] text-[12px] font-semibold text-[var(--text2)] '
  + 'transition-colors duration-150 hover:bg-[var(--bg3)] hover:text-[var(--text)] '
  + '[&>option]:bg-[var(--bg2)]';
const FBTN_ON = 'border-[rgba(79,142,247,.35)] bg-[rgba(79,142,247,.15)] text-[var(--accent)]';

const FILTERS: [string, string][] = [
  ['focus', 'Focus'], ['active', 'Active now'], ['overdue', 'Overdue'],
  ['quiet', 'Gone quiet'], ['all', 'All open'],
];

const TOP_N = 5;

export default function Board({
  user, tracked, onReschedule,
}: {
  user: CurrentUser;
  tracked: Task[];
  /** Supplied only for partner/controller (v27.49). Absent = no drag at all, so the
   *  affordance matches the permission. */
  onReschedule?: (task: Task, targetIso: string) => void;
}) {
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [dropCell, setDropCell] = useState<string | null>(null);
  const mayReschedule = !!onReschedule;
  const { state, dispatch } = useStore();

  // -- SEARCH IS LOCAL STATE, NOT STORE STATE ---------------------------------
  // It used to dispatch { type: 'boardSearch' } on every keystroke. The store holds the
  // task array as well as the UI flags and memoises its context value on [state], so a
  // new value on any dispatch re-rendered EVERY consumer -- Sidebar, Topbar, DetailPanel,
  // CommandPalette and all seven views -- and AppShell with them, which re-runs the
  // project join and the scope walk that feed `tracked`. One character typed here cost a
  // re-render of the whole application, on a 2,274-task board.
  //
  // Nothing outside this component ever read state.boardSearch, so it did not need to be
  // shared at all. Local state confines a keystroke to this subtree, which is why there
  // is no debounce here: with the cascade gone, and the derivations below memoised, there
  // is nothing left worth deferring. A debounce would only add latency to a filter that
  // is now cheap.
  //
  // boardFilter STAYS in the store: Sidebar reads it for its badge count and AppShell for
  // the topbar's "N in this view", so that one genuinely is shared.
  const [search, setSearch] = useState('');

  // ONE CLOCK FOR THE WHOLE RENDER, to the minute. This was a bare Date.now() read in
  // three separate places, which could straddle midnight IST mid-render and bucket two
  // chips of the same task into different columns. It also has to be stable for the memos
  // below to hold across renders — a fresh millisecond every time would invalidate all of
  // them. The columns are day buckets, so a minute is far finer than anything that can
  // change what they contain. See lib/use-now.ts for why it is a store subscription
  // rather than a clock read.
  const now = useNowMinute();

  // Same scoped set the rest of the app uses, then the working-set filter, then search.
  //
  // MEMOISED. This walk, the search scan and the bucketing below all ran on every single
  // render -- including renders caused by something entirely unrelated, like opening the
  // detail panel or the 30s poll landing. On the real portal that is a filter plus a
  // three-field substring scan plus a per-owner bucketing over thousands of tasks, to
  // recompute a result that had not changed.
  const set = useMemo(() => {
    const working = boardWorkingSet(tracked, state.boardFilter, now);
    const needle = search.trim().toLowerCase();
    if (!needle) return working;
    return working.filter((t) =>
      (t.account || '').toLowerCase().includes(needle) ||
      (t.project || '').toLowerCase().includes(needle) ||
      (t.name || '').toLowerCase().includes(needle));
  }, [tracked, state.boardFilter, search, now]);

  const q = search.trim().toLowerCase();

  // task -> member name, then member -> column -> [tasks]
  const cells = useMemo(() => {
    const out: Record<string, Record<string, Task[]>> = {};
    for (const t of set) {
      const col = boardColumnFor(t, now);
      // One chip per OWNER, not per task: a co-owned task is real work for each of them,
      // and showing it against only the first owner is what hid 44% of this portal's
      // tasks from the people doing them.
      for (const m of taskOwnerMembers(t)) {
        ((out[m.name] ||= {})[col] ||= []).push(t);
      }
    }
    return out;
  }, [set, now]);

  // visibleBoardMembers walks the roster and is pure in `user`, so it has no business
  // re-running because a chip was dragged.
  const byTeam = useMemo(() => visibleBoardMembers(user), [user]);
  const people = useMemo(
    () => Object.values(byTeam).reduce((a, b) => a + b.length, 0), [byTeam]);
  // DISTINCT tasks, not chips. This summed the per-cell chip counts, and the grid draws
  // one chip PER OWNER — deliberately, because a co-owned task is real work for each of
  // them. So the total it produced was assignments, while the sentence under it reads
  // "N open tasks": 44% of tasks in this portal are co-owned at a mean of 2.33 owners,
  // so the headline figure on the board overstated the workload by roughly half again,
  // and grew as owners were added. Both figures are legitimate and they are not the same
  // number — quoting one as the other is the denominator error the sweep's `counts`
  // block keeps two separately named fields to avoid.
  // boardVisible is the same walk this loop used to do inline, lifted to lib/tasks.ts so
  // the sidebar badge can count it too — the badge said 131 (the filter's whole working
  // set) while this line printed 123 (what the viewer's swimlanes actually draw), two
  // numbers for one board, three inches apart. `set` and not `tracked`, so this one
  // still narrows with the search box; the badge has no search to apply.
  const shown = useMemo(() => boardVisible(set, user).length, [set, user]);

  // ── COLUMN WIDTHS FOLLOW THE WORK ───────────────────────────────────────────
  // The grid was `180px repeat(7,1fr)`: seven equal columns whatever they held. On the
  // real distribution that is mostly wasted — nearly every open task in this portal is
  // Overdue or No-Date, so Overdue truncated its chips mid-word ("CFO_SGS_Zo…",
  // "Hamilton Hou…") while Today, Tomorrow, This Week and Upcoming sat empty at full
  // width. An empty column still needs to be VISIBLE — "nothing due tomorrow" is an
  // answer, and dropping the column would hide both the label and the drop target — so
  // it keeps a fixed narrow lane and the columns that hold work share what is left.
  //
  // One template for every row, published as a custom property on .bd-grid and read by
  // .bd-row in globals.css. Per-row templates would let the cells drift out of
  // alignment under the sticky header.
  // Only the columns this filter can ever fill — on Focus that drops Upcoming and No
  // Date, which are empty by definition there rather than empty today.
  const columns = useMemo(() => boardColumnsFor(state.boardFilter), [state.boardFilter]);
  const gridCols = useMemo(() => {
    const filled = new Set<string>();
    for (const team of Object.keys(byTeam)) {
      for (const m of byTeam[team]) {
        for (const [k, list] of Object.entries(cells[m.name] || {})) {
          if (list.length) filled.add(k);
        }
      }
    }
    // Nothing on the board at all (an empty filter, or a search that matched nothing):
    // keep the even split rather than collapsing every column to its narrow width.
    const cols = filled.size
      ? columns.map((c) => (filled.has(c.k) ? 'minmax(148px,1fr)' : '76px')).join(' ')
      : 'repeat(' + columns.length + ',1fr)';
    return `180px ${cols}`;
  }, [byTeam, cells, columns]);

  // ── THE SCROLL CUE IS SHOWN ONLY WHEN THERE IS SOMETHING TO SCROLL TO ───────
  // The right-edge fade (.bd-edge::after) tells you the grid continues past the
  // container, which is what was missing when the Urgent column got sliced at 1024px with
  // no scrollbar in sight — the scrollbar lives at the bottom of a grid thousands of
  // pixels tall, so it is never on screen.
  //
  // But it must not be permanent. At 1440px the board fits, and a fixed gradient there
  // just dims 28px of real chip text for no reason — measured at 1440: the Urgent chips
  // run right to the container edge, so the fade was darkening content nobody could
  // scroll to reveal. CSS alone cannot ask "is this element overflowing", so it is
  // measured.
  //
  // ResizeObserver rather than a window resize listener: the board's width changes when
  // the detail panel opens and when the sidebar collapses, neither of which resizes the
  // window.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // 1px of slack: sub-pixel layout rounding otherwise reports a permanent 0.5px
    // overflow on a grid that visibly fits, and the cue would never turn off.
    const measure = () => setOverflowing(el.scrollWidth - el.clientWidth > 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
    // Re-measured when the column template changes: a filter change rewrites --bd-cols,
    // which changes the grid's width without resizing the scroller itself.
  }, [gridCols]);

  return (
    <div>
      <div className="mb-[14px] flex flex-wrap items-center gap-2">
        {FILTERS.map(([k, l]) => (
          <button
            key={k}
            className={`${FBTN} ${state.boardFilter === k ? FBTN_ON : ''}`}
            onClick={() => dispatch({ type: 'boardFilter', filter: k })}
          >{l}</button>
        ))}
        <input
          // .bd-search stays in the class list as a HOOK — Shortcuts.tsx resolves the
          // '/' shortcut with querySelector('#content .bd-search'). Its styling is now
          // here, so the CSS rule could be deleted.
          className="bd-search ml-auto min-w-[200px] rounded-[var(--radius)]
            border border-[var(--border)] bg-[var(--bg2)] px-2.5 py-1.5
            text-[12px] text-[var(--text)]"
          placeholder="Search client / task…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="mb-2.5 text-[12px] text-[var(--text2)] [&_b]:text-[var(--text)]">
        <b>{shown}</b> open task{shown !== 1 ? 's' : ''} across{' '}
        <b>{people}</b> {people !== 1 ? 'people' : 'person'}
        {' · '}<span className="text-[var(--text3)]">
          {state.boardFilter} view{q ? ` · "${search}"` : ''}
        </span>
      </div>

      {/* bd-edge is a wrapper OUTSIDE bd-scroll, which is why it is safe: the
          containment/sticky chain the header warns about is bd-scroll > bd-grid > bd-row,
          and this adds a parent above all three. It exists to host the right-edge scroll
          cue — see .bd-edge::after in globals.css. */}
      <div className={`bd-edge${overflowing ? ' bd-edge-on' : ''}`}>
      <div className="bd-scroll" ref={scrollRef}><div className="bd-grid" style={{ '--bd-cols': gridCols } as React.CSSProperties}>
        {/* Sticky header — must remain a direct sibling of the .bd-row rows below. */}
        <div className="bd-row bd-head">
          <div className="flex min-w-0 items-center gap-2 border-r border-[var(--border)] px-3 py-2">
            <span className="truncate text-[12px] font-semibold text-[var(--text3)]">Person</span>
          </div>
          {columns.map((c, i) => (
            // .bd-ch / .bd-ch.first — the column headings. `first` only removed the
            // left divider so the row does not open with a stray rule.
            <div
              key={c.k}
              className={`px-1.5 py-2 text-center text-[10px] font-extrabold uppercase
                tracking-[0.04em] text-[var(--text3)] ${
                i === 0 ? '' : 'border-l border-[var(--border)]'}`}
            >
              {c.label}
            </div>
          ))}
        </div>

        {Object.keys(byTeam).flatMap((team) => [
          // The label is sticky, not just the row. The team header spans the full 960px
          // grid, so once the board became horizontally scrollable in practice — it always
          // was, but nothing said so until the scroll cue was added — scrolling right left
          // this band visibly empty and you could no longer tell which team's swimlanes you
          // were looking at. Pinning the text is the same fix as the Person column, one
          // level up. inline-block so the sticky offset applies to a positionable box.
          <div key={`team-${team}`} className="border-t border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.06em] text-[var(--text3)]">
            <span className="sticky left-3 inline-block">{team}</span>
          </div>,
          ...byTeam[team].map((m) => {
            const mine = cells[m.name] || {};
            const note = boardMemberNote(m);
            const who = (
              <div className="flex min-w-0 items-center gap-2 border-r border-[var(--border)] px-3 py-2">
                <div className="flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold text-white" style={{ background: teamColor(m.team) }}>
                  {m.initials || initials2(m.name)}
                </div>
                <span className="truncate text-[12px] font-semibold text-[var(--text)]" title={m.name}>{m.name}</span>
              </div>
            );

            // An unexplained empty lane reads as "nothing on", when the truth may be
            // "we cannot see this person's work at all".
            if (note) {
              return <div key={m.name} className="bd-row">{who}<div className="col-[2/-1] self-center px-3 py-1.5 text-[11px] italic text-[var(--text3)]">{note}</div></div>;
            }

            return (
              <div key={m.name} className="bd-row">
                {who}
                {columns.map((c) => {
                  const list = (mine[c.k] || []).slice().sort((a, b) => {
                    const da = parseDate(a.dueDate), db = parseDate(b.dueDate);
                    if (da && db) return da.getTime() - db.getTime();
                    if (da) return -1;
                    if (db) return 1;
                    return (a.name || '').localeCompare(b.name || '');
                  });
                  if (!list.length) {
                    return (
                      <div key={c.k} className="min-w-0 min-h-11 border-l border-[var(--border)] p-[5px]">
                        <div className="pt-2 text-center text-[11px] text-[var(--text3)] opacity-40">·</div>
                      </div>
                    );
                  }
                  const key = `${m.name}|${c.k}`;
                  const expanded = state.boardExpanded.has(key);
                  const top = expanded ? list : list.slice(0, TOP_N);
                  // Only day columns are drop targets: Overdue / Urgent / Upcoming /
                  // No-Date are RANGES, and there is no single date a drop on them
                  // could mean (v27.49).
                  const cellId = `${m.name}|${c.k}`;
                  const droppable = mayReschedule && RESCHEDULE_COLUMNS.includes(c.k);
                  return (
                    <div
                      key={c.k}
                      // The drop-target ring, was .bd-drop. OUTLINE with a negative
                      // offset rather than a border: an outline is drawn outside the
                      // layout box and costs no space, so the 8-column grid does not
                      // reflow while a chip is being dragged over it.
                      className={`min-h-11 min-w-0 border-l border-[var(--border)] p-[5px] ${
                        droppable && dropCell === cellId
                          ? 'rounded-md bg-[rgba(79,142,247,.07)] outline outline-2 outline-offset-[-2px] outline-dashed outline-[var(--accent)]'
                          : ''}`}
                      onDragOver={droppable ? (e) => { if (dragTaskId) { e.preventDefault(); setDropCell(cellId); } } : undefined}
                      onDragLeave={droppable ? () => setDropCell((v) => (v === cellId ? null : v)) : undefined}
                      onDrop={droppable ? (e) => {
                        e.preventDefault();
                        const id = dragTaskId;
                        setDragTaskId(null); setDropCell(null);
                        const iso = boardColTargetIso(c.k);
                        const t = id ? tracked.find((x) => x.zohoTaskId === id) : null;
                        if (t && iso) onReschedule!(t, iso);
                      } : undefined}
                    >
                      <div className="mb-[3px] text-[10px] font-extrabold text-[var(--text3)]">{list.length}</div>
                      {top.map((t) => {
                        const client = t.account || t.project || '(no client)';
                        const tip = `${client} · ${t.project || ''} · ${t.name} · due ${t.dueDate || '—'} · ${t.zohoStatus || t.status} · ${t.priority || 'no priority'}`;
                        return (
                          <div
                            key={t.zohoTaskId}
                            className={`mb-[3px] block truncate rounded-md border-l-[3px]
                              bg-[var(--bg3)] px-1.5 py-[3px] text-[11px] leading-[1.25]
                              [&>b]:font-bold [&>b]:text-[var(--text)] [&>span]:text-[var(--text3)]
                              ${CHIP_EDGE[c.cls] ?? 'border-l-[var(--text4)]'}`}
                            title={tip}
                            draggable={mayReschedule}
                            onDragStart={mayReschedule ? (e) => {
                              setDragTaskId(t.zohoTaskId);
                              try { e.dataTransfer.effectAllowed = 'move'; } catch { /* Safari */ }
                            } : undefined}
                            onDragEnd={mayReschedule ? () => { setDragTaskId(null); setDropCell(null); } : undefined}
                          >
                            <b>{client}</b> <span>{t.name}</span>
                          </div>
                        );
                      })}
                      {/* A button: this is the only way to see tasks 6..n in a cell, and as a
                          div it was mouse-only. aria-expanded states which way it is
                          pointing, which the glyph alone does not convey. */}
                      {list.length > TOP_N && (
                        <button
                          type="button"
                          aria-expanded={expanded}
                          className="cursor-pointer border-none bg-transparent px-1 py-0.5 text-left text-[10px] font-bold text-[var(--accent)]"
                          onClick={() => dispatch({ type: 'toggleBoardCell', key })}
                        >
                          {expanded ? '▲ less' : `+${list.length - TOP_N} more`}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          }),
        ])}

        <div className="border-t border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-[11px] leading-[1.6] text-[var(--text3)]">
          Read-only — a mirror of Zoho Projects, not a second place to update work.
          Columns come from each task&apos;s Zoho <b>due date</b> (there is no separate plan yet);
          {' '}<b>Urgent</b> holds High-priority work with no near date. One person can own a task
          with others — here it shows under its primary owner only, so a count is
          {' '}<b>tasks owned</b>, not cards. A task whose owner sits outside your 17 isn&apos;t
          attributed to anyone and doesn&apos;t appear here — the same as every other view.
          Client name is the CRM account; hover a card for the project, due date and status.
          Columns use IST calendar days. Approved leave is handled by the time-log check,
          not shown here.
        </div>
      </div></div>
      </div>
    </div>
  );
}

// ── WHY .bd-scroll / .bd-grid / .bd-row / .bd-row.bd-head ARE STILL CSS ─────────────
// These four are not leftovers. globals.css documents, at length, that:
//   * .bd-row carries content-visibility:auto + contain-intrinsic-size — the app's
//     zero-JS virtualisation, chosen over JS windowing so rows stay in the DOM, the
//     accessibility tree, tab order and Ctrl+F.
//   * .bd-scroll must stay UNCONTAINED because it hosts the sticky header.
//   * .bd-row.bd-head is position:sticky INSIDE that scroller, with its own
//     contain-intrinsic-size so the header does not collapse when scrolled away.
//   * No element may be inserted between .bd-scroll and .bd-row, and .bd-row must not
//     be nested inside another contained element.
// That is a four-way structural contract, not styling. Splitting it across a component
// and a stylesheet is how it gets broken silently — a sticky header that only sticks
// within its own row, or scroll jank nobody attributes to a refactor. It stays in one
// place, next to the reasoning that explains it.
