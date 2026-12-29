import type { AutomationDto, AutomationRunDto, Page } from '@kasuwa/shared-types';
import type { AutomationInput, AutomationRunQuery } from '@kasuwa/validators';
import type { ClientSession } from 'mongoose';
import { withTransaction } from '../../database/connection.js';
import type { TenantContext } from '../../middleware/request-types.js';
import { AppError, notFound } from '../../utils/errors.js';
import { toPage } from '../../utils/query.js';
import { recordAudit, type AuditAction } from '../audit/audit.service.js';
import { CustomerModel } from '../customers/customer.model.js';
import { MembershipModel } from '../memberships/membership.model.js';
import type { UserDocument } from '../users/user.model.js';
import { AutomationModel, AutomationRunModel, type Automation } from './automation.model.js';

const MAX_AUTOMATIONS = 50;
const PERIOD = 30 * 86_400_000;

async function toDtos(
  { businessId }: TenantContext,
  automations: Automation[],
): Promise<AutomationDto[]> {
  const counts = await AutomationRunModel.aggregate<{
    _id: { id: Automation['_id']; status: string };
    count: number;
  }>([
    {
      $match: {
        businessId,
        automationId: { $in: automations.map((a) => a._id) },
        status: { $in: ['succeeded', 'failed'] },
        createdAt: { $gt: new Date(Date.now() - PERIOD) },
      },
    },
    { $group: { _id: { id: '$automationId', status: '$status' }, count: { $sum: 1 } } },
  ]);
  const count = (a: Automation, status: string) =>
    counts.find((c) => c._id.id.equals(a._id) && c._id.status === status)?.count ?? 0;
  return automations.map((a) => ({
    id: a._id.toString(),
    name: a.name,
    status: a.status,
    trigger: a.trigger,
    delayMinutes: a.delayMinutes,
    conditions: a.conditions,
    actions: a.actions,
    runs: { succeeded: count(a, 'succeeded'), failed: count(a, 'failed') },
    createdAt: a.createdAt.toISOString(),
  }));
}

export async function listAutomations(tenant: TenantContext): Promise<AutomationDto[]> {
  const rows = await AutomationModel.find({ businessId: tenant.businessId })
    .sort({ _id: -1 })
    .lean();
  return toDtos(tenant, rows);
}

export async function getAutomation(tenant: TenantContext, id: string): Promise<AutomationDto> {
  const row = await AutomationModel.findOne({ businessId: tenant.businessId, _id: id }).lean();
  const [dto] = row ? await toDtos(tenant, [row]) : [];
  if (!dto) throw notFound('Automation');
  return dto;
}

/** People named in actions must belong to this business. */
async function checkPeople({ businessId }: TenantContext, { actions }: AutomationInput) {
  for (const [i, action] of actions.entries()) {
    const id =
      action.type === 'notify'
        ? ['managers', 'team'].includes(action.to)
          ? null
          : action.to
        : 'userId' in action
          ? action.userId
          : null;
    if (id && !(await MembershipModel.exists({ businessId, userId: id }))) {
      const message = 'This person is not in the team';
      throw new AppError(400, 'VALIDATION_ERROR', message, [{ path: `actions.${i}`, message }]);
    }
  }
}

const audit = (
  session: ClientSession,
  { businessId }: TenantContext,
  actor: UserDocument,
  action: AuditAction,
  { _id, name }: Pick<Automation, '_id' | 'name'>,
) =>
  recordAudit(session, {
    businessId,
    actor,
    action,
    targetType: 'automation',
    targetId: _id,
    metadata: { name },
  });

/** Only what passes the waiting time from now on counts, so old conversations stay untouched. */
const scanFrom = (delayMinutes: number) => new Date(Date.now() - delayMinutes * 60_000);

export async function createAutomation(
  tenant: TenantContext,
  actor: UserDocument,
  input: AutomationInput,
): Promise<AutomationDto> {
  const { businessId } = tenant;
  await checkPeople(tenant, input);
  if ((await AutomationModel.countDocuments({ businessId })) >= MAX_AUTOMATIONS) {
    throw new AppError(409, 'LIMIT_REACHED', `You can have ${MAX_AUTOMATIONS} automations`);
  }
  const id = await withTransaction(async (session) => {
    const [created] = await AutomationModel.create([{ ...input, businessId }], { session });
    if (!created) throw new Error('Automation was not created');
    await audit(session, tenant, actor, 'automation.created', created);
    return created._id.toString();
  });
  return getAutomation(tenant, id);
}

/** Runs that wait already use the new version. Those that have started keep the old one. */
export async function updateAutomation(
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  input: AutomationInput,
): Promise<AutomationDto> {
  const { businessId } = tenant;
  await checkPeople(tenant, input);
  await withTransaction(async (session) => {
    const before = await AutomationModel.findOneAndUpdate({ businessId, _id: id }, input, {
      session,
      returnDocument: 'before',
    }).lean();
    if (!before) throw notFound('Automation');
    if (before.trigger !== input.trigger) {
      // They wait for an event that this automation is no longer about.
      await AutomationRunModel.updateMany(
        { businessId, automationId: id, status: 'waiting', step: 0 },
        { status: 'skipped', reason: 'The trigger was changed' },
        { session },
      );
    }
    if (before.trigger !== input.trigger || before.delayMinutes !== input.delayMinutes) {
      await AutomationModel.updateOne(
        { businessId, _id: id },
        { scannedUntil: scanFrom(input.delayMinutes) },
        { session },
      );
    }
    await audit(session, tenant, actor, 'automation.updated', { ...before, name: input.name });
  });
  return getAutomation(tenant, id);
}

export async function setAutomationStatus(
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  status: Automation['status'],
): Promise<AutomationDto> {
  const { businessId } = tenant;
  await withTransaction(async (session) => {
    const filter = { businessId, _id: id };
    const found = await AutomationModel.findOne(filter, null, { session }).lean();
    if (!found) throw notFound('Automation');
    if (found.status === status) return;
    await AutomationModel.updateOne(
      filter,
      { status, ...(status === 'active' && { scannedUntil: scanFrom(found.delayMinutes) }) },
      { session },
    );
    const action = status === 'active' ? 'automation.activated' : 'automation.paused';
    await audit(session, tenant, actor, action, found);
  });
  return getAutomation(tenant, id);
}

export async function deleteAutomation(
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
): Promise<void> {
  const { businessId } = tenant;
  await withTransaction(async (session) => {
    const found = await AutomationModel.findOneAndDelete(
      { businessId, _id: id },
      { session },
    ).lean();
    if (!found) throw notFound('Automation');
    await AutomationRunModel.deleteMany({ businessId, automationId: id }, { session });
    await audit(session, tenant, actor, 'automation.deleted', found);
  });
}

export async function listRuns(
  tenant: TenantContext,
  id: string,
  { cursor, limit, status }: AutomationRunQuery,
): Promise<Page<AutomationRunDto>> {
  const { businessId } = tenant;
  await getAutomation(tenant, id);
  const rows = await AutomationRunModel.find({
    businessId,
    automationId: id,
    ...(status && { status }),
    ...(cursor && { _id: { $lt: cursor } }),
  })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  const customers = await CustomerModel.find({
    businessId,
    _id: { $in: rows.flatMap((r) => r.customerId ?? []) },
  })
    .select('name')
    .lean();
  const names = new Map(customers.map((c) => [c._id.toString(), c.name]));
  return toPage(rows, limit, (r) => {
    const customerId = r.customerId?.toString() ?? '';
    const name = names.get(customerId);
    return {
      id: r._id.toString(),
      status: r.status,
      reason: r.reason ?? null,
      customer: name === undefined ? null : { id: customerId, name },
      orderId: r.orderId?.toString() ?? null,
      results: r.results.map(({ action, outcome, detail }) => ({
        action: action as AutomationRunDto['results'][number]['action'],
        outcome,
        detail,
      })),
      runAt: r.runAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
    };
  });
}

/** Continues a failed run at the action that failed. Actions that are done stay done. */
export async function retryRun({ businessId }: TenantContext, id: string): Promise<void> {
  const filter = { businessId, _id: id };
  const retried = await AutomationRunModel.updateOne(
    { ...filter, status: 'failed' },
    { status: 'waiting', reason: null, attempts: 0, runAt: new Date() },
  );
  if (retried.modifiedCount > 0) return;
  if (!(await AutomationRunModel.exists(filter))) throw notFound('Run');
  throw new AppError(409, 'INVALID_STATE', 'Only failed runs can be tried again');
}
