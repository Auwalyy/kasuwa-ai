import type { Order } from './order.model.js';

/** Whether money for this order is still expected. */
export const isPayable = (
  o: Pick<Order, 'status' | 'paymentStatus' | 'fulfilmentStatus'>,
): boolean =>
  o.status === 'open' &&
  o.fulfilmentStatus !== 'returned' &&
  (o.paymentStatus === 'unpaid' || o.paymentStatus === 'partially_paid');

/** What is still to be paid. */
export const balanceOf = (
  o: Pick<Order, 'status' | 'paymentStatus' | 'fulfilmentStatus' | 'total' | 'paidAmount'>,
): number => (isPayable(o) ? o.total - o.paidAmount : 0);
