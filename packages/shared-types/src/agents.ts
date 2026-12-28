import type { Channel } from './inbox.js';

/** The first three talk to customers. The other two answer questions from the team. */
export const AGENT_TYPES = [
  'sales',
  'support',
  'receptionist',
  'operations',
  'business_intelligence',
] as const;
export type AgentType = (typeof AGENT_TYPES)[number];
export type AgentAudience = 'customers' | 'team';
export const audienceOf = (type: AgentType): AgentAudience =>
  type === 'operations' || type === 'business_intelligence' ? 'team' : 'customers';

/**
 * Everything an agent can do. There is deliberately no tool for discounts, refunds, cancellations or
 * for marking an order as paid. Transferring to a person is always available and is not listed here.
 */
export const AGENT_TOOLS = {
  /** Searches only the sources that were chosen for the agent. */
  searchKnowledge: ['customers', 'team'],
  searchProducts: ['customers', 'team'],
  getProductDetails: ['customers', 'team'],
  checkInventory: ['customers', 'team'],
  recommendProducts: ['customers', 'team'],
  getCustomerProfile: ['customers'],
  saveCustomerDetails: ['customers'],
  addCustomerNote: ['customers'],
  qualifyLead: ['customers'],
  updateLeadStatus: ['customers'],
  createOrder: ['customers'],
  getOrderStatus: ['customers'],
  generatePaymentLink: ['customers'],
  verifyPaymentStatus: ['customers'],
  scheduleFollowUp: ['customers'],
  getSalesSummary: ['team'],
  listRecentOrders: ['team'],
  listLowStock: ['team'],
} as const satisfies Record<string, readonly AgentAudience[]>;
export type AgentToolName = keyof typeof AGENT_TOOLS;
export const AGENT_TOOL_NAMES = Object.keys(AGENT_TOOLS) as [AgentToolName, ...AgentToolName[]];
export const toolsFor = (type: AgentType): AgentToolName[] =>
  AGENT_TOOL_NAMES.filter((name) =>
    (AGENT_TOOLS[name] as readonly AgentAudience[]).includes(audienceOf(type)),
  );

/** Tools that can be set to wait until a team member approves. */
export const APPROVABLE_TOOLS = [
  'createOrder',
  'generatePaymentLink',
] as const satisfies readonly AgentToolName[];
export type ApprovableTool = (typeof APPROVABLE_TOOLS)[number];

export const AGENT_TONES = ['friendly', 'professional', 'concise'] as const;
export type AgentTone = (typeof AGENT_TONES)[number];

export const AI_PROVIDERS = ['gemini', 'anthropic', 'openai'] as const;
export type AiProviderName = (typeof AI_PROVIDERS)[number];

/** Times are `HH:MM` in the business's time zone. Hours may pass midnight. Day 0 is Sunday. */
export interface AgentHours {
  days: number[];
  from: string;
  to: string;
}

export interface AgentDto {
  id: string;
  name: string;
  type: AgentType;
  instructions: string;
  languages: string[];
  tone: AgentTone;
  model: string;
  channels: Channel[];
  /** `null` means that it always answers. */
  hours: AgentHours | null;
  tools: AgentToolName[];
  approvalTools: ApprovableTool[];
  /** IDs of the knowledge sources it may search. */
  knowledge: string[];
  status: 'draft' | 'active' | 'paused';
  /** Whether the current settings were tried in a test chat. Needed for activation. */
  tested: boolean;
  createdAt: string;
}

export interface AgentOptionsDto {
  /** Only models whose provider has a key on this server. */
  models: { id: string; label: string; provider: AiProviderName }[];
  defaultModel: string | null;
}

export interface AgentChatReplyDto {
  message: string;
  language: string | null;
  /** The reason, if the agent would have handed the conversation to a person. */
  handoff: string | null;
  /** What it did, in order. In a test, changes are not saved. */
  tools: { name: string; ok: boolean }[];
  /** Titles of the knowledge sources that it read. */
  sources: string[];
}

export interface AgentRunDto {
  id: string;
  kind: 'conversation' | 'chat';
  conversationId: string | null;
  status: 'running' | 'completed' | 'handed_off' | 'superseded' | 'failed';
  model: string;
  language: string | null;
  intent: string | null;
  tools: { name: string; ok: boolean }[];
  /** Titles of the knowledge sources that it read. */
  sources: string[];
  inputTokens: number;
  outputTokens: number;
  /** Millionths of a US dollar, at the provider's list price. */
  costMicros: number;
  durationMs: number | null;
  /** Why it failed or handed over. */
  reason: string | null;
  createdAt: string;
}

export interface AgentActionDto {
  id: string;
  conversationId: string;
  agentName: string;
  tool: AgentToolName;
  /** `pending` waits for a team member. */
  status: 'running' | 'pending' | 'succeeded' | 'failed' | 'rejected';
  /** Readable description, such as the products and total of an order. */
  summary: string;
  error: string | null;
  createdAt: string;
}

/** For the current calendar month (UTC). */
export interface AiUsageDto {
  runs: number;
  handedOff: number;
  costMicros: number;
  /** Agents stop when the cost reaches this. */
  budgetMicros: number;
}
