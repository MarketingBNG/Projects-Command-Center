'use client';

// The per-person card shell: header (avatar, name, role, counts) plus a rows region.
//
// WHY IT EXISTS — this is the interdependency reduction, not just a restyle.
// MemberTaskBox and ActivityView each carried their OWN copy of this markup:
// .member-task-box > .mtb-header > .mtb-info/.mtb-name/.mtb-role + .mtb-counts/
// .mtb-pct/.mtb-sub > .mtb-tasks. Two copies of a card whose container owns a
// content-visibility contract is exactly the thing that drifts — and the CSS warns, at
// length, that adding a wrapper element or nesting one of these inside another
// contained element breaks scrolling, sticky positioning and Ctrl+F. With one shell,
// there is one place that can get that wrong instead of two.
//
// .member-task-box IS KEPT on the container, and only for its containment:
//
//     .member-task-box { content-visibility: auto; contain-intrinsic-size: auto 320px }
//
// That pair is the app's zero-JS virtualisation, and the ~40 lines of reasoning behind
// it — why it was chosen over JS windowing, and the sticky/containment collision it
// implies — live next to it in globals.css. Expressing it as
// [content-visibility:auto] here would work but would strand that reasoning, so the
// class stays as the single carrier of the contract. Everything else is utilities.

import { cn } from '@/lib/utils';
import { Avatar } from '@/components/ui/layout';

export function MemberCard({ className, children }: {
  className?: string; children: React.ReactNode;
}) {
  return (
    // break-inside-avoid was in the original rule: these cards sit in a CSS grid that
    // can column-break, and a card split across a break is unreadable.
    <div className={cn(
      'member-task-box overflow-hidden rounded-[var(--radius2)] border',
      'border-[var(--gl-line)] bg-[var(--gl-card)] gl-blur [break-inside:avoid]',
      className,
    )}>
      {children}
    </div>
  );
}

/**
 * The card header. `count`/`sub` are the right-hand pair — MemberTaskBox shows a
 * completion percentage over "done/total", ActivityView shows a task count over
 * "active"/"quiet". Both are just a big value and a small label, so the shell takes
 * them as content rather than trying to model either meaning.
 */
export function MemberCardHeader({
  initials, avatarStyle, name, role, count, countColor, sub,
}: {
  initials: React.ReactNode;
  avatarStyle?: React.CSSProperties;
  name: React.ReactNode;
  role: React.ReactNode;
  count: React.ReactNode;
  /** Driven by progColor() or a fixed token, so it stays an inline style. */
  countColor?: string;
  sub: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2.5 border-b border-[var(--gl-line)]
      bg-[var(--gl-soft)] px-[14px] py-2.5">
      <Avatar initials={initials} style={avatarStyle} />
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-semibold text-[var(--gl-ink)]">{name}</div>
        <div className="text-[10px] text-[var(--gl-sub)]">{role}</div>
      </div>
      <div className="shrink-0 text-right">
        <div
          className="font-[family-name:var(--mono)] text-[15px] font-bold leading-none"
          style={countColor ? { color: countColor } : undefined}
        >
          {count}
        </div>
        <div className="text-[10px] text-[var(--gl-sub)]">{sub}</div>
      </div>
    </div>
  );
}

/**
 * The rows region. Was .mtb-tasks, which only ever set padding:0.
 *
 * SCROLLS AT 320px. Without a cap, one person with forty open tasks produces a card
 * several screens tall, which pushes every other person off the page — on a grid whose
 * whole point is comparing people side by side, the longest list wins the layout. The
 * cap keeps every card a comparable height and moves the overflow inside.
 *
 * 320px is chosen to match `contain-intrinsic-size: auto 320px` on .member-task-box in
 * globals.css: that value is the browser's first-paint size estimate for a card whose
 * content is skipped, so a real height near it means less scrollbar jump on the way
 * down. Change one and the other should follow.
 *
 * overscroll-contain stops a flick that reaches the bottom of this list from continuing
 * on to scroll the page — with cards this dense that scroll-chaining is disorienting.
 */
export function MemberCardBody({ children }: { children: React.ReactNode }) {
  return <div className="max-h-[320px] overflow-y-auto overscroll-contain">{children}</div>;
}

/** .mtb-empty — the italic "nothing here" line inside a card. */
export function MemberCardEmpty({ children }: { children: React.ReactNode }) {
  return (
    <div className="px-[14px] py-2.5 text-[12px] italic text-[var(--gl-sub)]">{children}</div>
  );
}

/**
 * .mtb-add — the dashed quick-add footer. Only rendered where writing is allowed.
 *
 * `border-0` before `border-t border-dashed` is REQUIRED, not tidiness. Tailwind's
 * border-<style> utilities set border-style on all four sides, and preflight — which
 * would zero the widths — is deliberately not imported here (see globals.css). So
 * without border-0 the other three sides inherit the browser default `medium` width and
 * the footer renders as a full dashed box instead of a single dashed rule along the top.
 * Any border-dashed/dotted/solid utility in this codebase needs the same treatment.
 */
export function MemberCardAdd({ onClick, children }: {
  onClick: (e: React.MouseEvent) => void; children: React.ReactNode;
}) {
  return (
    <div
      onClick={onClick}
      className="cursor-pointer select-none rounded-b-[var(--radius2)] border-0 border-t border-dashed
        border-[var(--gl-line)] px-[14px] py-1.5 text-center text-[11px] text-[var(--gl-sub)]
        transition-colors hover:bg-[color-mix(in_oklab,var(--gl-link)_6%,transparent)] hover:text-[var(--gl-link)]"
    >
      {children}
    </div>
  );
}

/**
 * .team-section-body — the auto-filling grid these cards sit in.
 *
 * This is the container the containment note in globals.css is about: it must NOT be
 * given containment itself, and no wrapper may be inserted between it and the cards.
 * The 300px minimum is what keeps a card wide enough for a task name plus its chips.
 */
export function TeamGrid({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-2 pb-1 pt-2">
      {children}
    </div>
  );
}
