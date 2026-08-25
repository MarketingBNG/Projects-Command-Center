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

import { useState } from 'react';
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
  up: 'border-l-[var(--text3)]',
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
  const now = Date.now();

  // Same scoped set the rest of the app uses, then the working-set filter, then search.
  let set = boardWorkingSet(tracked, state.boardFilter, now);
  const q = state.boardSearch.trim().toLowerCase();
  if (q) {
    set = set.filter((t) =>
      (t.account || '').toLowerCase().includes(q) ||
      (t.project || '').toLowerCase().includes(q) ||
      (t.name || '').toLowerCase().includes(q));
  }

  // task -> member name, then member -> column -> [tasks]
  const cells: Record<string, Record<string, Task[]>> = {};
  for (const t of set) {
    const col = boardColumnFor(t, now);
    // One chip per OWNER, not per task: a co-owned task is real work for each of them,
    // and showing it against only the first owner is what hid 44% of this portal's
    // tasks from the people doing them.
    for (const m of taskOwnerMembers(t)) {
      ((cells[m.name] ||= {})[col] ||= []).push(t);
    }
  }

  const byTeam = visibleBoardMembers(user);
  const people = Object.values(byTeam).reduce((a, b) => a + b.length, 0);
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
  const shown = boardVisible(set, user).length;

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
  const columns = boardColumnsFor(state.boardFilter);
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
  const gridCols = `180px ${cols}`;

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
          value={state.boardSearch}
          onChange={(e) => dispatch({ type: 'boardSearch', q: e.target.value })}
        />
      </div>

      <div className="mb-2.5 text-[12px] text-[var(--text2)] [&_b]:text-[var(--text)]">
        <b>{shown}</b> open task{shown !== 1 ? 's' : ''} across{' '}
        <b>{people}</b> {people !== 1 ? 'people' : 'person'}
        {' · '}<span className="text-[var(--text3)]">
          {state.boardFilter} view{q ? ` · "${state.boardSearch}"` : ''}
        </span>
      </div>

      <div className="bd-scroll"><div className="bd-grid" style={{ '--bd-cols': gridCols } as React.CSSProperties}>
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
          <div key={`team-${team}`} className="border-t border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.06em] text-[var(--text3)]">{team}</div>,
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
                              ${CHIP_EDGE[c.cls] ?? 'border-l-[var(--text3)]'}`}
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
                      {list.length > TOP_N && (
                        <div className="cursor-pointer px-1 py-0.5 text-[10px] font-bold text-[var(--accent)]" onClick={() => dispatch({ type: 'toggleBoardCell', key })}>
                          {expanded ? '▲ less' : `+${list.length - TOP_N} more`}
                        </div>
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
