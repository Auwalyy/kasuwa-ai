import type {
  AgentDto,
  AgentRunDto,
  AgentTone,
  AgentToolName,
  AgentType,
  Channel,
  CustomerInterestDto,
  KnowledgeSourceDto,
  OrderDto,
  OrderView,
  PaymentProblem,
  WhatsAppConnectionDto,
} from '@kasuwa/shared-types';
import type { LeadStatus } from '@kasuwa/validators';

export const LEAD_LABELS: Record<LeadStatus, string> = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  customer: 'Customer',
  lost: 'Lost',
};
export const PAYMENT_LABELS: Record<OrderDto['paymentStatus'], string> = {
  unpaid: 'Unpaid',
  partially_paid: 'Part paid',
  paid: 'Paid',
  refunded: 'Refunded',
};
export const FULFILMENT_LABELS: Record<OrderDto['fulfilmentStatus'], string> = {
  unfulfilled: 'Not packed',
  processing: 'Packing',
  ready: 'Ready for dispatch',
  shipped: 'Shipped',
  delivery_failed: 'Delivery failed',
  delivered: 'Delivered',
  returned: 'Returned',
};
export const ORDER_VIEW_LABELS: Record<OrderView, string> = {
  to_pack: 'Paid, to be packed',
  to_ship: 'Ready for dispatch',
  delivery_failed: 'Delivery failed',
  to_collect: 'Delivered, but not fully paid',
  part_paid: 'Part paid',
  unpaid_old: 'Unpaid for more than 2 days',
};
export const CHANNEL_LABELS: Record<Channel, string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  website: 'Website chat',
  simulator: 'Simulator',
};
export const AGENT_TYPE_LABELS: Record<AgentType, string> = {
  sales: 'Sales',
  support: 'Customer support',
  receptionist: 'Receptionist',
  operations: 'Operations (for your team)',
  business_intelligence: 'Business insights (for your team)',
};
export const AGENT_STATUS_LABELS: Record<AgentDto['status'], string> = {
  draft: 'Draft',
  active: 'Active',
  paused: 'Paused',
};
export const TONE_LABELS: Record<AgentTone, string> = {
  friendly: 'Friendly',
  professional: 'Professional',
  concise: 'Brief',
};
export const TOOL_LABELS: Record<AgentToolName, string> = {
  searchKnowledge: 'Search the documents chosen below',
  searchProducts: 'Search products and prices',
  getProductDetails: 'Read product details',
  checkInventory: 'Check stock',
  getCustomerProfile: 'See the customer’s name and latest orders',
  saveCustomerDetails: 'Save the customer’s name and location',
  addCustomerNote: 'Write private customer notes',
  updateLeadStatus: 'Update the lead status',
  recommendProducts: 'Recommend products that are in stock',
  qualifyLead: 'Record what the customer wants, their budget and when',
  createOrder: 'Create orders',
  generatePaymentLink: 'Send payment links for orders',
  verifyPaymentStatus: 'Ask Paystack or Flutterwave whether an order was paid',
  scheduleFollowUp: 'Write again later, if the customer agreed',
  getOrderStatus: 'See the customer’s orders and payment status',
  getSalesSummary: 'See the 30-day sales summary',
  listRecentOrders: 'See recent orders',
  listLowStock: 'See products that are running out',
};
export const RUN_LABELS: Record<AgentRunDto['status'], string> = {
  running: 'Working',
  completed: 'Answered',
  handed_off: 'Passed to a person',
  superseded: 'Stopped, a person took over',
  failed: 'Could not answer',
};
export const KNOWLEDGE_STATUS_LABELS: Record<KnowledgeSourceDto['status'], string> = {
  processing: 'Processing',
  ready: 'Ready',
  failed: 'Failed',
};
export const WHATSAPP_STATUS_LABELS: Record<WhatsAppConnectionDto['status'], string> = {
  waiting_for_webhook: 'Waiting for the webhook',
  connected: 'Connected',
  error: 'Not working',
};
export const PAYMENT_PROBLEM_LABELS: Record<PaymentProblem, string> = {
  underpaid: 'Paid too little, so the order is still unpaid',
  overpaid: 'Paid more than was still open',
  already_paid: 'Paid a second time',
  order_cancelled: 'Paid after the order was cancelled or returned',
  reversed: 'The payment was returned to the customer',
};
export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  bank_transfer: 'Bank transfer',
  cash: 'Cash',
  pos: 'POS terminal',
};
export const BUYING_TIME_LABELS: Record<CustomerInterestDto['timing'], string> = {
  now: 'Wants it now',
  this_week: 'Wants it this week',
  later: 'Wants it later',
  unknown: 'Has not said when',
};
export const toOptions = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));
