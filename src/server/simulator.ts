import { EventEmitter } from 'node:events';
import { getDb } from './db.js';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: 'ACCEPTED',
  ACCEPTED: 'PREPARING',
  PREPARING: 'OUT_FOR_DELIVERY',
  OUT_FOR_DELIVERY: 'DELIVERED',
};

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(100);

let simulatorTimer: NodeJS.Timeout | null = null;

export function advanceOrderStatuses(): number {
  const db = getDb();
  const activeOrders = db
    .prepare(
      `SELECT id, user_id, status FROM orders WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')`
    )
    .all() as Array<{ id: string; user_id: string; status: OrderStatus }>;

  let updated = 0;
  const now = new Date().toISOString();

  for (const row of activeOrders) {
    const next = NEXT_STATUS[row.status];
    if (!next) continue;
    db.prepare(`UPDATE orders SET status = ?, updated_at = ? WHERE id = ?`).run(
      next,
      now,
      row.id
    );
    const fullOrder = db
      .prepare(`SELECT * FROM orders WHERE id = ?`)
      .get(row.id) as Record<string, unknown>;
    orderEvents.emit('status', {
      userId: row.user_id,
      order: {
        ...fullOrder,
        items: JSON.parse((fullOrder.items_json as string) || '[]'),
      },
    });
    updated++;
  }
  return updated;
}

export function startOrderSimulator(intervalMs = 5000): void {
  if (simulatorTimer) return;
  simulatorTimer = setInterval(() => {
    try {
      advanceOrderStatuses();
    } catch {
      // ignore if db is not ready
    }
  }, intervalMs);
  simulatorTimer.unref();
}

export function stopOrderSimulator(): void {
  if (simulatorTimer) {
    clearInterval(simulatorTimer);
    simulatorTimer = null;
  }
}
