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
import { initials2, matchMemberByName, teamColor, visibleBoardMembers } from '@/lib/roles';
import { BOARD_COLS, boardColumnFor, boardMemberNote, boardWorkingSet } from '@/lib/tasks';
import { parseDate } from '@/lib/format';
import type { CurrentUser, Task } from '@/lib/types';

const FILTERS: [string, string][] = [
  ['focus', 'Focus'], ['active', 'Active now'], ['overdue', 'Overdue'],
  ['quiet', 'Gone quiet'], ['all', 'All open'],
];

const TOP_N = 5;

export default function Board({ user, tracked }: { user: CurrentUser; tracked: Task[] }) {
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
    const m = matchMemberByName(t.ownerName);
    if (!m) continue;
    const col = boardColumnFor(t, now);
    ((cells[m.name] ||= {})[col] ||= []).push(t);
  }

  const byTeam = visibleBoardMembers(user);
  const people = Object.values(byTeam).reduce((a, b) => a + b.length, 0);
  let shown = 0;
  for (const team of Object.keys(byTeam)) {
    for (const m of byTeam[team]) {
      shown += Object.values(cells[m.name] || {}).reduce((a, b) => a + b.length, 0);
    }
  }

  return (
    <div className="tab-panel active">
      <div className="bd-bar">
        {FILTERS.map(([k, l]) => (
          <button
            key={k}
            className={`bd-fbtn${state.boardFilter === k ? ' on' : ''}`}
            onClick={() => dispatch({ type: 'boardFilter', filter: k })}
          >{l}</button>
        ))}
        <input
          className="bd-search"
          placeholder="Search client / task…"
          value={state.boardSearch}
          onChange={(e) => dispatch({ type: 'boardSearch', q: e.target.value })}
        />
      </div>

      <div style={{ fontSize: 12, color: 'var(--text2)', marginBottom: 10 }}>
        <b style={{ color: 'var(--text)' }}>{shown}</b> open task{shown !== 1 ? 's' : ''} across{' '}
        <b style={{ color: 'var(--text)' }}>{people}</b> {people !== 1 ? 'people' : 'person'}
        {' · '}<span style={{ color: 'var(--text3)' }}>
          {state.boardFilter} view{q ? ` · "${state.boardSearch}"` : ''}
        </span>
      </div>

      <div className="bd-scroll"><div className="bd-grid">
        {/* Sticky header — must remain a direct sibling of the .bd-row rows below. */}
        <div className="bd-row bd-head">
          <div className="bd-who" style={{ borderRight: '1px solid var(--border)' }}>
            <span className="bd-nm" style={{ color: 'var(--text3)' }}>Person</span>
          </div>
          {BOARD_COLS.map((c, i) => (
            <div key={c.k} className={`bd-ch${i === 0 ? ' first' : ''}`}>{c.label}</div>
          ))}
        </div>

        {Object.keys(byTeam).flatMap((team) => [
          <div key={`team-${team}`} className="bd-team">{team}</div>,
          ...byTeam[team].map((m) => {
            const mine = cells[m.name] || {};
            const note = boardMemberNote(m);
            const who = (
              <div className="bd-who">
                <div className="bd-av" style={{ background: teamColor(m.team) }}>
                  {m.initials || initials2(m.name)}
                </div>
                <span className="bd-nm" title={m.name}>{m.name}</span>
              </div>
            );

            // An unexplained empty lane reads as "nothing on", when the truth may be
            // "we cannot see this person's work at all".
            if (note) {
              return <div key={m.name} className="bd-row">{who}<div className="bd-nouser">{note}</div></div>;
            }

            return (
              <div key={m.name} className="bd-row">
                {who}
                {BOARD_COLS.map((c) => {
                  const list = (mine[c.k] || []).slice().sort((a, b) => {
                    const da = parseDate(a.dueDate), db = parseDate(b.dueDate);
                    if (da && db) return da.getTime() - db.getTime();
                    if (da) return -1;
                    if (db) return 1;
                    return (a.name || '').localeCompare(b.name || '');
                  });
                  if (!list.length) {
                    return <div key={c.k} className="bd-cell"><div className="bd-empty">·</div></div>;
                  }
                  const key = `${m.name}|${c.k}`;
                  const expanded = state.boardExpanded.has(key);
                  const top = expanded ? list : list.slice(0, TOP_N);
                  return (
                    <div key={c.k} className="bd-cell">
                      <div className="bd-cnt">{list.length}</div>
                      {top.map((t) => {
                        const client = t.account || t.project || '(no client)';
                        const tip = `${client} · ${t.project || ''} · ${t.name} · due ${t.dueDate || '—'} · ${t.zohoStatus || t.status} · ${t.priority || 'no priority'}`;
                        return (
                          <div key={t.zohoTaskId} className={`bd-chip ${c.cls}`} title={tip}>
                            <b>{client}</b> <span>{t.name}</span>
                          </div>
                        );
                      })}
                      {list.length > TOP_N && (
                        <div className="bd-more" onClick={() => dispatch({ type: 'toggleBoardCell', key })}>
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

        <div className="bd-note">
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
