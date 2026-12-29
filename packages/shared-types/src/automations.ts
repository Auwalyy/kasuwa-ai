import type { Channel } from './inbox.js';

/** What a trigger is about decides which conditions, actions and variables make sense. */
export type AutomationSubject = 'conversation' | 'customer' | 'order' | 'product';

/** `waits` marks triggers that are about time passing, so they need a waiting time. */
export const AUTOMATION_TRIGGERS = {
  conversation_started: { subject: 'conversation', waits: false },
  customer_created: { subject: 'customer', waits: false },
  lead_qualified: { subject: 'customer', waits: false },
  order_created: { subject: 'order', waits: false },
  order_unpaid: { subject: 'order', waits: true },
  order_paid: { subject: 'order', waits: false },
  order_shipped: { subject: 'order', waits: false },
  order_delivery_failed: { subject: 'order', waits: false },
  order_delivered: { subject: 'order', waits: false },
  order_cancelled: { subject: 'order', waits: false },
  /** We answered, and the customer has not written since. */
  customer_silent: { subject: 'conversation', waits: true },
  /** The customer wrote, and neither the team nor an agent has answered. */
  team_silent: { subject: 'conversation', waits: true },
  conversation_unresolved: { subject: 'conversation', waits: true },
  follow_up_due: { subject: 'conversation', waits: false },
  low_stock: { subject: 'product', waits: false },
} as const satisfies Record<string, { subject: AutomationSubject; waits: boolean }>;
export type AutomationTrigger = keyof typeof AUTOMATION_TRIGGERS;
export const AUTOMATION_TRIGGER_NAMES = Object.keys(AUTOMATION_TRIGGERS) as [
  AutomationTrigger,
  ...AutomationTrigger[],
];

/** Written as {{name}} in texts. */
export const AUTOMATION_VARIABLES = {
  business_name: ['conversation', 'customer', 'order', 'product'],
  customer_name: ['conversation', 'customer', 'order'],
  order_number: ['order'],
  order_total: ['order'],
  /** What is still to be paid. */
  order_balance: ['order'],
  payment_link: ['order'],
  product_name: ['product'],
} as const satisfies Record<string, readonly AutomationSubject[]>;
export type AutomationVariable = keyof typeof AUTOMATION_VARIABLES;
export const variablesFor = (trigger: AutomationTrigger): AutomationVariable[] =>
  (Object.keys(AUTOMATION_VARIABLES) as AutomationVariable[]).filter((name) =>
    (AUTOMATION_VARIABLES[name] as readonly AutomationSubject[]).includes(
      AUTOMATION_TRIGGERS[trigger].subject,
    ),
  );

export type AutomationCondition =
  | { field: 'channel'; op: 'is' | 'is_not'; value: Channel }
  | { field: 'leadStatus'; op: 'is' | 'is_not'; value: string }
  | { field: 'tag'; op: 'is' | 'is_not'; value: string }
  /** In the minor unit. */
  | { field: 'orderTotal'; op: 'at_least' | 'below'; value: number };

export type AutomationAction =
  | {
      type: 'send_message';
      text: string;
      /** Used instead when WhatsApp no longer allows a normal message. */
      template: { name: string; language: string; values: Record<string, string> } | null;
    }
  | { type: 'trigger_agent'; instructions: string }
  | { type: 'assign'; userId: string }
  | { type: 'add_tag'; tag: string }
  | { type: 'set_lead_status'; leadStatus: string }
  | { type: 'create_task'; title: string; dueInHours: number | null; userId: string | null }
  | { type: 'schedule_follow_up'; note: string; inHours: number }
  /** `managers`, `team`, or the ID of a member. */
  | { type: 'notify'; text: string; to: string };
export type AutomationActionType = AutomationAction['type'];
/** Without a customer, only these are possible. */
export const TEAM_ACTIONS: readonly AutomationActionType[] = ['create_task', 'notify'];

export interface AutomationDto {
  id: string;
  name: string;
  status: 'active' | 'paused';
  trigger: AutomationTrigger;
  delayMinutes: number;
  conditions: AutomationCondition[];
  actions: AutomationAction[];
  /** In the last 30 days. */
  runs: { succeeded: number; failed: number };
  createdAt: string;
}

export const AUTOMATION_RUN_STATUSES = [
  'waiting',
  'running',
  'succeeded',
  'failed',
  'skipped',
] as const;
export interface AutomationRunDto {
  id: string;
  status: (typeof AUTOMATION_RUN_STATUSES)[number];
  /** Why it was skipped or failed. */
  reason: string | null;
  customer: { id: string; name: string } | null;
  orderId: string | null;
  results: { action: AutomationActionType; outcome: 'done' | 'skipped'; detail: string }[];
  /** When it starts or is tried again. */
  runAt: string;
  createdAt: string;
}

export interface NotificationDto {
  id: string;
  text: string;
  source: string;
  read: boolean;
  customerId: string | null;
  conversationId: string | null;
  orderId: string | null;
  productId: string | null;
  automationId: string | null;
  createdAt: string;
}
export interface NotificationsDto {
  unread: number;
  items: NotificationDto[];
}

export interface TaskDto {
  id: string;
  title: string;
  status: 'open' | 'done';
  dueAt: string | null;
  assignee: { id: string; name: string } | null;
  createdByName: string;
  customerId: string | null;
  conversationId: string | null;
  orderId: string | null;
  productId: string | null;
  createdAt: string;
}
