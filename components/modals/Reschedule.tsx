'use client';

// Confirm dialog for a board drag-to-reschedule. Port of openRescheduleConfirm /
// confirmReschedule (v27.49).
//
// Every move is confirmed, with the exact date shown and editable, before anything is
// written. A drag is an imprecise gesture and this rewrites a real client deadline —
// "This Week" in particular is a range, so the column can only propose a day and the
// person has to agree to the actual one.

import { useState } from 'react';
import Overlay from './Overlay';
import { TextField } from '@/components/ui/field';
import { ActionButton, ModalActions } from '@/components/ui/action';
import { fmtDate } from '@/lib/format';
import type { Task } from '@/lib/types';

export default function RescheduleModal({
  task, targetIso, onClose, onConfirm,
}: {
  task: Task | null;
  targetIso: string;
  onClose: () => void;
  onConfirm: (task: Task, iso: string) => void;
}) {
  // RESET BY KEY, NOT BY EFFECT. This was `useEffect(() => setIso(targetIso), [targetIso,
  // task])` — the textbook "copy a prop into state" that React's set-state-in-effect rule
  // exists to catch: the first render after a drag showed the PREVIOUS target date, and the
  // effect corrected it a render later. On a control whose whole job is confirming a client
  // commitment date, showing the wrong date for a frame is the one thing it must not do.
  // AppShell keys this component on the task and the target, so a new drag mounts a fresh
  // one and useState simply starts from the right value.
  const [iso, setIso] = useState(targetIso);

  const show = !!task;
  return (
    <Overlay id="reschedule-modal" show={show} onClose={onClose}
      width={460} title="Reschedule task">
      {task && (
        <div>
          <div className="text-[13px] font-semibold mb-[2px]">{task.name}</div>
          <div className="text-[11px] text-[var(--gl-sub)] mb-[14px]">
            {task.account || task.project || ''} · currently due {task.dueDate ? fmtDate(task.dueDate) : 'no date'}
          </div>
          <TextField label="New due date" type="date" value={iso}
            onChange={(e) => setIso(e.target.value)} />
          <div className="mb-3 mt-1 rounded-md border border-[color-mix(in_oklab,var(--gl-amber)_28%,transparent)]
            bg-[color-mix(in_oklab,var(--gl-amber)_10%,transparent)] px-[11px] py-2 text-[11.5px] leading-[1.45] text-[#ffcf87]">
            ⚠️ This changes the <b>real due date in Zoho</b> for this client task.
          </div>
        </div>
      )}
      <ModalActions>
        <ActionButton onClick={onClose}>Cancel</ActionButton>
        <ActionButton look="primary" disabled={!iso}
          onClick={() => { if (task && iso) { onConfirm(task, iso); onClose(); } }}>
          Reschedule
        </ActionButton>
      </ModalActions>
    </Overlay>
  );
}
