import {
  BUYING_TIMES,
  FULFILMENT_STATUSES,
  PAYMENT_STATUSES,
  type AgentToolName,
  type KnowledgePassageDto,
  type Permission,
} from '@kasuwa/shared-types';
import { createOrderSchema } from '@kasuwa/validators';
import type { Types } from 'mongoose';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { Actor, BusinessContext } from '../../middleware/request-types.js';
import { AppError, notFound } from '../../utils/errors.js';
import { money } from '../../utils/money.js';
import { BusinessModel } from '../businesses/business.model.js';
import { ConversationModel } from '../conversations/conversation.model.js';
import * as customers from '../customers/customer.service.js';
import { createFollowUp } from '../follow-ups/follow-up.service.js';
import * as orders from '../orders/order.service.js';
import { checkOrder, linkForCustomer } from '../payments/checkout.service.js';
import { VariantModel } from '../products/product.model.js';
import * as products from '../products/product.service.js';
import { recommend } from '../products/recommend.js';
import { fromLocalTime } from './hours.js';

const MAX_RESULTS = 8;
const MAX_UNPAID_ORDERS = 3;
const MAX_RECOMMENDATIONS = 4;
const MAX_FOLLOW_UP_AHEAD = 30 * 86_400_000;
/** Nobody wants a business message at night. */
const FOLLOW_UP_HOURS = { from: '08:00', to: '20:00' };

export interface ToolContext {
  app: AppContext;
  tenant: BusinessContext;
  /** Shown as the author of changes. */
  actor: Actor;
  /** The customer of the conversation. Tools never take a customer from the model. */
  customerId: string | null;
  conversationId: string | null;
  /** Identifies one intended change, however often it is attempted. */
  idempotencyKey: string;
  /** Searches the sources chosen for the agent. */
  searchKnowledge?: (query: string) => Promise<KnowledgePassageDto[]>;
}

interface Tool<I, O> {
  description: string;
  /** Needed by the team member who asks a team agent, or who approves the change. */
  permission: Permission;
  input: z.ZodType<I>;
  /** Only fields listed here reach the model, so new internal fields stay internal. */
  output: z.ZodType<O>;
  run: (ctx: ToolContext, input: I) => Promise<O>;
  /** Only for changes: a readable description for the team. */
  summary?: (ctx: ToolContext, input: I) => Promise<string>;
  /** The part of the input that makes two requests the same change. By default all of it. */
  identity?: (input: I) => unknown;
}
const tool = <I, O>(definition: Tool<I, O>) => definition as Tool<unknown, unknown>;

const id = z.string().regex(/^[a-f\d]{24}$/i, 'Use an ID from a previous tool result');

function customerOf({ customerId }: ToolContext): string {
  if (!customerId) throw notFound('Customer');
  return customerId;
}

async function conversationOf({ tenant: { businessId }, conversationId }: ToolContext) {
  const conversation =
    conversationId && (await ConversationModel.findOne({ businessId, _id: conversationId }).lean());
  if (!conversation) throw notFound('Conversation');
  return conversation;
}

const variantOutput = z.object({
  variantId: z.string(),
  name: z.string(),
  price: z.string(),
  available: z.boolean(),
});
const productOutput = z.object({
  productId: z.string(),
  name: z.string(),
  category: z.string().nullable(),
  variants: z.array(variantOutput),
});
type Product = Awaited<ReturnType<typeof products.getProduct>>;
const toProduct = (p: Product, currency: string) => ({
  productId: p.id,
  name: p.name,
  category: p.category,
  variants: p.variants.map((v) => ({
    variantId: v.id,
    name: v.name,
    price: money(v.salePrice ?? v.price, currency),
    available: v.quantity > 0,
  })),
});

const orderOutput = z.object({
  orderNumber: z.number(),
  items: z.array(z.string()),
  total: z.string(),
  status: z.string(),
  paymentStatus: z.string(),
  stillToPay: z.string(),
  deliveryStatus: z.string(),
  courier: z.string().nullable(),
  trackingReference: z.string().nullable(),
  createdAt: z.string(),
});
type Order = Awaited<ReturnType<typeof orders.listOrders>>['items'][number];
const toOrder = (o: Order) => ({
  orderNumber: o.number,
  items: o.items.map((i) => `${i.quantity} x ${i.name}`),
  total: money(o.total, o.currency),
  status: o.status,
  paymentStatus: o.paymentStatus,
  stillToPay: money(o.balance, o.currency),
  deliveryStatus: o.fulfilmentStatus,
  courier: o.courier,
  trackingReference: o.trackingReference,
  createdAt: o.createdAt.slice(0, 10),
});

const orderInput = z.object({
  items: z
    .array(z.object({ variantId: id, quantity: z.number().int().min(1).max(1000) }))
    .min(1)
    .max(20),
  deliveryAddress: z.string().trim().max(500).nullable(),
  customerConfirmed: z
    .literal(true)
    .describe('true only if the customer clearly agreed to these items and quantities'),
});

/** Current prices, as `createOrder` will charge them. */
async function describeOrder(
  { tenant }: ToolContext,
  { items, deliveryAddress }: z.infer<typeof orderInput>,
): Promise<string> {
  const lines: string[] = [];
  let total = 0;
  for (const { variantId, quantity } of items) {
    const variant = await VariantModel.findOne({
      businessId: tenant.businessId,
      _id: variantId,
    }).lean();
    if (!variant) throw notFound('Product');
    const product = await products.getProduct(tenant, variant.productId.toString());
    total += (variant.salePrice ?? variant.price) * quantity;
    lines.push(
      `${quantity} x ${product.name}${variant.name === 'Default' ? '' : `, ${variant.name}`}`,
    );
  }
  const address = deliveryAddress ? `, to ${deliveryAddress}` : '';
  return `Order: ${lines.join('; ')}, ${money(total, tenant.currency)}${address}`;
}

export const TOOLS: Record<AgentToolName, Tool<unknown, unknown>> = {
  searchKnowledge: tool({
    description:
      'Search the documents of the business, such as policies, delivery information and answers ' +
      'to common questions. Ask one full question. An empty result means that nothing is known.',
    permission: 'knowledge:read',
    input: z.object({ query: z.string().trim().min(2).max(500) }),
    output: z.object({ passages: z.array(z.object({ title: z.string(), text: z.string() })) }),
    async run({ searchKnowledge }, { query }) {
      if (!searchKnowledge) throw notFound('Knowledge');
      return { passages: await searchKnowledge(query) };
    },
  }),
  searchProducts: tool({
    description:
      'Search the catalogue. Returns products with current prices. Use one or two plain words, ' +
      'such as "dress". Use null to see the newest products.',
    permission: 'products:read',
    input: z.object({ query: z.string().trim().max(100).nullable() }),
    output: z.object({ products: z.array(productOutput) }),
    async run({ tenant }, { query }) {
      const find = async (search?: string) =>
        (
          await products.listProducts(tenant, {
            limit: MAX_RESULTS,
            status: 'active',
            ...(search && { search }),
          })
        ).items;
      let found = await find(query ?? undefined);
      // The catalogue search needs the exact phrase. Try the words when that finds nothing.
      const words = (query ?? '').split(/\s+/).filter((w) => w.length >= 3);
      if (found.length === 0 && words.length > 1) {
        const all = (await Promise.all(words.slice(0, 5).map(find))).flat();
        found = [...new Map(all.map((p) => [p.id, p])).values()].slice(0, MAX_RESULTS);
      }
      return { products: found.map((p) => toProduct(p, tenant.currency)) };
    },
  }),
  getProductDetails: tool({
    description: 'Get the description and details of one product.',
    permission: 'products:read',
    input: z.object({ productId: id }),
    output: productOutput.extend({
      description: z.string().nullable(),
      details: z.array(z.string()),
    }),
    async run({ tenant }, { productId }) {
      const product = await products.getProduct(tenant, productId);
      if (product.archived) throw notFound('Product');
      return {
        ...toProduct(product, tenant.currency),
        description: product.description,
        details: product.attributes.map((a) => `${a.name}: ${a.value}`),
      };
    },
  }),
  checkInventory: tool({
    description: 'Check whether a quantity of one variant is in stock.',
    permission: 'products:read',
    input: z.object({ variantId: id, quantity: z.number().int().min(1).max(10_000) }),
    output: z.object({ enoughInStock: z.boolean() }),
    async run({ tenant: { businessId } }, { variantId, quantity }) {
      const variant = await VariantModel.findOne({ businessId, _id: variantId }).lean();
      if (!variant) throw notFound('Product');
      return { enoughInStock: variant.quantity >= quantity };
    },
  }),
  recommendProducts: tool({
    description:
      'Suggest products that are in stock and within the budget, best first. Put what the customer ' +
      'wants in "wants" as plain words, such as "red dress". To add something to a purchase, give ' +
      'the productId that they are buying in "withProductId". Use null for what is unknown.',
    permission: 'products:read',
    input: z.object({
      wants: z.string().trim().max(200).nullable(),
      maxPrice: z
        .number()
        .positive()
        .max(1_000_000_000)
        .nullable()
        .describe('Highest price of one piece, in whole currency such as naira'),
      withProductId: id.nullable(),
    }),
    output: z.object({
      products: z.array(productOutput.extend({ why: z.string() })),
    }),
    async run({ tenant }, { wants, maxPrice, withProductId }) {
      const found = await recommend(tenant, {
        wants,
        maxPrice: maxPrice === null ? null : Math.round(maxPrice * 100),
        withProductId,
        limit: MAX_RECOMMENDATIONS,
      });
      return {
        products: found.map(({ product, reason }) => ({
          ...toProduct(product, tenant.currency),
          why: reason,
        })),
      };
    },
  }),
  getCustomerProfile: tool({
    description: 'See what is known about this customer: name, location, language, latest orders.',
    permission: 'customers:read',
    input: z.object({}),
    // Phone and email are left out: they are not needed for an answer.
    output: z.object({
      name: z.string(),
      location: z.string().nullable(),
      language: z.string(),
      leadStatus: z.string(),
      latestOrders: z.array(orderOutput),
    }),
    async run(ctx) {
      const customerId = customerOf(ctx);
      const [customer, latest] = await Promise.all([
        customers.getCustomer(ctx.tenant, customerId),
        orders.listOrders(ctx.tenant, { customerId, limit: 3 }),
      ]);
      return { ...customer, latestOrders: latest.items.map(toOrder) };
    },
  }),
  saveCustomerDetails: tool({
    description: 'Save the name or location that the customer gave you. Use null for no change.',
    permission: 'customers:write',
    input: z.object({
      name: z.string().trim().min(1).max(100).nullable(),
      location: z.string().trim().min(1).max(200).nullable(),
    }),
    output: z.object({ saved: z.literal(true) }),
    async run(ctx, { name, location }) {
      await customers.updateCustomer(ctx.tenant, customerOf(ctx), {
        ...(name && { name }),
        ...(location && { location }),
      });
      return { saved: true as const };
    },
    summary: async (_ctx, { name, location }) =>
      `Customer details: ${[name, location].filter(Boolean).join(', ') || 'no change'}`,
  }),
  addCustomerNote: tool({
    description: 'Write a note about the customer that only the team sees.',
    permission: 'customers:write',
    input: z.object({ text: z.string().trim().min(1).max(1000) }),
    output: z.object({ saved: z.literal(true) }),
    async run(ctx, { text }) {
      await customers.addNote(ctx.tenant, ctx.actor, customerOf(ctx), text);
      return { saved: true as const };
    },
    summary: async () => 'Note about the customer',
  }),
  qualifyLead: tool({
    description:
      'Record what the customer wants to buy, their budget and when they want it, once you know. ' +
      'Never guess: use null or "unknown". Ask at most one question at a time about this.',
    permission: 'customers:write',
    input: z.object({
      wants: z.string().trim().min(2).max(300),
      budget: z
        .number()
        .positive()
        .max(1_000_000_000)
        .nullable()
        .describe('In whole currency such as naira'),
      timing: z.enum(BUYING_TIMES),
    }),
    output: z.object({ leadStatus: z.string() }),
    run: (ctx, { wants, budget, timing }) =>
      customers.saveInterest(ctx.tenant, customerOf(ctx), {
        wants,
        budget: budget === null ? null : Math.round(budget * 100),
        timing,
      }),
    summary: async (_ctx, { wants }) => `Wants to buy: ${wants}`,
  }),
  updateLeadStatus: tool({
    description:
      'Record how interested the customer is: contacted, qualified (wants to buy) or lost.',
    permission: 'customers:write',
    // "customer" is missing on purpose: only a payment makes someone a customer.
    input: z.object({ status: z.enum(['contacted', 'qualified', 'lost']) }),
    output: z.object({ leadStatus: z.string() }),
    async run(ctx, { status }) {
      const customerId = customerOf(ctx);
      const { leadStatus } = await customers.getCustomer(ctx.tenant, customerId);
      if (leadStatus === 'customer') return { leadStatus };
      return customers.updateCustomer(ctx.tenant, customerId, { leadStatus: status });
    },
    summary: async (_ctx, { status }) => `Lead status: ${status}`,
  }),
  createOrder: tool({
    description:
      'Create an order for this customer. First state the items, quantities and total, and get a ' +
      'clear yes. The total does not include delivery. Discounts are not possible.',
    permission: 'orders:write',
    input: orderInput,
    output: orderOutput.extend({ note: z.string() }),
    async run(ctx, { items, deliveryAddress }) {
      const customerId = customerOf(ctx);
      const open = await orders.listOrders(ctx.tenant, {
        customerId,
        status: 'open',
        paymentStatus: 'unpaid',
        limit: MAX_UNPAID_ORDERS + 1,
      });
      // Orders reserve stock, so one person must not be able to take all of it.
      if (open.items.length >= MAX_UNPAID_ORDERS) {
        throw new AppError(
          409,
          'LIMIT_REACHED',
          'This customer already has several unpaid orders. Transfer to a person.',
        );
      }
      const order = await orders.createOrder(
        ctx.tenant,
        ctx.actor,
        createOrderSchema.parse({
          idempotencyKey: ctx.idempotencyKey,
          customerId,
          items,
          deliveryAddress,
          conversationId: ctx.conversationId?.toString(),
        }),
        'agent',
      );
      return {
        ...toOrder(order),
        note: 'Unpaid. The total does not include delivery. The team confirms the delivery fee.',
      };
    },
    summary: describeOrder,
    // A model may spell the address differently when it repeats itself.
    identity: ({ items }) => items.toSorted((a, b) => a.variantId.localeCompare(b.variantId)),
  }),
  getOrderStatus: tool({
    description:
      "See this customer's orders and whether the business has confirmed payment. Use null for " +
      'the latest orders.',
    permission: 'orders:read',
    input: z.object({ orderNumber: z.number().int().positive().nullable() }),
    output: z.object({ orders: z.array(orderOutput) }),
    async run(ctx, { orderNumber }) {
      const found = await orders.listOrders(ctx.tenant, {
        customerId: customerOf(ctx),
        limit: 5,
        ...(orderNumber && { number: orderNumber }),
      });
      return { orders: found.items.map(toOrder) };
    },
  }),
  generatePaymentLink: tool({
    description:
      'Get the link where this customer can pay an unpaid order online. Copy the link exactly. ' +
      'The amount is what is still to be paid.',
    permission: 'orders:write',
    input: z.object({ orderNumber: z.number().int().positive() }),
    output: z.object({ orderNumber: z.number(), total: z.string(), url: z.string() }),
    async run(ctx, { orderNumber }) {
      // Customers must not get goods for a payment in test mode, which moves no money.
      const allowTest = (await conversationOf(ctx)).channel === 'simulator';
      const customerId = customerOf(ctx);
      return linkForCustomer(ctx.app, ctx.tenant, ctx.actor, customerId, orderNumber, allowTest);
    },
    summary: async (_ctx, { orderNumber }) => `Payment link for order #${orderNumber}`,
  }),
  verifyPaymentStatus: tool({
    description:
      'Ask the payment provider now whether an order was paid online. Use this when the customer ' +
      'says that they paid with the link. It does not see bank transfers to the business.',
    permission: 'orders:read',
    input: z.object({ orderNumber: z.number().int().positive() }),
    output: z.object({ orders: z.array(orderOutput) }),
    async run(ctx, { orderNumber }) {
      const find = () =>
        orders.listOrders(ctx.tenant, {
          customerId: customerOf(ctx),
          number: orderNumber,
          limit: 1,
        });
      const [order] = (await find()).items;
      if (!order) throw notFound('Order');
      await checkOrder(ctx.app, ctx.tenant, order.id);
      return { orders: (await find()).items.map(toOrder) };
    },
  }),
  scheduleFollowUp: tool({
    description:
      'Write to this customer again at a later time, only if they asked for it or agreed to it. ' +
      'If WhatsApp does not allow a message by then, the team is reminded instead.',
    permission: 'conversations:write',
    input: z.object({
      date: z.iso.date().describe('YYYY-MM-DD, in the time zone of the business'),
      time: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .describe('HH:MM'),
      about: z.string().trim().min(2).max(300),
      customerAgreed: z
        .literal(true)
        .describe('true only if the customer asked for or agreed to it'),
    }),
    output: z.object({ scheduled: z.literal(true) }),
    async run(ctx, { date, time, about }) {
      const { businessId } = ctx.tenant;
      const { timezone } = await BusinessModel.findById(businessId).orFail().lean();
      const { from, to } = FOLLOW_UP_HOURS;
      const due = fromLocalTime(date, time, timezone);
      const ahead = due.getTime() - Date.now();
      if (time < from || time > to || ahead <= 0 || ahead > MAX_FOLLOW_UP_AHEAD) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Choose a time in the next 30 days, between ${from} and ${to}`,
        );
      }
      const conversationId = (await conversationOf(ctx))._id.toString();
      const input = { note: about, dueAt: due.toISOString() };
      await createFollowUp(ctx.tenant, ctx.actor, conversationId, input, true);
      return { scheduled: true as const };
    },
    summary: async (_ctx, { date, time, about }) => `Follow-up on ${date} at ${time}: ${about}`,
    // A model words the same promise differently when it repeats itself.
    identity: ({ date, time }) => ({ date, time }),
  }),
  getSalesSummary: tool({
    description: 'Orders, revenue, unpaid orders, new customers and conversations, last 30 days.',
    permission: 'orders:read',
    input: z.object({}),
    output: z.object({
      days: z.number(),
      orders: z.number(),
      revenue: z.string(),
      unpaidOrders: z.number(),
      newCustomers: z.number(),
      openConversations: z.number(),
      unreadConversations: z.number(),
    }),
    async run({ tenant }) {
      const summary = await orders.getSalesSummary(tenant);
      return { ...summary, revenue: money(summary.revenue, tenant.currency) };
    },
  }),
  listRecentOrders: tool({
    description: 'List the latest orders. Filter by payment or delivery status, or use null.',
    permission: 'orders:read',
    input: z.object({
      paymentStatus: z.enum(PAYMENT_STATUSES).nullable(),
      deliveryStatus: z.enum(FULFILMENT_STATUSES).nullable(),
    }),
    output: z.object({ orders: z.array(orderOutput.extend({ customer: z.string() })) }),
    async run({ tenant }, { paymentStatus, deliveryStatus }) {
      const found = await orders.listOrders(tenant, {
        limit: 20,
        status: 'open',
        ...(paymentStatus && { paymentStatus }),
        ...(deliveryStatus && { fulfilmentStatus: deliveryStatus }),
      });
      return { orders: found.items.map((o) => ({ ...toOrder(o), customer: o.customer.name })) };
    },
  }),
  listLowStock: tool({
    description: `List variants with ${products.LOW_STOCK} or fewer pieces left, lowest first.`,
    permission: 'products:read',
    input: z.object({}),
    output: z.object({ variants: z.array(z.object({ name: z.string(), quantity: z.number() })) }),
    async run({ tenant }) {
      const { businessId } = tenant;
      const low = await VariantModel.find({ businessId, quantity: { $lte: products.LOW_STOCK } })
        .sort({ quantity: 1, _id: 1 })
        .limit(50)
        .lean();
      const variants: { name: string; quantity: number }[] = [];
      const byId = new Map<string, Product>();
      for (const { productId, name, quantity } of low) {
        const key = productId.toString();
        const product = byId.get(key) ?? (await products.getProduct(tenant, key));
        byId.set(key, product);
        if (product.archived) continue;
        variants.push({
          name: name === 'Default' ? product.name : `${product.name}, ${name}`,
          quantity,
        });
      }
      return { variants };
    },
  }),
};

export const isChange = (name: AgentToolName) => TOOLS[name].summary !== undefined;

/** Runs a tool with input that was already validated, and removes unlisted fields. */
export async function runTool(name: AgentToolName, ctx: ToolContext, input: unknown) {
  const { run, output } = TOOLS[name];
  return output.parse(await run(ctx, input));
}

/** The same key for every attempt at one recorded change. */
export const actionKey = (actionId: Types.ObjectId) => `agent-action:${actionId.toString()}`;
