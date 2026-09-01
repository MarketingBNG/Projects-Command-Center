'use client';

// The glass dropdown surface, used by the topbar's More button and its profile menu.
//
// BUILT ON RADIX, NOT HAND-ROLLED. Spec §7 requires role="menu"/"menuitem", arrow-key
// navigation, Esc to close and focus RETURNED to the trigger — and the last of those is
// the one that is quietly hard: it has to survive the item being removed from the DOM by
// the very click that closed the menu. radix-ui is already a dependency (Tooltip, Dialog
// and Command all sit on it), so the choice here is between using the implementation that
// is already in the bundle and writing a second, worse one.
//
// What this file adds is the SURFACE: --gl- tokens, the 44px hit floor, and the blur.
// `backdrop-filter` is applied unconditionally because --gl-blur is 0px in reduce-
// transparency mode, so there is nothing to branch on.

import { DropdownMenu as M } from 'radix-ui';
import { cn } from '@/lib/utils';

export const Menu = M.Root;
export const MenuTrigger = M.Trigger;

export function MenuContent({
  className, align = 'end', sideOffset = 8, ...props
}: React.ComponentProps<typeof M.Content>) {
  return (
    <M.Portal>
      <M.Content
        align={align}
        sideOffset={sideOffset}
        // z-[150] sits between the settings drawer (z-100) and the modals (z-200), which
        // is the ordering components/modals/Overlay.tsx and SettingsPanel.tsx already
        // agreed on. A menu opened over the drawer must be in front of it; a modal must
        // be in front of both.
        className={cn(
          `z-[150] min-w-[220px] rounded-[18px] border border-[var(--gl-line)]
           bg-[var(--gl-nav-bg)] gl-blur p-1.5 text-[var(--gl-ink)] shadow-[var(--gl-shadow)]`,
          className,
        )}
        {...props}
      />
    </M.Portal>
  );
}

export function MenuItem({ className, ...props }: React.ComponentProps<typeof M.Item>) {
  return (
    <M.Item
      // min-h-11 is 44px on this spacing scale (--spacing is 4px, not 0.25rem — see the
      // note in globals.css). Spec §7 puts a 44px floor under every interactive element,
      // and a menu row is the easiest place to lose it.
      className={cn(
        `flex min-h-11 cursor-pointer select-none items-center justify-between gap-4
         rounded-xl px-3 text-[13px] text-[var(--gl-sub)] outline-none
         data-[highlighted]:bg-[var(--gl-soft)] data-[highlighted]:text-[var(--gl-ink)]`,
        className,
      )}
      {...props}
    />
  );
}

export function MenuLabel({ className, ...props }: React.ComponentProps<typeof M.Label>) {
  return (
    // 12px, not 10 or 11. The type floor in spec §7 is absolute and explicitly includes
    // uppercase labels and monospace counts, which are exactly where it gets broken.
    <M.Label
      className={cn('px-3 pb-1 pt-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--gl-sub)]', className)}
      {...props}
    />
  );
}

export function MenuSeparator({ className, ...props }: React.ComponentProps<typeof M.Separator>) {
  return <M.Separator className={cn('my-1.5 h-px bg-[var(--gl-line2)]', className)} {...props} />;
}

/** A count on the right-hand side of a menu row. Tabular, so a column of them lines up. */
export function MenuCount({ children }: { children: React.ReactNode }) {
  return (
    <span className="font-[var(--mono)] text-[12px] tabular-nums text-[var(--gl-sub)]">{children}</span>
  );
}
