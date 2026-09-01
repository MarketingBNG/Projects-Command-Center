'use client';

// The .btn family and the .modal-actions footer, on top of shadcn's Button.
//
// shadcn's own variants are keyed to --primary/--secondary and sized h-9/text-sm, which
// is visibly larger than this app's 12px buttons, so ActionButton pins the exact .btn
// geometry: 6px/14px padding, 12px medium text, --radius, a --border2 hairline and a
// --bg3 ground going --bg4 on hover. `primary` swaps to --accent/--accent2 and `danger`
// to the translucent red — the same three looks the CSS had.
//
// `border` is spelled out rather than relying on shadcn's outline variant, because
// preflight is deliberately not imported (see globals.css) and border-style therefore
// comes from Tailwind's @property default rather than a reset.
//
// Why route through Button at all instead of keeping <button className="btn">: the
// focus-visible ring, disabled handling and asChild composition come with it. .btn had
// no disabled styling whatsoever, so a busy "Create Task" still looked clickable.

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

// EVERY COLOUR IS DECLARED TWICE, ONCE BARE AND ONCE UNDER dark:. That is not
// redundancy, and removing the dark: half silently breaks these buttons in one theme.
//
// shadcn's `outline` variant includes `dark:border-input dark:bg-input/30`. twMerge
// resolves conflicts within a group, and it treats `dark:bg-*` as a DIFFERENT group from
// `bg-*` — so a plain `bg-[var(--gl-pill-bg)]` here does not displace the variant's
// `dark:bg-input/30`. The primary button rendered as a translucent grey slab instead of
// the accent until these twins were added; the computed style was `oklab(... / 0.3)`,
// which is `bg-input/30`.
//
// UPDATED Sep 2026: this note used to end "<html> always carries `dark` (the app has no
// light theme), so the dark rule always applies and always wins". That is no longer
// true — Glass and Glass dark both ship, and `dark` is on <html> only for the second.
// The twins now matter for the OPPOSITE reason: in the light theme the dark: half does
// not apply, so the bare half has to be complete on its own. Both halves are load
// bearing, one per theme.
const LOOKS = {
  default: 'border-[var(--gl-line2)] bg-[var(--gl-soft)] text-[var(--gl-ink)] hover:bg-[var(--gl-soft)] '
    + 'dark:border-[var(--gl-line2)] dark:bg-[var(--gl-soft)] dark:hover:bg-[var(--gl-soft)]',
  // hover:text-white is here for the same reason: the outline variant sets
  // hover:text-accent-foreground, which would fade the label off white on hover.
  primary: 'border-[var(--gl-acc-press)] bg-[var(--gl-pill-bg)] text-[var(--gl-pill-fg)] hover:bg-[var(--gl-acc-press)] hover:text-[var(--gl-pill-fg)] '
    + 'dark:border-[var(--gl-acc-press)] dark:bg-[var(--gl-pill-bg)] dark:hover:bg-[var(--gl-acc-press)]',
  danger: 'border-[color-mix(in_oklab,var(--gl-red)_30%,transparent)] bg-[color-mix(in_oklab,var(--gl-red)_10%,transparent)] text-[var(--gl-red)] hover:bg-[color-mix(in_oklab,var(--gl-red)_18%,transparent)] '
    + 'dark:border-[color-mix(in_oklab,var(--gl-red)_30%,transparent)] dark:bg-[color-mix(in_oklab,var(--gl-red)_10%,transparent)] dark:hover:bg-[color-mix(in_oklab,var(--gl-red)_18%,transparent)]',
} as const;

export function ActionButton({
  look = 'default', className, ...props
}: React.ComponentProps<typeof Button> & { look?: keyof typeof LOOKS }) {
  return (
    <Button
      variant="outline"
      className={cn(
        // PILLS at 44px, per the revamp: every button in the prototype is a 999px
        // capsule, and spec section 7 puts a 44px floor under every interactive element.
        // The old 6px/14px rectangle was 28px tall.
        'h-auto min-h-11 gap-1.5 rounded-full border px-[18px] py-2',
        'text-[12.5px] font-medium shadow-none transition-[background-color,border-color] duration-150',
        LOOKS[look],
        className,
      )}
      {...props}
    />
  );
}

/** The footer rule: right-aligned buttons above a --border divider. Was .modal-actions. */
export function ModalActions({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-[18px] flex justify-end gap-2 border-t border-[var(--gl-line)] pt-[14px]">
      {children}
    </div>
  );
}
