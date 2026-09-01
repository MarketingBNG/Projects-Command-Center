'use client';

// The "Sort:" control. Port of sortBarHtml (public/index.html:3622).
//
// A Listbox rather than the native <select> it was: the popup a native select draws is
// the operating system's, not the page's, so on a glass toolbar the control was glass and
// its option list was an opaque platform rectangle. See the long note in
// components/ui/listbox.tsx for what that swap costs and how it is paid back.

import { Listbox } from '@/components/ui/listbox';
import { useStore } from '@/lib/store';
import { SORT_OPTIONS, type SortKey } from '@/lib/sort';

export default function SortBar() {
  const { state, dispatch } = useStore();
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap text-[12px] text-[var(--gl-on-canvas)]">
      Sort:
      <Listbox
        value={state.sort}
        options={SORT_OPTIONS.map(([value, label]) => ({ value, label }))}
        onChange={(v) => dispatch({ type: 'setSort', sort: v as SortKey })}
        ariaLabel="Sort tasks inside each person"
        title="Choose how tasks are ordered inside each person"
      />
    </span>
  );
}
