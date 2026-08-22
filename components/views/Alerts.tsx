'use client';

// Port of renderAlerts (index.html:3587-3606). Full-access only; the tab is not even
// offered to a manager or member (getTabsForRole), and this re-checks anyway rather
// than trusting the nav to be the boundary.

import { fmtDate } from '@/lib/format';
import { getAlertTasks } from '@/lib/tasks';
import { getDisplayLabel, isFullAccess } from '@/lib/roles';
import type { CurrentUser, Task } from '@/lib/types';

/** The 3px left edge that says why a card is an alert. Was .alert-card.a-*. */
const ALERT_EDGE: Record<string, string> = {
  'a-ov': 'border-l-[3px] border-l-[var(--red)]',
  'a-dt': 'border-l-[3px] border-l-[var(--yellow)]',
  'a-req': 'border-l-[3px] border-l-[var(--purple)]',
  'a-block': 'border-l-[3px] border-l-[var(--orange)]',
};

export default function Alerts({
  user, tracked, onOpen,
}: {
  user: CurrentUser; tracked: Task[]; onOpen: (id: string) => void;
}) {
  if (!isFullAccess(user.role)) {
    return (
      <div>
        <div className="flex h-full flex-col items-center justify-center gap-2.5
          text-[14px] text-[var(--text3)]">
          <div className="text-[32px]">🔒</div><div>Full-access only</div>
        </div>
      </div>
    );
  }

  const alerts = getAlertTasks(tracked);
  const tabLabel = getDisplayLabel(user.role, user.name, 'alertsTab') || 'Alerts';

  return (
    <div>
      <div className="mb-3 flex items-center gap-2.5">
        <h2 className="text-[15px] font-semibold text-[var(--text)]">{tabLabel}</h2>
        <span className="rounded-[10px] border border-[var(--border)] bg-[var(--bg3)]
          px-2 py-0.5 text-[11px] text-[var(--text3)]">{alerts.length}</span>
      </div>
      {alerts.length ? alerts.map((a, i) => (
        <div
          key={`${a.type}-${a.task.zohoTaskId}-${i}`}
          onClick={() => onOpen(a.task.zohoTaskId)}
          // The 3px left rule encodes WHY the card is here, so the colour map has to
          // survive the port: a-ov overdue, a-dt due today, a-req a member request,
          // a-block blocked. These were .alert-card.a-* compound selectors; a compound
          // selector has no utility equivalent, so the branch moves into the markup.
          className={`mb-2 flex cursor-pointer gap-3 rounded-[var(--radius2)]
            border border-[var(--border)] bg-[var(--bg2)] p-[14px]
            transition-colors duration-150 hover:bg-[var(--bg3)] ${ALERT_EDGE[a.type] ?? ''}`}
        >
          <div className="shrink-0 text-[22px]">{a.icon}</div>
          <div className="flex-1">
            <div className="mb-0.5 text-[13px] font-semibold text-[var(--text)]">{a.title}</div>
            <div className="text-[12px] leading-[1.5] text-[var(--text2)]">{a.desc}</div>
            {/* .ac-meta was in the harness's volatile list at one point; it carries a
                date, not a clock, so it is stable and captured. */}
            <div className="mt-[5px] text-[11px] text-[var(--text3)]">
              {fmtDate(a.task.dueDate)} · {a.task.account || ''}
            </div>
          </div>
        </div>
      )) : (
        <div className="px-5 py-[50px] text-center text-[var(--text3)]">
          <div className="mb-2.5 text-[42px]">✅</div>
          <div className="mb-1.5 text-[15px] font-semibold text-[var(--text2)]">All clear</div>
          <div>No alerts right now.</div>
        </div>
      )}
    </div>
  );
}
