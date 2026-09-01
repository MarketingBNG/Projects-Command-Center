'use client';

// Named filter sets, per view, saved in this browser.
//
// The flat lists offer status + priority + a search box, and the board offers five fixed
// filters. Neither can express the question people actually keep re-asking — "my team's
// overdue, this week" — so it gets retyped every time, and a filter combination nobody
// can name is a filter combination nobody trusts they have reproduced.
//
// localStorage, not the server: these are one person's shortcuts, they contain no data
// worth syncing, and putting them in Postgres would mean a migration and a write path
// for something a browser already does. Consequence to accept: they do not follow anyone
// to a second machine. Keyed by TAB, so "overdue this week" saved on Pending cannot
// appear on All Tasks and quietly show a shorter list than the heading claims.

import { useState } from 'react';
import { Bookmark, Check, X } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/** Exactly the filter state ListView owns. Anything added there must be added here, or
 *  a saved view silently restores a partial set — which looks like a bug in the filter. */
export interface ListFilters { q: string; status: string; priority: string }

interface SavedView { name: string; filters: ListFilters }

const KEY = 'saved-views-v1';

function read(): Record<string, SavedView[]> {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }        // private window, blocked storage, or corrupt JSON
}

function write(all: Record<string, SavedView[]>) {
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* the shortcut is lost, nothing else */ }
}

const isEmpty = (f: ListFilters) => !f.q.trim() && !f.status && !f.priority;

export default function SavedViews({ tab, filters, onApply }: {
  tab: string;
  filters: ListFilters;
  onApply: (f: ListFilters) => void;
}) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  // ADJUSTED DURING RENDER, not synced by an effect. This was
  //   useEffect(() => { setViews(read()[tab] || []); }, [tab]);
  // which meant the first render after a tab switch showed the PREVIOUS tab's saved views
  // and a second render corrected it — a visible flash of the wrong list, and the reason
  // React's set-state-in-effect rule flags this shape.
  //
  // Setting state during render is React's documented answer for "a prop changed and some
  // state derived from it must reset": React discards the in-progress render and restarts
  // with the new state before committing anything, so the correct list is what reaches the
  // screen, in one pass and with no flash. The `tabShown` companion is what makes it run
  // once per change rather than on every render.
  //
  // Still state rather than a plain read, because this component also WRITES it (save and
  // remove below), and those must not have to re-read localStorage to show their result.
  const [views, setViews] = useState<SavedView[]>(() => read()[tab] || []);
  const [tabShown, setTabShown] = useState(tab);
  if (tab !== tabShown) {
    setTabShown(tab);
    setViews(read()[tab] || []);
  }

  const save = () => {
    const clean = name.trim().slice(0, 40);
    if (!clean) return;
    const all = read();
    // Same name overwrites rather than duplicating — two "overdue" entries with
    // different filters is a list you have to test to use.
    const next = [...(all[tab] || []).filter((v) => v.name !== clean), { name: clean, filters }];
    all[tab] = next;
    write(all);
    setViews(next);
    setNaming(false);
    setName('');
  };

  const remove = (n: string) => {
    const all = read();
    const next = (all[tab] || []).filter((v) => v.name !== n);
    all[tab] = next;
    write(all);
    setViews(next);
  };

  const active = views.find((v) => JSON.stringify(v.filters) === JSON.stringify(filters));

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {views.map((v) => (
        <span
          key={v.name}
          className={`group/sv flex items-center gap-1 rounded-[var(--radius)] border
            px-2 py-[5px] text-[12px] font-semibold transition-colors ${
            active?.name === v.name
              ? 'border-[color-mix(in_oklab,var(--gl-link)_35%,transparent)] bg-[color-mix(in_oklab,var(--gl-link)_15%,transparent)] text-[var(--gl-link)]'
              : 'border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur text-[var(--gl-sub)] hover:bg-[var(--gl-soft)] hover:text-[var(--gl-ink)]'}`}
        >
          <button
            type="button"
            onClick={() => onApply(v.filters)}
            className="cursor-pointer appearance-none border-0 bg-transparent p-0
              text-inherit"
          >
            {v.name}
          </button>
          <button
            type="button"
            onClick={() => remove(v.name)}
            aria-label={`Delete the ${v.name} view`}
            className="grid size-3.5 cursor-pointer appearance-none place-items-center
              border-0 bg-transparent p-0 text-[var(--gl-sub)] opacity-0
              transition-opacity hover:text-[var(--gl-red)] group-hover/sv:opacity-100"
          >
            <X size={11} />
          </button>
        </span>
      ))}

      {naming ? (
        <span className="flex items-center gap-1">
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
              if (e.key === 'Escape') { setNaming(false); setName(''); }
            }}
            placeholder="Name this view"
            className="w-[130px] rounded-[var(--radius)] border border-[var(--gl-line)]
              bg-[var(--gl-card)] gl-blur px-2 py-[5px] text-[12px] text-[var(--gl-ink)]"
          />
          <button
            type="button"
            onClick={save}
            aria-label="Save this view"
            className="grid size-6 cursor-pointer appearance-none place-items-center
              rounded-[var(--radius)] border-0 bg-transparent p-0 text-[var(--gl-link)]
              transition-colors hover:bg-[var(--gl-soft)]"
          >
            <Check size={13} />
          </button>
        </span>
      ) : (
        // Hidden while nothing is filtered: saving "no filters at all" produces a view
        // that does nothing, and an affordance whose only outcome is a no-op is noise.
        !isEmpty(filters) && !active && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => setNaming(true)}
                aria-label="Save these filters as a view"
                className="grid size-[26px] cursor-pointer appearance-none place-items-center
                  rounded-[var(--radius)] border border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur
                  p-0 text-[var(--gl-sub)] transition-colors hover:bg-[var(--gl-soft)]
                  hover:text-[var(--gl-ink)]"
              >
                <Bookmark size={13} />
              </button>
            </TooltipTrigger>
            <TooltipContent>Save these filters as a named view</TooltipContent>
          </Tooltip>
        )
      )}
    </div>
  );
}
