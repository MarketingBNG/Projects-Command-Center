'use client';

// Keyboard shortcuts for fast triage. Port of the v27.53 keydown handler and
// toggleShortcutHelp (public/index.html:5784-5841).
//
// Nothing here can bypass anything: every action is one a click already performs, and
// the server write-guard is unchanged. The care is all in when NOT to fire.
//   * Typing in a field disables them entirely, or 'n' would open a dialog mid-sentence.
//     Escape blurs the field instead, which is what people expect.
//   * Modifier chords are never intercepted, so Ctrl+R, Cmd+1 and friends still belong
//     to the browser.
//   * With a dialog or the detail flyout open, single keys are ignored (v27.57) — they
//     would otherwise act on the board behind it, invisibly.

import { useEffect, useState } from 'react';
import { useStore } from '@/lib/store';
import Overlay from './modals/Overlay';
import { ActionButton, ModalActions } from '@/components/ui/action';
import { getTabsForRole } from '@/lib/roles';
import type { CurrentUser } from '@/lib/types';

const ROWS: [string, string][] = [
  ['⌘K', 'Search every task, or jump to any view'],
  ['⌘B', 'Collapse / expand the sidebar'],
  ['1–9', 'Jump to the Nth view in the sidebar'],
  ['[  ]', 'Previous / next view'],
  ['n', 'New task'],
  ['/', 'Search (on Board and All Tasks)'],
  ['r', 'Refresh now'],
  ['Esc', 'Close a panel, dialog, or search'],
  ['?', 'Show this shortcut list'],
];

export default function Shortcuts({
  user, anyOverlayOpen, onNewTask, onRefresh, onCloseAll,
}: {
  user: CurrentUser;
  /** A modal or the detail flyout is open, so single keys must not reach the board. */
  anyOverlayOpen: boolean;
  onNewTask: () => void;
  onRefresh: () => void;
  onCloseAll: () => void;
}) {
  const { state, dispatch } = useStore();
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) {
        if (e.key === 'Escape') el.blur();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === 'Escape') { setHelpOpen(false); onCloseAll(); return; }
      if (e.key === '?') { setHelpOpen((v) => !v); e.preventDefault(); return; }
      if (helpOpen || anyOverlayOpen) return;

      if (e.key === 'n') { onNewTask(); e.preventDefault(); return; }
      if (e.key === 'r') { onRefresh(); e.preventDefault(); return; }
      if (e.key === '/') {
        const search = document.querySelector<HTMLInputElement>('#content .bd-search, #content input[type="text"]');
        if (search) { search.focus(); search.select?.(); }
        e.preventDefault();
        return;
      }

      const tabs = getTabsForRole(user.role, user.name);
      if (/^[1-9]$/.test(e.key)) {
        const t = tabs[Number(e.key) - 1];
        if (t) dispatch({ type: 'switchTab', tab: t.id });
        e.preventDefault();
        return;
      }
      if (e.key === '[' || e.key === ']') {
        const cur = tabs.findIndex((t) => t.id === state.activeTab);
        const next = e.key === ']' ? Math.min(tabs.length - 1, cur + 1) : Math.max(0, cur - 1);
        if (tabs[next]) dispatch({ type: 'switchTab', tab: tabs[next].id });
        e.preventDefault();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [user, state.activeTab, helpOpen, anyOverlayOpen, dispatch, onNewTask, onRefresh, onCloseAll]);

  // The keydown handler above already closes on Escape and Radix closes on Escape too;
  // both land on setHelpOpen(false), so the overlap is harmless. Note the handler ALSO
  // calls onCloseAll(), which is the pre-existing behaviour of Escape-with-help-open
  // and is deliberately left alone.
  return (
    <Overlay id="shortcut-help" show={helpOpen} onClose={() => setHelpOpen(false)}
      width={420} title="Keyboard shortcuts">
      {/* <kbd> is styled by an ELEMENT rule in the legacy layer, not a class, and it is
          the only place in the app that uses the tag. Left as-is deliberately: styling a
          bare element is the right call for something that appears once, and inlining it
          here would mean repeating the same utilities on every row. */}
      <div className="mb-1 mt-2.5 flex flex-col gap-[7px]">
        {ROWS.map(([k, d]) => (
          <div className="flex items-center gap-3 text-[13px]" key={k}>
            <kbd>{k}</kbd><span>{d}</span>
          </div>
        ))}
      </div>
      <ModalActions>
        <ActionButton onClick={() => setHelpOpen(false)}>Close</ActionButton>
      </ModalActions>
    </Overlay>
  );
}
