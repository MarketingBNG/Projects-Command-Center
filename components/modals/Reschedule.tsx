'use client';

// Confirm dialog for a board drag-to-reschedule. Port of openRescheduleConfirm /
// confirmReschedule (v27.49).
//
// Every move is confirmed, with the exact date shown and editable, before anything is
// written. A drag is an imprecise gesture and this rewrites a real client deadline —
// "This Week" in particular is a range, so the column can only propose a day and the
// person has to agree to the actual one.

import { useEffect, useState } from 'react';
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
  const [iso, setIso] = useState(targetIso);
  useEffect(() => { setIso(targetIso); }, [targetIso, task]);

  const show = !!task;
  return (
    <Overlay id="reschedule-modal" show={show} onClose={onClose}
      width={460} title="Reschedule task">
      {task && (
        <div>
          <div className="text-[13px] font-semibold mb-[2px]">{task.name}</div>
          <div className="text-[11px] text-[var(--text3)] mb-[14px]">
            {task.account || task.project || ''} · currently due {task.dueDate ? fmtDate(task.dueDate) : 'no date'}
          </div>
          <TextField label="New due date" type="date" value={iso}
            onChange={(e) => setIso(e.target.value)} />
          <div className="mb-3 mt-1 rounded-md border border-[rgba(245,158,11,.28)]
            bg-[rgba(245,158,11,.1)] px-[11px] py-2 text-[11.5px] leading-[1.45] text-[#ffcf87]">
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
