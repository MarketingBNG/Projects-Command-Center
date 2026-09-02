"use client"

import * as React from "react"
import { Tooltip as TooltipPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"

// THE TOOLTIP HAD NO READABLE TEXT IN IT, in either theme, and had not since the glass
// revamp. shadcn ships this as `bg-foreground text-background` — an inverted chip, dark
// on light and light on dark, which is correct for a stock shadcn palette.
//
// It is not correct here. globals.css maps --sc-background to --gl-canvas, and --gl-canvas
// is not a colour: it is four stacked radial-gradients over a linear base. As a background
// that is exactly right and it is why the canvas looks the way it does. As a `color` it is
// invalid, so `text-background` set nothing at all and the text fell back to the inherited
// ink — dark grey — on a --gl-ink box, which is dark navy. Dark on dark. The tooltip
// opened, sized itself to the text, and showed a blank plaque.
//
// Nothing caught it because a tooltip is open for a moment under a cursor and appears in
// no screenshot: tools/visual/shoot.mjs is keyboard-only by design and never hovers.
//
// So it grounds on --gl-pop with --gl-ink on top, like every other floating surface in
// this app (see ed9f798). Not inverted any more, which is a visible change and the right
// one: an inverted chip has to invent its own two colours, and inventing them from tokens
// that mean something else is what broke this.

function TooltipProvider({
  delayDuration = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  )
}

function Tooltip({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />
}

function TooltipTrigger({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

function TooltipContent({
  className,
  sideOffset = 0,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "z-50 w-fit origin-(--radix-tooltip-content-transform-origin) animate-in rounded-md border border-[var(--gl-line)] bg-[var(--gl-pop)] gl-blur px-3 py-1.5 text-xs text-balance text-[var(--gl-ink)] shadow-[var(--gl-shadow)] fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
          className
        )}
        {...props}
      >
        {children}
        {/* The arrow has to carry the same ground as the plaque, and it is a rotated
            square rather than a path here — so it takes the border on two sides only,
            which is what makes it read as part of the box instead of a diamond stuck to
            it. `fill` is set as well as `background` because Radix renders an <svg>. */}
        <TooltipPrimitive.Arrow className="z-50 size-2.5 translate-y-[calc(-50%_-_2px)] rotate-45 rounded-[2px] border-b border-r border-[var(--gl-line)] bg-[var(--gl-pop)] fill-[var(--gl-pop)]" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
