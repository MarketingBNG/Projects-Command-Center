'use client';

// A custom listbox, replacing every native <select> in the app.
//
// WHY, since a native select is normally the right answer: it cannot be themed to match
// glass (spec §6). The control itself can be styled, but the POPUP cannot — the option
// list is drawn by the operating system, so on a translucent card the field is glass and
// the list that drops out of it is an opaque grey rectangle in the platform's own colours.
// This app already carries a note about that, at SelectField in components/ui/field.tsx:
// `[&>option]:bg-…` was needed because color-scheme alone left the popup lighter than the
// control on Windows Chrome. That was patching the same wound.
//
// WHAT REPLACING IT COSTS, and what is therefore rebuilt here by hand: a native select is
// keyboard-complete for free. Everything below is that behaviour, and each line of it is
// a thing that silently disappears the day someone swaps in a styled <div>:
//   * role="listbox" / role="option" with aria-selected, and aria-activedescendant so a
//     screen reader follows the highlight without focus leaving the list
//   * ↑ ↓ Home End to move, Enter or Space to choose, Esc to cancel
//   * FOCUS RETURNS TO THE TRIGGER on close, every path — choose, cancel, click away.
//     This is the one that is easy to miss and worst to lose: without it a keyboard user
//     who opens a filter is dumped back at the top of the document.
//   * click-outside to dismiss, and the highlight starting on the CURRENT value rather
//     than at the top, so ↓ from a selected option means "the next one".
//
// NOT Radix Select, even though radix-ui is a dependency and components/ui/menu.tsx uses
// its DropdownMenu. Radix Select portals its content and manages a scroll-locked
// positioning layer; these are 5-option filters sitting inline in a toolbar, and the
// portal would put them in front of the modals that some of them live inside.

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface Option { value: string; label: string }

export function Listbox({
  value, options, onChange, ariaLabel, title, className, placeholder,
}: {
  value: string;
  options: Option[];
  onChange: (v: string) => void;
  /** Required. A bare combobox with no name is announced as "button", which is the same
   *  defect the native select did not have. */
  ariaLabel: string;
  title?: string;
  className?: string;
  /** Shown when `value` matches no option — an empty filter, mainly. */
  placeholder?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selectedIndex = useMemo(
    () => Math.max(0, options.findIndex((o) => o.value === value)),
    [options, value]);
  const current = options.find((o) => o.value === value);

  /** Every close path goes through here, so focus return cannot be forgotten on one of
   *  them. `toTrigger` is false only for a click elsewhere, where stealing focus back
   *  would fight the thing the user just clicked. */
  const close = (toTrigger = true) => {
    setOpen(false);
    if (toTrigger) triggerRef.current?.focus();
  };

  // Open positions the highlight on the CURRENT value, not on index 0.
  const openList = () => { setActive(selectedIndex); setOpen(true); };

  // Focus moves INTO the list on open, which is what makes the arrow keys land here
  // rather than scrolling the page. aria-activedescendant then reports the highlight, so
  // the listbox keeps DOM focus while the announced item changes.
  useEffect(() => { if (open) listRef.current?.focus(); }, [open]);

  // Click-outside. Pointerdown rather than click: a click that starts inside and ends
  // outside (a drag off a row) should not count as dismissing.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (listRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      close(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(options.length - 1, i + 1)); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); return; }
    if (e.key === 'Home') { e.preventDefault(); setActive(0); return; }
    if (e.key === 'End') { e.preventDefault(); setActive(options.length - 1); return; }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const o = options[active];
      if (o) onChange(o.value);
      close();
    }
  };

  return (
    <div className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        title={title}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? close() : openList())}
        onKeyDown={(e) => {
          // ↓ or Enter on a CLOSED trigger opens it, the way a native select does.
          if (!open && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            openList();
          }
        }}
        className={cn(
          `flex min-h-11 cursor-pointer appearance-none items-center gap-1.5 rounded-full
           border border-[var(--gl-line)] bg-[var(--gl-nav-bg)] gl-blur px-3 text-[12px]
           text-[var(--gl-ink)] transition-colors hover:bg-[var(--gl-soft)]`,
          className,
        )}
      >
        <span className="truncate">{current?.label ?? placeholder ?? ''}</span>
        <ChevronDown size={13} aria-hidden className="shrink-0 text-[var(--gl-sub)]" />
      </button>

      {open && (
        <div
          ref={listRef}
          role="listbox"
          tabIndex={-1}
          aria-label={ariaLabel}
          aria-activedescendant={`${id}-${active}`}
          onKeyDown={onKey}
          className="absolute right-0 z-[150] mt-1.5 max-h-[320px] min-w-full overflow-y-auto
            rounded-2xl border border-[var(--gl-line)] bg-[var(--gl-nav-bg)] gl-blur p-1.5
            shadow-[var(--gl-shadow)] outline-none"
        >
          {options.map((o, i) => (
            <div
              key={o.value}
              id={`${id}-${i}`}
              role="option"
              aria-selected={o.value === value}
              onPointerEnter={() => setActive(i)}
              onClick={() => { onChange(o.value); close(); }}
              className={cn(
                `flex min-h-11 cursor-pointer items-center whitespace-nowrap rounded-xl px-3
                 text-[13px]`,
                i === active ? 'bg-[var(--gl-soft)] text-[var(--gl-ink)]' : 'text-[var(--gl-sub)]',
                o.value === value && 'font-semibold text-[var(--gl-ink)]',
              )}
            >
              {o.label}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
