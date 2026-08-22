// Client side of the shared priority order. Port of loadPriorityOrder / pushPriorityOrder
// (public/index.html:3559-3586, v27.64/70, hardened v27.72).
//
// The subtle part is the push-pending guard. A periodic GET that lands while a drag is
// still being saved would overwrite the optimistic local order with the server's older
// copy — the row the user just dragged would visibly jump back, then jump forward again
// when the push completed. While any push is in flight the local order is authoritative.

import type { PriorityOrder } from './sort.ts';

const LS_KEY = 'priority_order';
let pushPending = 0;

function readLocal(): PriorityOrder {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}') || {}; } catch { return {}; }
}
function writeLocal(order: PriorityOrder) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(order)); } catch { /* private mode: memory only */ }
}

/** Server order, or the last-known local copy when offline. Null = a push is in flight,
 *  so the caller must keep what it has. */
export async function loadPriorityOrder(): Promise<PriorityOrder | null> {
  if (pushPending) return null;
  try {
    const r = await fetch('/api/priority-order', { cache: 'no-store' });
    if (r.ok && !pushPending) {
      const server = await r.json().catch(() => null);
      if (server && typeof server === 'object' && !pushPending) {
        writeLocal(server as PriorityOrder);
        return server as PriorityOrder;
      }
    }
  } catch { /* fall through to the cache */ }
  return readLocal();
}

export interface PushResult { ok: boolean; message?: string }

/** Share the changed entries. Only the moved box's ids are sent, so two leaders
 *  reordering different people merge server-side rather than clobbering each other. */
export async function pushPriorityOrder(set: PriorityOrder, merged: PriorityOrder): Promise<PushResult> {
  pushPending += 1;
  writeLocal(merged);
  try {
    const r = await fetch('/api/priority-order', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ set }),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      return { ok: false, message: j.message || j.error || String(r.status) };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  } finally {
    pushPending = Math.max(0, pushPending - 1);
  }
}

/** True while a reorder is still being saved — a poll must not overwrite local state. */
export const isPushPending = () => pushPending > 0;
