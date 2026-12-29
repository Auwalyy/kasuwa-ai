export interface CustomerDto {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  location: string | null;
  language: string;
  leadStatus: string;
  tags: string[];
  /** What an agent learned about what the customer wants to buy. */
  interest: CustomerInterestDto | null;
  /** Does not want automatic messages. Set by writing STOP, or by the team. */
  optedOut: boolean;
  createdAt: string;
}

export const BUYING_TIMES = ['now', 'this_week', 'later', 'unknown'] as const;
export interface CustomerInterestDto {
  wants: string;
  /** In the minor unit of the business's currency. */
  budget: number | null;
  timing: (typeof BUYING_TIMES)[number];
  updatedAt: string;
}

export interface CustomerNoteDto {
  id: string;
  text: string;
  authorName: string;
  createdAt: string;
}

export interface ImportResultDto {
  created: number;
  /** `row` counts from 1 and excludes the header. */
  errors: { row: number; message: string }[];
}

export interface VariantDto {
  id: string;
  name: string;
  sku: string | null;
  price: number;
  salePrice: number | null;
  quantity: number;
}

export interface ProductDto {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  attributes: { name: string; value: string }[];
  archived: boolean;
  variants: VariantDto[];
  createdAt: string;
}

export interface StockMovementDto {
  id: string;
  variantId: string;
  change: number;
  reason: string;
  actorName: string;
  createdAt: string;
}

export interface OrderItemDto {
  productId: string;
  variantId: string;
  name: string;
  sku: string | null;
  unitPrice: number;
  quantity: number;
  /** How many of them came back. */
  returnedQuantity: number;
  total: number;
}

export const PAYMENT_STATUSES = ['unpaid', 'partially_paid', 'paid', 'refunded'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const FULFILMENT_STATUSES = [
  'unfulfilled',
  'processing',
  'ready',
  'shipped',
  'delivery_failed',
  'delivered',
  'returned',
] as const;
export type FulfilmentStatus = (typeof FULFILMENT_STATUSES)[number];
/**
 * What can follow each status. Skipping steps is allowed, because small shops hand goods over
 * directly. `returned` is missing: only recording a return leads there.
 */
export const FULFILMENT_STEPS = {
  unfulfilled: ['processing', 'ready', 'shipped', 'delivered'],
  processing: ['ready', 'shipped', 'delivered'],
  ready: ['shipped', 'delivered'],
  shipped: ['delivered', 'delivery_failed'],
  delivery_failed: ['shipped', 'delivered'],
  delivered: [],
  returned: [],
} as const satisfies Record<FulfilmentStatus, readonly FulfilmentStatus[]>;
/** The goods are still at the business, so the order can be cancelled. */
export const NOT_SHIPPED: readonly FulfilmentStatus[] = ['unfulfilled', 'processing', 'ready'];

/** Lists of open orders that need someone. */
export const ORDER_VIEWS = [
  'to_pack',
  'to_ship',
  'delivery_failed',
  'to_collect',
  'part_paid',
  'unpaid_old',
] as const;
export type OrderView = (typeof ORDER_VIEWS)[number];

export interface OperationsDto {
  currency: string;
  views: Record<OrderView, number>;
  /** Money at a provider that did not fit its order. */
  paymentProblems: number;
  /** Still to be paid on open orders, in the minor unit. */
  outstanding: number;
}

/** A variant whose recorded stock changes do not add up to its quantity. */
export interface StockMismatchDto {
  productId: string;
  variantId: string;
  name: string;
  quantity: number;
  recorded: number;
}

export interface OrderDto {
  id: string;
  number: number;
  customer: { id: string | null; name: string; phone: string | null };
  items: OrderItemDto[];
  currency: string;
  subtotal: number;
  discount: number;
  deliveryFee: number;
  total: number;
  status: 'open' | 'cancelled';
  paymentStatus: PaymentStatus;
  /** Everything received, before refunds. */
  paidAmount: number;
  refundedAmount: number;
  /** Still to be paid. 0 if the order is cancelled, returned or refunded. */
  balance: number;
  /** Paid in the provider's test mode, so no money was received. */
  testPayment: boolean;
  fulfilmentStatus: FulfilmentStatus;
  deliveryAddress: string | null;
  /** Who receives it, if this is not the customer. */
  deliveryContact: { name: string | null; phone: string | null };
  deliveryInstructions: string | null;
  /** Entered by the team. There is no connection to delivery companies. */
  courier: string | null;
  trackingReference: string | null;
  source: 'team' | 'agent';
  conversationId: string | null;
  note: string | null;
  createdAt: string;
}

export interface OrderEventDto {
  id: string;
  type: string;
  actorName: string;
  detail: string | null;
  createdAt: string;
}

export interface OrderDetailDto extends OrderDto {
  events: OrderEventDto[];
}

export interface SalesSummaryDto {
  days: number;
  currency: string;
  /** Orders created in the period, except cancelled ones. */
  orders: number;
  /** Total of orders fully paid in the period, minus their refunds, without test payments. */
  revenue: number;
  /** Open orders of any age that are not fully paid. */
  unpaidOrders: number;
  /** Customers added in the period. */
  newCustomers: number;
  openConversations: number;
  /** Open conversations with customer messages that nobody on the team has read. */
  unreadConversations: number;
}
