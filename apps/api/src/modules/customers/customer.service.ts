import type {
  CustomerDto,
  CustomerInterestDto,
  CustomerNoteDto,
  ImportResultDto,
  Page,
} from '@kasuwa/shared-types';
import {
  createCustomerSchema,
  type CreateCustomerInput,
  type CustomerQuery,
  type ImportInput,
  type UpdateCustomerInput,
} from '@kasuwa/validators';
import type { ClientSession, Types } from 'mongoose';
import { isDuplicateKeyError, withTransaction } from '../../database/connection.js';
import type { Actor, BusinessContext, TenantContext } from '../../middleware/request-types.js';
import { AppError, conflict, notFound } from '../../utils/errors.js';
import { normalizePhone } from '../../utils/phone.js';
import { contains, toPage } from '../../utils/query.js';
import { recordAudit } from '../audit/audit.service.js';
import { AutomationRunModel } from '../automations/automation.model.js';
import { startAutomations } from '../automations/start.js';
import { AgentActionModel } from '../agents/agent.model.js';
import { ConversationModel, MessageModel } from '../conversations/conversation.model.js';
import { FollowUpModel } from '../follow-ups/follow-up.model.js';
import { NotificationModel } from '../notifications/notification.model.js';
import { OrderModel } from '../orders/order.model.js';
import { TaskModel } from '../tasks/task.model.js';
import type { UserDocument } from '../users/user.model.js';
import { CustomerModel, CustomerNoteModel, type Customer } from './customer.model.js';

const MAX_EXPORT_ROWS = 10_000;

const toDto = (c: Customer): CustomerDto => ({
  id: c._id.toString(),
  name: c.name,
  phone: c.phone ?? null,
  email: c.email ?? null,
  location: c.location ?? null,
  language: c.language,
  leadStatus: c.leadStatus,
  tags: c.tags,
  optedOut: c.optedOut,
  interest: c.interest
    ? {
        wants: c.interest.wants,
        budget: c.interest.budget ?? null,
        timing: c.interest.timing,
        updatedAt: c.interest.updatedAt.toISOString(),
      }
    : null,
  createdAt: c.createdAt.toISOString(),
});

function withNormalizedPhone<T extends { phone?: string | null | undefined }>(
  { country }: BusinessContext,
  input: T,
): T {
  if (!input.phone) return input;
  const phone = normalizePhone(input.phone, country);
  if (!phone) {
    const message = 'Enter a valid phone number';
    throw new AppError(400, 'VALIDATION_ERROR', message, [{ path: 'phone', message }]);
  }
  return { ...input, phone };
}

const duplicate = (err: unknown) =>
  isDuplicateKeyError(err)
    ? conflict('Another customer already has this phone number or email address')
    : err;

export async function listCustomers(
  { businessId, country }: TenantContext,
  { cursor, limit, search, leadStatus, tag }: CustomerQuery,
): Promise<Page<CustomerDto>> {
  const phone = search && normalizePhone(search, country);
  const rows = await CustomerModel.find({
    businessId,
    ...(cursor && { _id: { $lt: cursor } }),
    ...(leadStatus && { leadStatus }),
    ...(tag && { tags: tag }),
    ...(search && {
      $or: [
        { name: contains(search) },
        { email: contains(search) },
        { phone: contains(search) },
        ...(phone ? [{ phone }] : []),
      ],
    }),
  })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  return toPage(rows, limit, toDto);
}

export async function getCustomer(
  { businessId }: BusinessContext,
  id: string,
): Promise<CustomerDto> {
  const customer = await CustomerModel.findOne({ businessId, _id: id }).lean();
  if (!customer) throw notFound('Customer');
  return toDto(customer);
}

/** Starts the automations for new customers. */
export const announceCustomer = (
  session: ClientSession,
  businessId: Types.ObjectId,
  customerId: Types.ObjectId,
) =>
  startAutomations(session, 'customer_created', {
    businessId,
    customerId,
    key: `customer:${customerId.toString()}`,
  });

/** Once per customer, however often their status changes back and forth. */
const announceQualified = (
  session: ClientSession,
  businessId: Types.ObjectId,
  customerId: Types.ObjectId,
) =>
  startAutomations(session, 'lead_qualified', {
    businessId,
    customerId,
    key: `qualified:${customerId.toString()}`,
  });

export async function createCustomer(
  tenant: TenantContext,
  input: CreateCustomerInput,
  { isImport = false } = {},
): Promise<CustomerDto> {
  const { businessId } = tenant;
  const values = withNormalizedPhone(tenant, input);
  try {
    return await withTransaction(async (session) => {
      const [customer] = await CustomerModel.create([{ ...values, businessId }], { session });
      if (!customer) throw new Error('Customer was not created');
      // An old customer list must not set off hundreds of automations.
      if (!isImport) await announceCustomer(session, businessId, customer._id);
      return toDto(customer);
    });
  } catch (err) {
    throw duplicate(err);
  }
}

export async function updateCustomer(
  tenant: BusinessContext,
  id: string,
  input: UpdateCustomerInput,
): Promise<CustomerDto> {
  const values = withNormalizedPhone(tenant, input);
  try {
    const { businessId } = tenant;
    await withTransaction(async (session) => {
      const before = await CustomerModel.findOneAndUpdate({ businessId, _id: id }, values, {
        session,
        returnDocument: 'before',
        runValidators: true,
      }).lean();
      if (!before) throw notFound('Customer');
      if (values.leadStatus === 'qualified' && before.leadStatus !== 'qualified') {
        await announceQualified(session, businessId, before._id);
      }
    });
    return await getCustomer(tenant, id);
  } catch (err) {
    throw duplicate(err);
  }
}

/**
 * Records what the customer wants to buy. Whether that makes them a qualified lead is a fixed rule:
 * they know what they want, and want it soon. Someone who has paid stays a customer.
 */
export async function saveInterest(
  tenant: BusinessContext,
  id: string,
  interest: Omit<CustomerInterestDto, 'updatedAt'>,
): Promise<CustomerDto> {
  const { businessId } = tenant;
  const isSoon = interest.timing === 'now' || interest.timing === 'this_week';
  const filter = { businessId, _id: id };
  await withTransaction(async (session) => {
    const customer = await CustomerModel.findOneAndUpdate(
      filter,
      { interest: { ...interest, updatedAt: new Date() } },
      { session, returnDocument: 'after', runValidators: true },
    ).lean();
    if (!customer) throw notFound('Customer');
    // The old status is part of the filter, so a payment at the same moment is not overwritten.
    const changed = await CustomerModel.updateOne(
      {
        ...filter,
        leadStatus: { $in: isSoon ? ['new', 'contacted', 'lost'] : ['new', 'lost'] },
      },
      { leadStatus: isSoon ? 'qualified' : 'contacted' },
      { session },
    );
    if (isSoon && changed.modifiedCount > 0) {
      await announceQualified(session, businessId, customer._id);
    }
  });
  return getCustomer(tenant, id);
}

/** Erases the person. Their orders stay for the accounts, without anything that identifies them. */
export async function deleteCustomer(
  { businessId }: TenantContext,
  actor: UserDocument,
  id: string,
): Promise<void> {
  await withTransaction(async (session) => {
    const customer = await CustomerModel.findOneAndDelete({ businessId, _id: id }, { session });
    if (!customer) throw notFound('Customer');
    await CustomerNoteModel.deleteMany({ businessId, customerId: id }, { session });
    await MessageModel.deleteMany({ businessId, customerId: id }, { session });
    await ConversationModel.deleteMany({ businessId, customerId: id }, { session });
    await AgentActionModel.deleteMany({ businessId, customerId: id }, { session });
    await FollowUpModel.deleteMany({ businessId, customerId: id }, { session });
    await AutomationRunModel.deleteMany({ businessId, customerId: id }, { session });
    await TaskModel.deleteMany({ businessId, customerId: id }, { session });
    await NotificationModel.deleteMany({ businessId, customerId: id }, { session });
    await OrderModel.updateMany(
      { businessId, 'customer.id': customer._id },
      {
        customer: { id: null, name: 'Deleted customer', phone: null },
        deliveryAddress: null,
        deliveryContactName: null,
        deliveryContactPhone: null,
        deliveryInstructions: null,
        conversationId: null,
        note: null,
      },
      { session },
    );
    await recordAudit(session, {
      businessId,
      actor,
      action: 'customer.deleted',
      targetType: 'customer',
      targetId: customer._id,
    });
  });
}

export async function listNotes(
  tenant: TenantContext,
  customerId: string,
): Promise<CustomerNoteDto[]> {
  const { businessId } = tenant;
  await getCustomer(tenant, customerId);
  const notes = await CustomerNoteModel.find({ businessId, customerId })
    .sort({ _id: -1 })
    .limit(100)
    .lean();
  return notes.map((n) => ({
    id: n._id.toString(),
    text: n.text,
    authorName: n.authorName,
    createdAt: n.createdAt.toISOString(),
  }));
}

export async function addNote(
  { businessId }: BusinessContext,
  actor: Actor,
  customerId: string,
  text: string,
): Promise<void> {
  await withTransaction(async (session) => {
    // Writing to the customer makes a simultaneous deletion conflict, so no note is left behind.
    const found = await CustomerModel.updateOne(
      { businessId, _id: customerId },
      { updatedAt: new Date() },
      { session },
    );
    if (found.matchedCount === 0) throw notFound('Customer');
    await CustomerNoteModel.create([{ businessId, customerId, text, authorName: actor.name }], {
      session,
    });
  });
}

/** Rows are independent: valid ones are saved, and the others are reported with their row number. */
export async function importCustomers(
  tenant: TenantContext,
  actor: UserDocument,
  { rows }: ImportInput,
): Promise<ImportResultDto> {
  const result: ImportResultDto = { created: 0, errors: [] };
  for (const [index, row] of rows.entries()) {
    try {
      const parsed = createCustomerSchema.safeParse(row);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new AppError(400, 'VALIDATION_ERROR', `${issue?.path.join('.')}: ${issue?.message}`);
      }
      await createCustomer(tenant, parsed.data, { isImport: true });
      result.created++;
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      result.errors.push({ row: index + 1, message: err.message });
    }
  }
  await withTransaction((session) =>
    recordAudit(session, {
      businessId: tenant.businessId,
      actor,
      action: 'customers.imported',
      targetType: 'customer',
      targetId: null,
      metadata: { created: result.created, failed: result.errors.length },
    }),
  );
  return result;
}

export async function exportCustomers(
  { businessId }: TenantContext,
  actor: UserDocument,
): Promise<{ customers: CustomerDto[]; truncated: boolean }> {
  const rows = await CustomerModel.find({ businessId })
    .sort({ _id: -1 })
    .limit(MAX_EXPORT_ROWS + 1)
    .lean();
  const customers = rows.slice(0, MAX_EXPORT_ROWS).map(toDto);
  await withTransaction((session) =>
    recordAudit(session, {
      businessId,
      actor,
      action: 'customers.exported',
      targetType: 'customer',
      targetId: null,
      metadata: { count: customers.length },
    }),
  );
  return { customers, truncated: rows.length > MAX_EXPORT_ROWS };
}
