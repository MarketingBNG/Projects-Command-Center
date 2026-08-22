'use client';

// The one modal shell, backed by shadcn's Dialog (Radix underneath).
//
// It replaces three hand-rolled copies of the same div-in-a-div — one in Modals.tsx, an
// identical one in Requests.tsx, and an inlined variant in Reschedule.tsx — which had
// already drifted: two applied `width` as `width`, the third as `maxWidth`.
//
// The look is matched to the .overlay/.modal rules it replaces, declaration by
// declaration: rgba(0,0,0,.65) backdrop with blur(4px) at z-index 200, a --bg2 card on a
// 1px --border hairline at --radius2, 24px padding, 520px default, 95vw cap, 85vh cap
// with overflow-y auto, and a 16px/600 title with 18px beneath it.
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
        className="z-[200] grid w-[95vw] max-h-[85vh] gap-0 overflow-y-auto
                   rounded-[var(--radius2)] border border-[var(--border)]
                   bg-[var(--bg2)] p-6 text-[var(--text)] shadow-[var(--shadow2)]"
        overlayClassName="z-[200] bg-black/65 backdrop-blur-[4px]"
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
