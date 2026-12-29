import type {
  AutomationAction,
  AutomationActionType,
  AutomationDto,
  AutomationRunDto,
  AutomationTrigger,
  AutomationVariable,
} from '@kasuwa/shared-types';

export const TRIGGER_LABELS: Record<AutomationTrigger, string> = {
  conversation_started: 'Someone writes for the first time',
  customer_created: 'A customer is added',
  lead_qualified: 'A customer becomes “Qualified”',
  order_created: 'An order is created',
  order_unpaid: 'An order is still unpaid',
  order_paid: 'An order is paid',
  order_shipped: 'An order is shipped',
  order_delivery_failed: 'A delivery fails',
  order_delivered: 'An order is delivered',
  order_cancelled: 'An order is cancelled',
  customer_silent: 'The customer has not replied to us',
  team_silent: 'A customer is waiting for our reply',
  conversation_unresolved: 'A conversation is still open',
  follow_up_due: 'A follow-up is due',
  low_stock: 'A product is running out',
};
export const ACTION_LABELS: Record<AutomationActionType, string> = {
  send_message: 'Send the customer a message',
  trigger_agent: 'Let the AI agent write to the customer',
  notify: 'Notify the team',
  create_task: 'Create a task',
  schedule_follow_up: 'Schedule a follow-up',
  assign: 'Assign the conversation',
  add_tag: 'Add a tag to the customer',
  set_lead_status: 'Change the customer’s status',
};
export const RUN_STATUS_LABELS: Record<AutomationRunDto['status'], string> = {
  waiting: 'Waiting',
  running: 'Running',
  succeeded: 'Done',
  failed: 'Failed',
  skipped: 'Not needed',
};
export const VARIABLE_LABELS: Record<AutomationVariable, string> = {
  business_name: 'Business name',
  customer_name: 'Customer name',
  order_number: 'Order number',
  order_total: 'Order total',
  order_balance: 'Amount still to pay',
  payment_link: 'Payment link',
  product_name: 'Product name',
};

const UNITS = [
  { minutes: 1440, name: 'day' },
  { minutes: 60, name: 'hour' },
  { minutes: 1, name: 'minute' },
];
/** The largest unit in which the time is a whole number. */
export const unitOf = (minutes: number) =>
  UNITS.find((u) => minutes > 0 && minutes % u.minutes === 0)?.minutes ?? 60;
export function formatDelay(minutes: number): string {
  if (minutes === 0) return 'at once';
  const size = unitOf(minutes);
  const count = minutes / size;
  const name = UNITS.find((u) => u.minutes === size)?.name ?? '';
  return `after ${count} ${name}${count === 1 ? '' : 's'}`;
}

export function newAction(type: AutomationActionType): AutomationAction {
  switch (type) {
    case 'send_message':
      return { type, text: '', template: null };
    case 'trigger_agent':
      return { type, instructions: '' };
    case 'notify':
      return { type, text: '', to: 'managers' };
    case 'create_task':
      return { type, title: '', dueInHours: 24, userId: null };
    case 'schedule_follow_up':
      return { type, note: '', inHours: 24 };
    case 'assign':
      return { type, userId: '' };
    case 'add_tag':
      return { type, tag: '' };
    case 'set_lead_status':
      return { type, leadStatus: 'contacted' };
  }
}

/** What the editor holds. The schema decides whether it can be saved. */
export type AutomationDraft = Pick<
  AutomationDto,
  'name' | 'trigger' | 'delayMinutes' | 'conditions' | 'actions'
>;

const message = (text: string): AutomationAction => ({
  type: 'send_message',
  text,
  template: null,
});
const managers = (text: string): AutomationAction => ({ type: 'notify', text, to: 'managers' });
const recipe = (
  name: string,
  trigger: AutomationTrigger,
  delayMinutes: number,
  actions: AutomationAction[],
): AutomationDraft => ({ name, trigger, delayMinutes, conditions: [], actions });

export const RECIPES: Record<string, { about: string; draft: AutomationDraft }> = {
  unpaid: {
    about: 'Reminds the customer once, with a payment link, if an order is unpaid after 3 hours.',
    draft: recipe('Remind about unpaid orders', 'order_unpaid', 180, [
      message(
        'Hello {{customer_name}}, {{order_balance}} is still to be paid for your order {{order_number}}. You can pay here: {{payment_link}}',
      ),
    ]),
  },
  thanks: {
    about: 'Thanks the customer as soon as the payment is confirmed.',
    draft: recipe('Thank customers for paying', 'order_paid', 0, [
      message(
        'Thank you, {{customer_name}}! We have received your payment for order {{order_number}}.',
      ),
    ]),
  },
  shipped: {
    about: 'Tells the customer that the order is on its way.',
    draft: recipe('Tell customers about shipping', 'order_shipped', 0, [
      message('Good news, {{customer_name}}: your order {{order_number}} is on its way.'),
    ]),
  },
  waiting: {
    about: 'Alerts the managers when a customer has waited 30 minutes for a reply.',
    draft: recipe('Customer is waiting too long', 'team_silent', 30, [
      managers('{{customer_name}} has been waiting for a reply for 30 minutes.'),
    ]),
  },
  silent: {
    about: 'Asks once if the customer still wants to buy, when they have not replied for 5 hours.',
    draft: recipe('Write to silent customers', 'customer_silent', 300, [
      message('Hello {{customer_name}}, are you still interested? We are happy to help.'),
    ]),
  },
  stock: {
    about: 'Notifies the managers and creates a task when only 5 pieces or fewer are left.',
    draft: recipe('Low stock alert', 'low_stock', 0, [
      managers('{{product_name}} is running out.'),
      { type: 'create_task', title: 'Restock {{product_name}}', dueInHours: 24, userId: null },
    ]),
  },
};
export const EMPTY_DRAFT = recipe('', 'order_created', 0, [managers('')]);
