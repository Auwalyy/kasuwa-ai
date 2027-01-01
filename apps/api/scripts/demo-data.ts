/**
 * One made-up fashion shop with two months of work, for development and demonstrations.
 *
 * Nobody in it can be reached: the addresses end in example.com, and the phone numbers belong to
 * no mobile network. The records are written directly, in batches and with dates in the past. So
 * they have to add up as if the services had made them. `test/demo-data.test.ts` checks that.
 */
import {
  APPROVABLE_TOOLS,
  toolsFor,
  type BusinessRole,
  type FulfilmentStatus,
} from '@kasuwa/shared-types';
import { automationSchema, type AutomationInput } from '@kasuwa/validators';
import { createHash, randomUUID } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import { withTransaction } from '../src/database/connection.js';
import { AgentModel } from '../src/modules/agents/agent.model.js';
import { AuditLogModel } from '../src/modules/audit/audit.model.js';
import { SessionModel } from '../src/modules/auth/session.model.js';
import { AutomationModel } from '../src/modules/automations/automation.model.js';
import { BusinessModel } from '../src/modules/businesses/business.model.js';
import {
  ConversationModel,
  MessageModel,
} from '../src/modules/conversations/conversation.model.js';
import { CustomerModel, CustomerNoteModel } from '../src/modules/customers/customer.model.js';
import { FollowUpModel } from '../src/modules/follow-ups/follow-up.model.js';
import { KnowledgeSourceModel } from '../src/modules/knowledge/knowledge.model.js';
import { MembershipModel } from '../src/modules/memberships/membership.model.js';
import {
  OrderEventModel,
  OrderModel,
  PaymentModel,
  type OrderEventType,
} from '../src/modules/orders/order.model.js';
import { tenantModels } from '../src/modules/privacy/deletion.js';
import {
  ProductModel,
  StockMovementModel,
  VariantModel,
} from '../src/modules/products/product.model.js';
import { TaskModel } from '../src/modules/tasks/task.model.js';
import { UserModel } from '../src/modules/users/user.model.js';
import { WhatsAppConnectionModel } from '../src/modules/whatsapp/connection.model.js';
import { hashPassword } from '../src/utils/crypto.js';
import { money } from '../src/utils/money.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NAIRA = 100;
const CURRENCY = 'NGN';

/** Fixed, so that `--reset` can only ever remove the business that this script made. */
export const DEMO_BUSINESS_ID = new Types.ObjectId('5eed0000000000000000de50');

export const DEMO_PEOPLE: { name: string; email: string; role: BusinessRole }[] = [
  { name: 'Demo Owner', email: 'owner@demo.example.com', role: 'owner' },
  { name: 'Demo Manager', email: 'manager@demo.example.com', role: 'manager' },
  { name: 'Demo Sales', email: 'sales@demo.example.com', role: 'sales_agent' },
];

interface DemoProduct {
  name: string;
  category: string;
  description: string;
  material: string;
  /** Name, price in naira, what is left today, and the sale price. */
  variants: [name: string, price: number, left: number, salePrice?: number][];
}
const PRODUCTS: DemoProduct[] = [
  {
    name: 'Ankara maxi dress',
    category: 'Dresses',
    description: 'Floor-length Ankara dress with side pockets and a tie belt.',
    material: '100% cotton',
    variants: [
      ['Size 10', 28_000, 9],
      ['Size 12', 28_000, 14],
      ['Size 14', 28_000, 2],
    ],
  },
  {
    name: 'Adire two-piece set',
    category: 'Sets',
    description: 'Hand-dyed Adire shirt and trousers. Every piece looks slightly different.',
    material: 'Cotton',
    variants: [
      ['Medium', 35_000, 8],
      ['Large', 35_000, 6, 31_500],
    ],
  },
  {
    name: 'Men’s senator wear',
    category: 'Menswear',
    description: 'Plain senator top and trousers with light embroidery on the chest.',
    material: 'Cashmere blend',
    variants: [
      ['Large', 45_000, 7],
      ['Extra large', 45_000, 5],
    ],
  },
  {
    name: 'Lace blouse',
    category: 'Tops',
    description: 'Lined lace blouse with short sleeves.',
    material: 'Cord lace',
    variants: [
      ['Small', 18_500, 11],
      ['Medium', 18_500, 0],
    ],
  },
  {
    name: 'Aso oke gele',
    category: 'Accessories',
    description: 'Head tie in wine and gold, 2 metres long.',
    material: 'Aso oke',
    variants: [['Default', 15_000, 20]],
  },
  {
    name: 'Beaded clutch bag',
    category: 'Accessories',
    description: 'Hand-beaded evening bag with a chain.',
    material: 'Glass beads',
    variants: [['Default', 22_000, 4, 19_000]],
  },
];

interface DemoCustomer {
  name: string;
  area: string;
  language: 'en' | 'pcm' | 'ha';
  tags?: string[];
  lead?: 'new' | 'contacted' | 'qualified' | 'lost';
  /** What is being talked about now: who wrote, what, and how many minutes ago. */
  talk?: [from: 'customer' | 'team', text: string, minutesAgo: number][];
  handoff?: string;
  isUrgent?: boolean;
}
/** The first ones buy. Those with a `lead` have not bought anything yet. */
const CUSTOMERS: DemoCustomer[] = [
  {
    name: 'Zainab (demo)',
    area: 'Yaba',
    language: 'en',
    tags: ['vip'],
    talk: [['customer', 'Hello, has my order left your shop yet?', 42]],
  },
  {
    name: 'Emeka (demo)',
    area: 'Surulere',
    language: 'pcm',
    talk: [
      ['customer', 'Abeg, how much be the senator wear for XL?', 190],
      ['team', 'Good afternoon! The extra large is ₦45,000. Delivery in Surulere is ₦2,500.', 176],
      ['customer', 'E too cost o. You fit do 40k?', 23],
    ],
  },
  {
    name: 'Hauwa (demo)',
    area: 'Ikeja',
    language: 'ha',
    talk: [
      ['customer', 'Sannu, kuna da gele ja?', 300],
      ['team', 'Sannu Hauwa! Muna da gele mai launin ja da zinariya, ₦15,000.', 280],
    ],
  },
  {
    name: 'Folake (demo)',
    area: 'Lekki',
    language: 'en',
    tags: ['wholesale'],
    isUrgent: true,
    handoff: 'The customer asked to speak to a person',
    talk: [
      ['customer', 'The dress you sent is the wrong size. I need it for Saturday.', 75],
      ['customer', 'Please let me talk to somebody.', 71],
    ],
  },
  { name: 'Ibrahim (demo)', area: 'Agege', language: 'ha' },
  { name: 'Ngozi (demo)', area: 'Festac', language: 'en', tags: ['vip'] },
  { name: 'Seun (demo)', area: 'Gbagada', language: 'pcm' },
  { name: 'Mariam (demo)', area: 'Victoria Island', language: 'en' },
  { name: 'Chidi (demo)', area: 'Maryland', language: 'en' },
  { name: 'Yetunde (demo)', area: 'Ikorodu', language: 'pcm' },
  {
    name: 'Blessing (demo)',
    area: 'Ajah',
    language: 'en',
    lead: 'qualified',
    tags: ['aso-ebi'],
    talk: [
      ['customer', 'Good morning. I need 12 Adire sets for a wedding. Is there a discount?', 1_500],
      ['team', 'Good morning! For 12 sets we can take 10% off. When is the wedding?', 1_460],
      ['customer', 'It is in three weeks. Let me confirm the sizes and get back to you.', 1_400],
      ['team', 'Perfect, I will check with you again.', 1_395],
    ],
  },
  {
    name: 'Tobi (demo)',
    area: 'Ogba',
    language: 'pcm',
    lead: 'new',
    talk: [['customer', 'Una dey deliver to Ibadan?', 8]],
  },
  {
    name: 'Aisha (demo)',
    area: 'Oshodi',
    language: 'en',
    lead: 'contacted',
    talk: [
      ['customer', 'Is the lace blouse available in medium?', 2_900],
      ['team', 'The medium is sold out at the moment. Small is available.', 2_850],
    ],
  },
  {
    name: 'Kunle (demo)',
    area: 'Apapa',
    language: 'en',
    lead: 'lost',
    talk: [
      ['customer', 'Do you have shoes?', 20_000],
      ['team', 'Sorry, we only sell clothes and accessories.', 19_950],
    ],
  },
];
const BUYERS = CUSTOMERS.filter((c) => !c.lead).length;

/** What became of the latest orders, newest first, with their age in hours. */
type Outcome =
  | 'new'
  | 'part_paid'
  | 'paid'
  | 'processing'
  | 'ready'
  | 'shipped'
  | 'delivery_failed'
  | 'pay_on_delivery'
  | 'delivered'
  | 'returned'
  | 'cancelled';
const LATEST: [outcome: Outcome, ageHours: number][] = [
  ['new', 2],
  ['new', 7],
  ['paid', 10],
  ['part_paid', 21],
  ['processing', 27],
  ['ready', 33],
  ['shipped', 50],
  ['shipped', 58],
  ['new', 75],
  ['delivery_failed', 99],
  ['pay_on_delivery', 120],
];
const EARLIER = 38;
const DAYS = 58;
const orderPlan = (): [outcome: Outcome, ageHours: number][] => {
  const first = 150;
  const gap = (DAYS * 24 - first) / (EARLIER - 1);
  const earlier = Array.from({ length: EARLIER }, (_, i): [Outcome, number] => [
    i % 11 === 4 ? 'cancelled' : i % 13 === 6 ? 'returned' : 'delivered',
    // More recently there were more orders, so that the reports show growth.
    first + gap * (EARLIER - 1) * (i / (EARLIER - 1)) ** 1.3,
  ]);
  return [...LATEST, ...earlier].reverse();
};

const KNOWLEDGE = [
  {
    title: 'Delivery',
    text: 'We deliver in Lagos within 1 to 3 working days. Delivery costs ₦2,500 on the mainland and ₦3,500 on the island. Outside Lagos it takes 3 to 5 working days and costs ₦5,000. Orders are sent after full payment.',
  },
  {
    title: 'Returns and exchanges',
    text: 'Customers can return or exchange unworn clothes with their tags within 7 days of delivery. Head ties and items on sale cannot be returned. The customer pays for sending the goods back, unless we sent the wrong item.',
  },
  {
    title: 'Sizes',
    text: 'Size 10 fits a bust of 36 inches and a waist of 29 inches. Size 12 fits a bust of 38 inches and a waist of 31 inches. Size 14 fits a bust of 40 inches and a waist of 33 inches. Between two sizes, take the larger one.',
  },
];

/** The same numbers every time, so that a problem can be reproduced. */
function createRandom(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return (state >>> 8) % below;
  };
}
const pick = <T>(list: readonly T[], at: number): T => {
  const found = list[at % list.length];
  if (found === undefined) throw new Error('The list is empty');
  return found;
};
/** Lists are sorted by ID, so IDs have to follow the dates. */
const idAt = (at: number) => new Types.ObjectId(Types.ObjectId.generate(Math.floor(at / 1000)));
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

interface Options {
  password: string;
  now: number;
  /** For the draft agent. Without a model there is none. */
  model: string | null;
  /** Without one, documents would wait for ever. */
  hasEmbedder: boolean;
}

/** Everything as plain documents. Nothing here touches the database. */
function build(ownerId: Types.ObjectId, staffId: Types.ObjectId, options: Options) {
  const { now, model, hasEmbedder } = options;
  const businessId = DEMO_BUSINESS_ID;
  const random = createRandom(7);
  const start = now - 75 * DAY;
  const team = ['Demo Owner', 'Demo Manager', 'Demo Sales'] as const;

  const products = PRODUCTS.map(({ name, category, description, material }, i) => ({
    _id: idAt(start + i * HOUR),
    businessId,
    name,
    category,
    description,
    attributes: [{ name: 'Material', value: material }],
    createdAt: new Date(start + i * HOUR),
  }));
  const variants = PRODUCTS.flatMap(({ name, variants: list }, p) =>
    list.map(([variant, price, left, salePrice], v) => ({
      _id: idAt(start + p * HOUR + v * MINUTE),
      businessId,
      productId: pick(products, p)._id,
      name: variant,
      title: variant === 'Default' ? name : `${name}, ${variant}`,
      sku: `DEMO-${p + 1}${v + 1}`,
      price: price * NAIRA,
      salePrice: salePrice ? salePrice * NAIRA : null,
      quantity: left,
      createdAt: new Date(start + p * HOUR),
    })),
  );
  const movements: object[] = [];
  /** Counts back from what is left today, to find out how much there was on the first day. */
  const opening = new Map(variants.map((v) => [v, v.quantity]));
  const move = (
    line: { variant: (typeof variants)[number] },
    change: number,
    at: number,
    reason: string,
    actorName: string,
  ) => {
    const { variant } = line;
    opening.set(variant, (opening.get(variant) ?? 0) - change);
    movements.push({
      _id: idAt(at),
      businessId,
      productId: variant.productId,
      variantId: variant._id,
      change,
      reason,
      actorName,
      createdAt: new Date(at),
    });
  };

  const people = CUSTOMERS.map((customer, i) => ({
    ...customer,
    phone: `+2348000000${String(101 + i)}`,
    /** Replaced below, once it is clear when the customer first wrote. */
    _id: new Types.ObjectId(),
    conversationId: new Types.ObjectId(),
    messages: (customer.talk ?? []).map(([from, text, minutesAgo]) => ({
      from,
      text,
      at: now - minutesAgo * MINUTE,
    })),
    hasPaid: false,
  }));

  const events: object[] = [];
  const payments: object[] = [];
  const orders = orderPlan().map(([outcome, ageHours], i) => {
    const number = i + 1;
    const at = now - ageHours * HOUR;
    const _id = idAt(at);
    const customer = pick(people.slice(0, BUYERS), i * 7 + random(3));
    const seller = pick(team, i);
    const isWalkIn = i % 6 === 5;

    const first = pick(variants, random(variants.length));
    const second = pick(variants, variants.indexOf(first) + 1 + random(variants.length - 1));
    const lines = [first, ...(i % 3 === 0 ? [second] : [])].map((variant) => ({
      variant,
      quantity: 1 + (random(5) === 0 ? 1 : 0),
    }));
    const isAll = outcome === 'returned';
    const items = lines.map(({ variant, quantity }) => {
      const unitPrice = variant.salePrice ?? variant.price;
      return {
        productId: variant.productId,
        variantId: variant._id,
        name: variant.title,
        sku: variant.sku,
        unitPrice,
        quantity,
        returnedQuantity: isAll ? quantity : 0,
        total: unitPrice * quantity,
      };
    });
    const subtotal = items.reduce((sum, item) => sum + item.total, 0);
    const discount = i % 9 === 2 ? 1_000 * NAIRA : 0;
    const deliveryFee = pick([2_500, 3_500], i) * NAIRA;
    const total = subtotal - discount + deliveryFee;

    // The steps are spread over the age of the order, so that none lies in the future.
    const age = now - at;
    const moment = (hours: number) => at + Math.min(hours * HOUR, (age * hours) / (hours + 30));
    const happen = (type: OrderEventType, when: number, detail: string | null = null) =>
      events.push({
        _id: idAt(when),
        businessId,
        orderId: _id,
        type,
        actorName: seller,
        detail,
        createdAt: new Date(when),
      });
    happen('created', at);
    for (const line of lines) move(line, -line.quantity, at, `Order #${number}`, seller);

    let paidAmount = 0;
    let paidAt: Date | null = null;
    const pay = (amount: number, when: number, method: 'bank_transfer' | 'cash' | 'pos') => {
      const reference = method === 'cash' ? null : `DEMO-${String(number).padStart(4, '0')}`;
      paidAmount += amount;
      if (paidAmount === total) paidAt = new Date(when);
      customer.hasPaid = true;
      payments.push({
        _id: idAt(when),
        businessId,
        orderId: _id,
        kind: 'payment',
        source: 'manual',
        method,
        reference,
        amount,
        currency: CURRENCY,
        recordedBy: ownerId,
        createdAt: new Date(when),
      });
      const how = [money(amount, CURRENCY), method.replace('_', ' '), reference];
      happen('payment_recorded', when, how.filter(Boolean).join(', '));
    };

    const steps: Exclude<FulfilmentStatus, 'unfulfilled' | 'returned'>[] = [];
    if (outcome === 'part_paid') {
      pay(Math.round(total / 2 / NAIRA) * NAIRA, moment(2), 'bank_transfer');
    } else if (!['new', 'cancelled', 'pay_on_delivery'].includes(outcome)) {
      pay(total, moment(2), pick(['bank_transfer', 'bank_transfer', 'pos'] as const, i));
    }
    const progress = ['processing', 'ready', 'shipped'] as const;
    const reached = progress.findIndex((step) => step === outcome);
    if (reached >= 0) steps.push(...progress.slice(0, reached + 1));
    else if (outcome === 'delivery_failed') steps.push(...progress, 'delivery_failed');
    else if (['delivered', 'returned', 'pay_on_delivery'].includes(outcome))
      steps.push(...progress, 'delivered');
    const tracking = `DEMO-T${number}`;
    steps.forEach((step, s) => {
      const detail =
        step === 'shipped'
          ? `Dispatch rider, ${tracking}`
          : step === 'delivery_failed'
            ? 'Nobody was at home'
            : null;
      happen(step, moment(5 + s * 9), detail);
    });

    let refundedAmount = 0;
    if (outcome === 'returned') {
      const back = moment(70);
      const what = items.map((item) => `${item.quantity} × ${item.name}`).join(', ');
      happen('returned', back, `${what}, not sellable, Stained`);
      refundedAmount = total;
      const refunded = moment(72);
      payments.push({
        _id: idAt(refunded),
        businessId,
        orderId: _id,
        kind: 'refund',
        source: 'manual',
        amount: total,
        currency: CURRENCY,
        recordedBy: ownerId,
        createdAt: new Date(refunded),
      });
      happen('refund_recorded', refunded, `${money(total, CURRENCY)}, Stained`);
    }
    if (outcome === 'cancelled') {
      const when = moment(20);
      happen('cancelled', when, 'The customer changed their mind');
      for (const line of lines)
        move(line, line.quantity, when, `Order #${number} cancelled`, seller);
    }

    if (!isWalkIn) {
      customer.messages.push(
        {
          from: 'customer',
          text: `Hello, I want to buy the ${first.title}.`,
          at: at - 25 * MINUTE,
        },
        {
          from: 'team',
          text: `It is available. Your total is ${money(total, CURRENCY)} with delivery. Shall I place the order?`,
          at: at - 12 * MINUTE,
        },
        { from: 'customer', text: 'Yes please.', at: at - 5 * MINUTE },
        { from: 'team', text: `Thank you! This is order #${number}.`, at },
      );
    }
    return {
      _id,
      businessId,
      number,
      idempotencyKey: `demo-order-${number}-${randomUUID()}`,
      requestHash: sha256(`demo-order-${number}`),
      customer: { id: customer._id, name: customer.name, phone: customer.phone },
      items,
      currency: CURRENCY,
      subtotal,
      discount,
      deliveryFee,
      total,
      paidAmount,
      refundedAmount,
      status: outcome === 'cancelled' ? 'cancelled' : 'open',
      paymentStatus:
        refundedAmount > 0
          ? 'refunded'
          : paidAmount === 0
            ? 'unpaid'
            : paidAmount < total
              ? 'partially_paid'
              : 'paid',
      fulfilmentStatus: isAll ? 'returned' : (steps.at(-1) ?? 'unfulfilled'),
      paidAt,
      deliveryAddress: `${1 + random(90)} Example Street, ${customer.area}, Lagos`,
      ...(steps.includes('shipped') && {
        courier: 'Dispatch rider',
        trackingReference: tracking,
      }),
      conversationId: isWalkIn ? null : customer.conversationId,
      createdAt: new Date(at),
    };
  });
  for (const [variant, quantity] of opening) {
    const at = variant.createdAt.getTime();
    movements.push({
      _id: idAt(at),
      businessId,
      productId: variant.productId,
      variantId: variant._id,
      change: quantity,
      reason: 'Opening stock',
      actorName: 'Demo Owner',
      createdAt: new Date(at),
    });
  }

  const messages: object[] = [];
  const conversations = people.flatMap((person) => {
    const talk = person.messages.toSorted((a, b) => a.at - b.at);
    const last = talk.at(-1);
    if (!last) return [];
    for (const { from, text, at } of talk) {
      const isInbound = from === 'customer';
      messages.push({
        _id: idAt(at),
        businessId,
        conversationId: person.conversationId,
        customerId: person._id,
        channel: 'simulator',
        kind: isInbound ? 'inbound' : 'outbound',
        text,
        authorName: isInbound ? person.name : 'Demo Sales',
        externalId: `demo-${randomUUID()}`,
        status: isInbound ? null : 'sent',
        createdAt: new Date(at),
      });
    }
    const answered = talk.findLastIndex((m) => m.from === 'team');
    const open = talk.slice(answered + 1);
    const inbound = talk.findLast((m) => m.from === 'customer');
    return [
      {
        _id: person.conversationId,
        businessId,
        channel: 'simulator',
        contactId: person.phone,
        customerId: person._id,
        status: person.talk && person.lead !== 'lost' ? 'open' : 'resolved',
        priority: person.isUrgent ? 'high' : 'normal',
        assigneeId: person.handoff || person.lead === 'qualified' ? staffId : null,
        tags: person.isUrgent ? ['complaint'] : [],
        unreadCount: open.length,
        lastMessageText: last.text.slice(0, 200),
        lastMessageFromCustomer: last.from === 'customer',
        lastMessageAt: new Date(last.at),
        lastInboundAt: inbound ? new Date(inbound.at) : null,
        waitingSince: open[0] ? new Date(open[0].at) : null,
        repliedAt: answered >= 0 ? new Date(talk[answered]?.at ?? last.at) : null,
        ai: person.handoff ? 'paused' : 'active',
        handoffReason: person.handoff ?? null,
        language: person.language,
        // No agent answers what was written before it was switched on.
        aiPendingAt: null,
        createdAt: new Date(talk[0]?.at ?? last.at),
      },
    ];
  });

  const customers = people.map((person) => {
    const firstAt = Math.min(now - DAY, ...person.messages.map((m) => m.at));
    return {
      _id: person._id,
      businessId,
      name: person.name,
      phone: person.phone,
      location: `${person.area}, Lagos`,
      language: person.language,
      leadStatus: person.lead ?? (person.hasPaid ? 'customer' : 'qualified'),
      tags: person.tags ?? [],
      createdAt: new Date(firstAt),
    };
  });
  const byName = (name: string) => {
    const found = people.find((p) => p.name.startsWith(name));
    if (!found) throw new Error(`There is no customer ${name}`);
    return found;
  };
  const wedding = byName('Blessing');
  const complaint = byName('Folake');

  const followUp = (
    person: typeof wedding,
    note: string,
    dueAt: number,
    status: 'scheduled' | 'due' | 'done',
  ) => ({
    businessId,
    conversationId: person.conversationId,
    customerId: person._id,
    note,
    dueAt: new Date(dueAt),
    status,
    createdByName: 'Demo Sales',
    byAgent: false,
    createdAt: new Date(Math.min(dueAt, now) - DAY),
  });
  const task = (title: string, dueAt: number, rest: object = {}) => ({
    businessId,
    title,
    dueAt: new Date(dueAt),
    createdByName: 'Demo Manager',
    createdAt: new Date(now - DAY),
    ...rest,
  });
  const automation = (status: 'active' | 'paused', input: AutomationInput) => ({
    businessId,
    status,
    ...automationSchema.parse(input),
  });

  // The running API turns these into searchable text.
  const sources = (hasEmbedder ? KNOWLEDGE : []).map((source) => ({
    _id: new Types.ObjectId(),
    businessId,
    kind: 'text',
    textHash: sha256(source.text),
    ...source,
  }));

  return {
    orderCount: orders.length,
    documents: [
      [ProductModel, products],
      // Without `title`, which is not part of the model.
      [VariantModel, variants],
      [StockMovementModel, movements],
      [CustomerModel, customers],
      [
        CustomerNoteModel,
        [
          {
            businessId,
            customerId: wedding._id,
            text: 'Wants 12 matching sets. Promised 10% off.',
            authorName: 'Demo Sales',
          },
        ],
      ],
      [ConversationModel, conversations],
      [MessageModel, messages],
      [OrderModel, orders],
      [OrderEventModel, events],
      [PaymentModel, payments],
      [
        FollowUpModel,
        [
          followUp(wedding, 'Ask for the 12 sizes', now + 2 * DAY, 'scheduled'),
          followUp(
            byName('Aisha'),
            'Say when the medium blouse is back',
            now + 5 * DAY,
            'scheduled',
          ),
          followUp(byName('Emeka'), 'Answer about the price', now - 3 * HOUR, 'due'),
          followUp(byName('Ngozi'), 'Ask whether the dress fits', now - 6 * DAY, 'done'),
        ],
      ],
      [
        TaskModel,
        [
          task('Order more lace blouses in medium', now + 3 * DAY),
          task('Exchange the dress of the wrong size', now + DAY, {
            assigneeId: staffId,
            customerId: complaint._id,
            conversationId: complaint.conversationId,
          }),
          task('Photograph the new Adire sets', now - 2 * DAY, { status: 'done' }),
        ],
      ],
      [
        AutomationModel,
        [
          automation('active', {
            name: 'Tell managers about low stock',
            trigger: 'low_stock',
            delayMinutes: 0,
            conditions: [],
            actions: [
              { type: 'notify', text: 'A product is running out. Order more.', to: 'managers' },
            ],
          }),
          automation('paused', {
            name: 'Remind about unpaid orders',
            trigger: 'order_unpaid',
            delayMinutes: 24 * 60,
            conditions: [],
            actions: [
              {
                type: 'send_message',
                text: 'Hello! Your order is still waiting for payment. Do you need any help?',
                template: null,
              },
            ],
          }),
        ],
      ],
      [KnowledgeSourceModel, sources],
      [
        AgentModel,
        // A draft: a person has to test it before it answers anyone.
        model
          ? [
              {
                businessId,
                type: 'sales',
                audience: 'customers',
                name: 'Demo sales agent',
                languages: ['en', 'pcm', 'ha'],
                tone: 'friendly',
                model,
                tools: toolsFor('sales'),
                approvalTools: [...APPROVABLE_TOOLS],
                knowledge: sources.map((source) => source._id),
              },
            ]
          : [],
      ],
      [
        AuditLogModel,
        [
          {
            businessId,
            actorId: ownerId,
            actorName: 'Demo Owner',
            action: 'business.created',
            targetType: 'business',
            targetId: businessId,
            createdAt: new Date(start),
          },
        ],
      ],
    ] as [mongoose.Model<unknown>, object[]][],
  };
}

export const hasDemo = async () => (await BusinessModel.exists({ _id: DEMO_BUSINESS_ID })) !== null;

/** Removes the demo business and nothing else. The demo accounts stay, and get a new password. */
export async function removeDemo(): Promise<void> {
  const businessId = DEMO_BUSINESS_ID;
  if (await WhatsAppConnectionModel.exists({ businessId })) {
    throw new Error('The demo business has a WhatsApp connection. Disconnect it in the app first.');
  }
  await Promise.all(tenantModels().map((m) => m.deleteMany({ businessId })));
  // Last, so that a removal that was interrupted can be repeated.
  await BusinessModel.deleteOne({ _id: businessId });
}

/** All or nothing. */
export async function createDemo(options: Options) {
  const { password, now } = options;
  const passwordHash = await hashPassword(password);
  return withTransaction(async (session) => {
    const userIds: Types.ObjectId[] = [];
    for (const { name, email } of DEMO_PEOPLE) {
      const user = await UserModel.findOneAndUpdate(
        { email },
        {
          name,
          passwordHash,
          emailVerifiedAt: new Date(now),
          twoFactorAt: null,
          twoFactorSecret: null,
          recoveryHashes: [],
        },
        { session, upsert: true, returnDocument: 'after' },
      ).orFail();
      userIds.push(user._id);
    }
    // Whoever was signed in with the old password has to use the new one.
    await SessionModel.deleteMany({ userId: { $in: userIds } }, { session });
    const { documents, orderCount } = build(pick(userIds, 0), pick(userIds, 2), options);
    await BusinessModel.create(
      [
        {
          _id: DEMO_BUSINESS_ID,
          name: 'Demo Fashion House',
          industry: 'fashion',
          country: 'NG',
          city: 'Lagos',
          currency: CURRENCY,
          timezone: 'Africa/Lagos',
          description: 'A made-up shop with made-up customers, orders and payments.',
          onboardingCompletedAt: new Date(now - 75 * DAY),
          lastOrderNumber: orderCount,
          createdAt: new Date(now - 75 * DAY),
        },
      ],
      { session },
    );
    await MembershipModel.insertMany(
      DEMO_PEOPLE.map(({ role }, i) => ({
        businessId: DEMO_BUSINESS_ID,
        userId: pick(userIds, i),
        role,
      })),
      { session },
    );
    const counts: Record<string, number> = {};
    for (const [model, list] of documents) {
      if (list.length > 0) await model.insertMany(list, { session });
      counts[model.modelName] = list.length;
    }
    return counts;
  });
}
