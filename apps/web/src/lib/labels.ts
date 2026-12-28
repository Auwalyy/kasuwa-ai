import type {
  AgentDto,
  AgentRunDto,
  AgentTone,
  AgentToolName,
  AgentType,
  Channel,
  KnowledgeSourceDto,
  OrderDto,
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
  paid: 'Paid',
  refunded: 'Refunded',
};
export const FULFILMENT_LABELS: Record<OrderDto['fulfilmentStatus'], string> = {
  unfulfilled: 'Not shipped',
  shipped: 'Shipped',
  delivered: 'Delivered',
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
  createOrder: 'Create orders',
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
export const toOptions = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));
