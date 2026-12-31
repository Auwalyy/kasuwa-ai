import type { Response } from 'express';
import type { Model, Types } from 'mongoose';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { TenantContext } from '../../middleware/request-types.js';
import { withTransaction } from '../../database/connection.js';
import { AgentActionModel, AgentModel } from '../agents/agent.model.js';
import { AuditLogModel } from '../audit/audit.model.js';
import { recordAudit } from '../audit/audit.service.js';
import { AutomationModel } from '../automations/automation.model.js';
import { InvoiceModel } from '../billing/billing.model.js';
import { getBusiness } from '../businesses/business.service.js';
import { ConversationModel, MessageModel } from '../conversations/conversation.model.js';
import { CustomerModel, CustomerNoteModel } from '../customers/customer.model.js';
import { FollowUpModel } from '../follow-ups/follow-up.model.js';
import { KnowledgeSourceModel } from '../knowledge/knowledge.model.js';
import { listMembers } from '../memberships/membership.service.js';
import { OrderEventModel, OrderModel, PaymentModel } from '../orders/order.model.js';
import { PaymentAttemptModel } from '../payments/payment.model.js';
import { ProductModel, StockMovementModel, VariantModel } from '../products/product.model.js';
import { TaskModel } from '../tasks/task.model.js';
import type { UserDocument } from '../users/user.model.js';

/**
 * Everything that belongs to a business, by name in the file. Collections with credentials
 * (accounts at payment providers and WhatsApp, payment links) are left out on purpose.
 */
const COLLECTIONS = {
  customers: CustomerModel,
  customerNotes: CustomerNoteModel,
  conversations: ConversationModel,
  messages: MessageModel,
  products: ProductModel,
  variants: VariantModel,
  stockMovements: StockMovementModel,
  orders: OrderModel,
  orderEvents: OrderEventModel,
  payments: PaymentModel,
  onlinePayments: PaymentAttemptModel,
  followUps: FollowUpModel,
  tasks: TaskModel,
  agents: AgentModel,
  agentActions: AgentActionModel,
  automations: AutomationModel,
  knowledge: KnowledgeSourceModel,
  invoices: InvoiceModel,
  activity: AuditLogModel,
};

/** One record at a time, so that the size of a business does not matter. */
async function* writeExport(businessId: Types.ObjectId) {
  const head = {
    exportedAt: new Date().toISOString(),
    amounts: 'In the smallest unit of the currency, such as kobo',
    business: await getBusiness(businessId),
    members: await listMembers(businessId),
  };
  yield JSON.stringify(head).slice(0, -1);
  for (const [name, collection] of Object.entries(COLLECTIONS)) {
    yield `,\n${JSON.stringify(name)}:[`;
    let separator = '\n';
    const rows = (collection as unknown as Model<unknown>)
      .find({ businessId }, { businessId: 0, __v: 0 })
      .sort({ _id: 1 })
      .lean()
      .cursor();
    for await (const row of rows) {
      yield separator + JSON.stringify(row);
      separator = ',\n';
    }
    yield ']';
  }
  yield '}\n';
}

export async function exportBusiness(
  { businessId }: TenantContext,
  actor: UserDocument,
  res: Response,
): Promise<void> {
  await withTransaction((session) =>
    recordAudit(session, {
      businessId,
      actor,
      action: 'business.exported',
      targetType: 'business',
      targetId: businessId,
    }),
  );
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="kasuwa-export.json"');
  res.setHeader('Cache-Control', 'no-store');
  // A fault in the middle ends the connection, so that nobody mistakes a part for the whole.
  await pipeline(Readable.from(writeExport(businessId)), res);
}
