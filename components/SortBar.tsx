'use client';

// The "Sort:" control. Port of sortBarHtml (public/index.html:3622).

import { useStore } from '@/lib/store';
import { SORT_OPTIONS, type SortKey } from '@/lib/sort';

export default function SortBar() {
  const { state, dispatch } = useStore();
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap text-[11px] text-[var(--text3)]">
      Sort:
      <select
        value={state.sort}
        title="Choose how tasks are ordered inside each person"
        onChange={(e) => dispatch({ type: 'setSort', sort: e.target.value as SortKey })}
        className="cursor-pointer rounded-[var(--radius)] border border-[var(--border)]
          bg-[var(--bg2)] px-2 py-1 text-[12px] text-[var(--text)]
          [&>option]:bg-[var(--bg2)]"
      >
        {SORT_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </span>
  );
}
