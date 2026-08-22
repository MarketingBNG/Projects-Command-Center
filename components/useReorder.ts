'use client';

// The drag-to-reorder handler shared by the day tabs. Port of canReorder / reorderDrop
// (public/index.html:3589-3620, v27.64/70/71).
//
// Two rules the original is explicit about, both kept:
//   * Only leaders may reorder, and only on Today / Tomorrow / This Week. Elsewhere the
//     rows are not draggable at all, so the affordance matches the permission instead of
//     offering a drag that would be refused.
//   * The update is optimistic. The local order is applied and rendered immediately, then
//     shared. A reorder that waited for a round trip would feel broken on a drag.
//
// A manager's reorder is additionally scoped server-side to their own team; ids outside
// it are dropped there rather than here, so the client cannot widen its own scope.

import { useCallback } from 'react';
import { useToast } from './Toast';
import { useStore } from '@/lib/store';
import { isFullAccess, isManager } from '@/lib/roles';
import { pushPriorityOrder } from '@/lib/priority-client';
import { reorderIds } from '@/lib/sort';
import type { CurrentUser } from '@/lib/types';

const REORDERABLE_TABS = ['today', 'tomorrow', 'week'];

export function useReorder(user: CurrentUser) {
  const { state, dispatch } = useStore();
  const toast = useToast();
  const allowed = (isFullAccess(user.role) || isManager(user.role))
    && REORDERABLE_TABS.includes(state.activeTab);

  const onReorder = useCallback(async (ids: string[], dragId: string, targetId: string) => {
    const set = reorderIds(ids, dragId, targetId);
    if (!set) return;
    const merged = { ...(state.priorityOrder || {}), ...set };
    dispatch({ type: 'setPriorityOrder', order: merged });
    dispatch({ type: 'setSort', sort: 'manual' });   // show the order you just set
    const res = await pushPriorityOrder(set, merged);
    if (!res.ok) toast('Order saved on this device, but not shared — ' + (res.message || ''), 'warn');
  }, [state.priorityOrder, dispatch, toast]);

  return allowed ? onReorder : undefined;
}
