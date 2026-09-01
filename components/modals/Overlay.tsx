'use client';

// The one modal shell, backed by shadcn's Dialog (Radix underneath).
//
// It replaces three hand-rolled copies of the same div-in-a-div — one in Modals.tsx, an
// identical one in Requests.tsx, and an inlined variant in Reschedule.tsx — which had
// already drifted: two applied `width` as `width`, the third as `maxWidth`.
//
// The look is the glass revamp's card: a 22px radius on a --gl-line hairline over
// --gl-card with the blur, 24px padding, 520px default, 95vw cap, 85vh cap with
// overflow-y auto, and a 16px/600 title with 18px beneath it.
//
// What Radix adds, and the reason for the swap: Escape closes, focus is trapped and
// returned to whatever opened the dialog, background scroll locks, and the dialog is
// announced with a real role and title. None of that existed before.
//
// Two things that are easy to get wrong here:
//
//   * z-[200], not shadcn's z-50. #settings-panel in the legacy layer is z-index:100,
//     so a z-50 dialog opens BEHIND the settings drawer. 200 is what .overlay used,
//     which also keeps the token-expired banner (400) and toasts (500) above it.
//
//   * `border` is spelled with an explicit width and colour. Preflight is not imported
//     (see globals.css), so there is no `border-style: solid` reset to lean on.
//
// One behavioural change worth naming: the old shell kept every modal mounted and
// toggled a `show` class, so a closed modal's markup stayed in the DOM. Radix unmounts
// on close, animating the exit first, so the transition still plays — but a closed
// modal's inputs no longer exist. Every caller already resets its form in an effect
// keyed on `show`, so nothing depended on that retention.

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export default function Overlay({
  id, show, onClose, title, children, width = 520,
}: {
  id: string;
  show: boolean;
  onClose: () => void;
  /** The dialog's accessible title. Required by Radix, and it replaces the <h3> each
   *  caller used to render itself. */
  title: React.ReactNode;
  children: React.ReactNode;
  /** Max width in px. The old shell used a hard 520px `width`; as a max it behaves
   *  identically above that and stops overflowing narrow viewports below it. */
  width?: number;
}) {
  return (
    <Dialog open={show} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        id={id}
        style={{ maxWidth: width }}
        className="z-[200] grid max-h-[85vh] w-[95vw] gap-0 overflow-y-auto
                   rounded-[22px] border border-[var(--gl-line)]
                   bg-[var(--gl-card)] gl-blur p-6 text-[var(--gl-ink)] shadow-[var(--gl-shadow)]"
        // The scrim is LIGHTER on the light theme. rgba(0,0,0,.65) was tuned against a
        // near-black page; over the pale glass canvas it reads as the lights going out,
        // and the blur is doing most of the separating work anyway. The dark theme keeps
        // a heavier one because a thin scrim there does not separate at all. Values from
        // the prototype's palBackStyle: .25 light, .5 dark.
        overlayClassName="z-[200] bg-black/25 backdrop-blur-[4px] dark:bg-black/50"
        // No X in the corner: the old shell had none, and every modal here already ends
        // in an explicit Cancel or Close. Adding one would be a visible change to a
        // component whose whole point is that nothing looks different.
        showCloseButton={false}
      >
        <DialogHeader className="mb-[18px] space-y-0 text-left">
          <DialogTitle className="text-[16px] font-semibold leading-normal">{title}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
