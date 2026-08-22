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
// redundancy, and removing the dark: half silently breaks these buttons.
//
// shadcn's `outline` variant includes `dark:border-input dark:bg-input/30`. twMerge
// resolves conflicts within a group, and it treats `dark:bg-*` as a DIFFERENT group
// from `bg-*` — so a plain `bg-[var(--accent)]` here does not displace the variant's
// `dark:bg-input/30`. <html> always carries `dark` (the app has no light theme), so
// the dark rule always applies and always wins. The primary button rendered as a
// translucent grey slab instead of accent blue until these twins were added; the
// computed style was `oklab(... / 0.3)`, which is `bg-input/30`, not `--accent`.
const LOOKS = {
  default: 'border-[var(--border2)] bg-[var(--bg3)] text-[var(--text)] hover:bg-[var(--bg4)] '
    + 'dark:border-[var(--border2)] dark:bg-[var(--bg3)] dark:hover:bg-[var(--bg4)]',
  // hover:text-white is here for the same reason: the outline variant sets
  // hover:text-accent-foreground, which would fade the label off white on hover.
  primary: 'border-[var(--accent2)] bg-[var(--accent)] text-white hover:bg-[var(--accent2)] hover:text-white '
    + 'dark:border-[var(--accent2)] dark:bg-[var(--accent)] dark:hover:bg-[var(--accent2)]',
  danger: 'border-[rgba(239,68,68,.3)] bg-[rgba(239,68,68,.1)] text-[var(--red)] hover:bg-[rgba(239,68,68,.18)] '
    + 'dark:border-[rgba(239,68,68,.3)] dark:bg-[rgba(239,68,68,.1)] dark:hover:bg-[rgba(239,68,68,.18)]',
} as const;

export function ActionButton({
  look = 'default', className, ...props
}: React.ComponentProps<typeof Button> & { look?: keyof typeof LOOKS }) {
  return (
    <Button
      variant="outline"
      className={cn(
        'h-auto gap-1.5 rounded-[var(--radius)] border px-[14px] py-[6px]',
        'text-xs font-medium shadow-none transition-[background-color,border-color] duration-150',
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
    <div className="mt-[18px] flex justify-end gap-2 border-t border-[var(--border)] pt-[14px]">
      {children}
    </div>
  );
}
