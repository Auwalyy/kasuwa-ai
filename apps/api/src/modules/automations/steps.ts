import type { AutomationAction, AutomationVariable } from '@kasuwa/shared-types';
import type { ClientSession, Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import type { BusinessContext } from '../../middleware/request-types.js';
import { AppError } from '../../utils/errors.js';
import { money } from '../../utils/money.js';
import type { Business } from '../businesses/business.model.js';
import {
  ConversationModel,
  MessageModel,
  type Conversation,
  type MessageTemplate,
} from '../conversations/conversation.model.js';
import {
  addInternal,
  canReply,
  checkAssignee,
  deliver,
} from '../conversations/conversation.service.js';
import { CustomerModel, type Customer } from '../customers/customer.model.js';
import { FollowUpModel } from '../follow-ups/follow-up.model.js';
import { MembershipModel } from '../memberships/membership.model.js';
import { membersWith, notify } from '../notifications/notification.service.js';
import { balanceOf } from '../orders/balance.js';
import type { Order } from '../orders/order.model.js';
import { createLink } from '../payments/checkout.service.js';
import type { Product } from '../products/product.model.js';
import { TaskModel } from '../tasks/task.model.js';
import { buildTemplate } from '../whatsapp/templates.js';
import type { Automation, AutomationRun } from './automation.model.js';

/** Whatever rules someone sets up, a customer gets no more automatic messages than this. */
export const MESSAGES_PER_DAY = 3;
const HOUR = 3_600_000;

export interface Subject {
  customer: Customer | null;
  conversation: Conversation | null;
  order: Order | null;
  product: Product | null;
}
export interface Work extends Subject {
  ctx: AppContext;
  tenant: BusinessContext;
  business: Business;
  automation: Automation;
  run: AutomationRun;
  step: number;
}

/** The action does not apply to this customer. The next ones still run. */
export class StepSkipped extends Error {}

export interface Prepared {
  /** Runs in the transaction that completes the step. */
  apply: (session: ClientSession) => Promise<string>;
  /** Runs once that is stored. Whatever it does cannot be undone or repeated. */
  after?: () => Promise<void>;
}

const refuse = (message: string) => new AppError(409, 'INVALID_STATE', message);
const VARIABLE = /\{\{\s*(\w+)\s*\}\}/g;

function conversationOf({ conversation }: Subject): Conversation {
  if (!conversation) throw refuse('This customer has never written, so nobody can write to them');
  return conversation;
}
function customerOf({ customer }: Subject): Customer {
  if (!customer) throw refuse('The customer no longer exists');
  return customer;
}

export async function fill(work: Work, texts: string[]): Promise<string[]> {
  const { business, customer, order, product, ctx, tenant, automation } = work;
  const used = new Set(texts.flatMap((t) => [...t.matchAll(VARIABLE)].map(([, name]) => name)));
  let link = '';
  if (used.has('payment_link')) {
    if (!order) throw refuse('There is no order');
    // A real customer must never get a link that moves no money.
    const allowTest = conversationOf(work).channel === 'simulator';
    link = (await createLink(ctx, tenant, automation, order._id.toString(), { allowTest })).url;
  }
  const values: Record<AutomationVariable, string | undefined> = {
    business_name: business.name,
    customer_name: customer?.name,
    order_number: order && `#${order.number}`,
    order_total: order && money(order.total, order.currency),
    order_balance: order && money(balanceOf(order), order.currency),
    payment_link: link,
    product_name: product?.name,
  } as Record<AutomationVariable, string | undefined>;
  // Values are inserted once, so a customer named "{{payment_link}}" changes nothing.
  return texts.map((text) =>
    text.replace(VARIABLE, (_match, name: AutomationVariable) => values[name] ?? ''),
  );
}

const linksOf = ({ run }: Work) => ({
  customerId: run.customerId,
  conversationId: run.conversationId,
  orderId: run.orderId,
  productId: run.productId,
});

async function sendMessage(
  work: Work,
  { text, template }: Extract<AutomationAction, { type: 'send_message' }>,
): Promise<Prepared> {
  const { ctx, tenant, automation, run, step } = work;
  const { businessId } = tenant;
  const conversation = conversationOf(work);
  const customer = customerOf(work);
  if (customer.optedOut) throw new StepSkipped('The customer does not want automatic messages');
  const adapter = ctx.channels[conversation.channel];
  if (!adapter || (adapter.isConnected && !(await adapter.isConnected(businessId)))) {
    throw refuse('The channel is not connected');
  }
  let content: { text: string; template: MessageTemplate | null };
  if (canReply(conversation)) {
    const [filled = ''] = await fill(work, [text]);
    content = { text: filled, template: null };
  } else {
    if (!template) {
      throw refuse(
        'The customer last wrote more than 24 hours ago, and this automation has no WhatsApp template',
      );
    }
    const names = Object.keys(template.values);
    const values = await fill(work, Object.values(template.values));
    content = await buildTemplate(ctx, tenant, {
      ...template,
      values: Object.fromEntries(names.map((name, i) => [name, values[i] ?? ''])),
    });
  }
  let messageId: Types.ObjectId | null = null;
  return {
    async apply(session) {
      messageId = null;
      // Writing first makes simultaneous messages to this customer wait for each other.
      const current = await ConversationModel.findOneAndUpdate(
        { businessId, _id: conversation._id },
        {
          lastMessageText: content.text.slice(0, 200),
          lastMessageFromCustomer: false,
          lastMessageAt: new Date(),
        },
        { session },
      ).lean();
      if (!current) throw refuse('The conversation no longer exists');
      const recent = await MessageModel.countDocuments({
        businessId,
        customerId: customer._id,
        byAutomation: true,
        createdAt: { $gt: new Date(Date.now() - 24 * HOUR) },
      }).session(session);
      if (recent >= MESSAGES_PER_DAY) {
        throw new StepSkipped(`The customer already got ${recent} automatic messages today`);
      }
      const [message] = await MessageModel.create(
        [
          {
            businessId,
            conversationId: conversation._id,
            customerId: customer._id,
            channel: conversation.channel,
            kind: 'outbound',
            ...content,
            authorName: `${automation.name} (automation)`,
            byAutomation: true,
            idempotencyKey: `automation:${run._id.toString()}:${step}`,
            status: 'sending',
            attemptedAt: new Date(),
          },
        ],
        { session },
      );
      messageId = message?._id ?? null;
      return content.template ? `Sent the template ${content.template.name}` : 'Sent a message';
    },
    async after() {
      const message = await MessageModel.findOne({ businessId, _id: messageId }).lean();
      if (!message) return;
      const { status, error } = await deliver(ctx, message, conversation.contactId);
      if (status === 'failed') {
        throw refuse(`The message was not sent: ${error}. You can send it again from the inbox.`);
      }
    },
  };
}

/** Does what can fail outside the database first, and returns the change itself. */
export async function prepare(work: Work, action: AutomationAction): Promise<Prepared> {
  const { tenant, automation } = work;
  const { businessId } = tenant;
  const actor = { name: `${automation.name} (automation)` };
  const createdByName = actor.name;

  switch (action.type) {
    case 'send_message':
      return sendMessage(work, action);

    case 'trigger_agent': {
      const { _id: conversationId, customerId } = conversationOf(work);
      if (customerOf(work).optedOut) {
        throw new StepSkipped('The customer does not want automatic messages');
      }
      const [note = ''] = await fill(work, [action.instructions]);
      return {
        async apply(session) {
          // The follow-up sweep hands it to the agent, or to the team if no agent may write now.
          const base = { businessId, conversationId, customerId, note, createdByName };
          await FollowUpModel.create(
            [{ ...base, dueAt: new Date(), byAgent: true, byAutomation: true }],
            { session },
          );
          return 'Asked the AI agent to write';
        },
      };
    }

    case 'schedule_follow_up': {
      const { _id: conversationId, customerId } = conversationOf(work);
      const [note = ''] = await fill(work, [action.note]);
      const dueAt = new Date(Date.now() + action.inHours * HOUR);
      return {
        async apply(session) {
          const base = { businessId, conversationId, customerId, note, createdByName };
          await FollowUpModel.create([{ ...base, dueAt, byAgent: false, byAutomation: true }], {
            session,
          });
          return `Scheduled a follow-up: ${note}`;
        },
      };
    }

    case 'assign': {
      const conversation = conversationOf(work);
      return {
        async apply(session) {
          const name = await checkAssignee(session, businessId, action.userId);
          await ConversationModel.updateOne(
            { businessId, _id: conversation._id },
            // The same as when a person assigns it: from now on, a person answers.
            {
              assigneeId: action.userId,
              ai: 'paused',
              aiRunId: null,
              aiLockedUntil: null,
              aiAttempts: 0,
            },
            { session },
          );
          await addInternal(session, conversation, 'event', actor, [`assigned it to ${name}`]);
          return `Assigned to ${name}`;
        },
      };
    }

    case 'add_tag': {
      const customer = customerOf(work);
      return {
        async apply(session) {
          await CustomerModel.updateOne(
            { businessId, _id: customer._id },
            { $addToSet: { tags: action.tag } },
            { session },
          );
          return `Added the tag ${action.tag}`;
        },
      };
    }

    case 'set_lead_status': {
      const customer = customerOf(work);
      return {
        async apply(session) {
          await CustomerModel.updateOne(
            { businessId, _id: customer._id },
            { leadStatus: action.leadStatus },
            { session },
          );
          return `Set the status to ${action.leadStatus}`;
        },
      };
    }

    case 'create_task': {
      const [title = ''] = await fill(work, [action.title]);
      return {
        async apply(session) {
          const isMember =
            action.userId &&
            (await MembershipModel.exists({ businessId, userId: action.userId }).session(session));
          await TaskModel.create(
            [
              {
                businessId,
                title,
                createdByName,
                dueAt: action.dueInHours ? new Date(Date.now() + action.dueInHours * HOUR) : null,
                // The work remains when someone leaves the team.
                assigneeId: isMember ? action.userId : null,
                ...linksOf(work),
              },
            ],
            { session },
          );
          return `Created a task: ${title}`;
        },
      };
    }

    case 'notify': {
      const [text = ''] = await fill(work, [action.text]);
      const { to } = action;
      return {
        async apply(session) {
          const members = await membersWith(
            session,
            businessId,
            to === 'managers' ? 'automations:write' : to === 'team' ? 'tasks:manage' : 'team:read',
          );
          const userIds =
            to === 'managers' || to === 'team'
              ? members
              : members.filter((userId) => userId.toString() === to);
          if (userIds.length === 0) throw refuse('The person to notify is no longer in the team');
          await notify(session, userIds, {
            businessId,
            text,
            source: automation.name,
            automationId: automation._id,
            ...linksOf(work),
          });
          return `Notified ${userIds.length} ${userIds.length === 1 ? 'person' : 'people'}`;
        },
      };
    }
  }
}
