import type { Channel } from './inbox.js';

/** Whole days in the time zone of the business. The last one is today. */
export const REPORT_DAYS = [7, 30, 90] as const;
export type ReportDays = (typeof REPORT_DAYS)[number];

/**
 * Every figure comes from stored records. Amounts are in the minor unit. Orders paid in a
 * provider's test mode are left out everywhere.
 */
export interface ReportDto {
  days: ReportDays;
  currency: string;
  timezone: string;
  /** Total of orders that were fully paid in the period, minus all their refunds. */
  revenue: number;
  /** The same for the period before, up to the same time of day. */
  previousRevenue: number;
  /** Orders fully paid in the period and not fully refunded. */
  paidOrders: number;
  previousPaidOrders: number;
  /** `date` is YYYY-MM-DD. Days without revenue are included. */
  daily: { date: string; revenue: number; paidOrders: number }[];

  /** Conversations in which the customer wrote during the period, and what became of them. */
  funnel: {
    enquiries: number;
    /** The customer is now a qualified lead or a customer, or ordered in the period. */
    qualified: number;
    /** With an order made from the conversation in the period, and not cancelled. */
    ordered: number;
    /** Of those, with an order that is fully paid. */
    paid: number;
  };
  /** `null` stands for orders without a conversation. They have no enquiries. */
  channels: {
    channel: Channel | null;
    enquiries: number;
    ordered: number;
    /** Orders created in the period and not cancelled. */
    orders: number;
    /** What these orders brought in so far, if they are fully paid, minus refunds. */
    revenue: number;
  }[];

  orders: {
    /** Created in the period, also if they were cancelled later. */
    created: number;
    createdByAgents: number;
    /** These happened in the period, whenever the order was created. */
    cancelled: number;
    returned: number;
    deliveryFailed: number;
    /** Median from creation to the first shipment, or delivery without one. */
    medianHoursToShip: number | null;
    shipped: number;
  };
  /** Best sellers among the orders behind `revenue`: at sale prices, without returned pieces. */
  products: { variantId: string; productId: string; name: string; sold: number; sales: number }[];

  money: {
    /** Credited to orders in the period, deposits included. */
    received: { method: string; amount: number; count: number }[];
    refunded: number;
    refunds: number;
    /** Money at a provider that did not fit its order, noticed in the period. */
    problems: number;
    problemsOpen: number;
    /** On all open orders, now. */
    outstanding: number;
  };
  /** Due in the period and until now, without cancelled ones. */
  followUps: { due: number; done: number };
  ai: {
    /** Attempts to answer customers. */
    answered: number;
    handedOff: number;
    failed: number;
    /** All use of agents, tests included, in millionths of a US dollar. */
    costMicros: number;
  };
  /** Variants whose quantity differs from their recorded changes, now. */
  stockMismatches: number;
}
