export interface CustomerDto {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  location: string | null;
  language: string;
  leadStatus: string;
  tags: string[];
  createdAt: string;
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
  total: number;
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
  paymentStatus: 'unpaid' | 'paid' | 'refunded';
  fulfilmentStatus: 'unfulfilled' | 'shipped' | 'delivered';
  deliveryAddress: string | null;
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
  /** Total of orders paid in the period and not refunded since. */
  revenue: number;
  /** Open orders of any age that are still unpaid. */
  unpaidOrders: number;
  /** Customers added in the period. */
  newCustomers: number;
  openConversations: number;
  /** Open conversations with customer messages that nobody on the team has read. */
  unreadConversations: number;
}
