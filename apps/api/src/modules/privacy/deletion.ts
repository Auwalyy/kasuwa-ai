import type { BusinessDto } from '@kasuwa/shared-types';
import mongoose, { type Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import { withTransaction } from '../../database/connection.js';
import type { TenantContext } from '../../middleware/request-types.js';
import { accountDeletedEmail, businessDeletionEmail } from '../../services/email-templates.js';
import { forbidden } from '../../utils/errors.js';
import { AccountEventModel } from '../account/account-event.model.js';
import { recordAudit } from '../audit/audit.service.js';
import { SessionModel } from '../auth/session.model.js';
import { UserTokenModel } from '../auth/user-token.model.js';
import { InvoiceModel } from '../billing/billing.model.js';
import { formatDay } from '../billing/periods.js';
import { BusinessModel } from '../businesses/business.model.js';
import { toBusinessDto } from '../businesses/business.service.js';
import { ConversationModel, MessageModel } from '../conversations/conversation.model.js';
import { InvitationModel } from '../invitations/invitation.model.js';
import { MembershipModel } from '../memberships/membership.model.js';
import { leaveAllBusinesses } from '../memberships/membership.service.js';
import { NotificationModel } from '../notifications/notification.model.js';
import { recordPlatformAudit } from '../platform/platform.model.js';
import { TaskModel } from '../tasks/task.model.js';
import { UserModel, type UserDocument } from '../users/user.model.js';
import { unsubscribe } from '../whatsapp/connection.service.js';

const DAY = 86_400_000;
/** Time to notice and to undo a deletion that was a mistake, or not by the owner. */
const WAIT_DAYS = 14;
const UNCONFIRMED_DAYS = 30;

export async function setDeletion(
  ctx: AppContext,
  { businessId }: TenantContext,
  actor: UserDocument,
  isWanted: boolean,
): Promise<BusinessDto> {
  const { business, changed, owners } = await withTransaction(async (session) => {
    // Asking again does not move the date.
    const updated = await BusinessModel.updateOne(
      { _id: businessId, deletionAt: isWanted ? null : { $ne: null } },
      { deletionAt: isWanted ? new Date(Date.now() + WAIT_DAYS * DAY) : null },
      { session },
    );
    const current = await BusinessModel.findById(businessId, null, { session }).orFail().lean();
    if (updated.modifiedCount === 0) return { business: current, changed: false, owners: [] };
    await recordAudit(session, {
      businessId,
      actor,
      action: isWanted ? 'business.deletion_planned' : 'business.deletion_cancelled',
      targetType: 'business',
      targetId: businessId,
    });
    const memberships = await MembershipModel.find({ businessId, role: 'owner' }, 'userId', {
      session,
    }).lean();
    const users = await UserModel.find({ _id: { $in: memberships.map((m) => m.userId) } }, null, {
      session,
    }).lean();
    return { business: current, changed: true, owners: users };
  });
  if (changed) {
    ctx.background.run('deletion email', async () => {
      const when = business.deletionAt ? formatDay(business.deletionAt) : null;
      for (const { email, name } of owners) {
        await ctx.mailer.send(
          businessDeletionEmail(ctx.env.WEB_ORIGIN, email, name, business, actor.name, when),
        );
      }
    });
  }
  return toBusinessDto(business);
}

export async function setRetention(
  { businessId }: TenantContext,
  actor: UserDocument,
  months: number | null,
): Promise<BusinessDto> {
  return withTransaction(async (session) => {
    const business = await BusinessModel.findByIdAndUpdate(
      businessId,
      { messageMonths: months },
      { session, returnDocument: 'after' },
    )
      .orFail()
      .lean();
    await recordAudit(session, {
      businessId,
      actor,
      action: 'business.retention_changed',
      targetType: 'business',
      targetId: businessId,
      metadata: { months },
    });
    return toBusinessDto(business);
  });
}

/** All collections of businesses, also those that are added later. */
export const tenantModels = () =>
  Object.values(mongoose.models).filter((m) => m.schema.path('businessId') !== undefined);

/** Can stop at any point and be repeated, because the business itself goes last. */
async function erase(ctx: AppContext, businessId: Types.ObjectId, name: string): Promise<void> {
  // First everything through which people, customers or timers could add something.
  await MembershipModel.deleteMany({ businessId });
  await unsubscribe(ctx, businessId);
  // Records of money that KASUWA AI received have to be kept for its own accounts.
  const kept = { businessId, mode: 'live' as const, receivedAmount: { $gt: 0 } };
  await InvoiceModel.updateMany(kept, { businessName: name, createdByName: 'Deleted' });
  // Twice, for what a running job added meanwhile.
  for (let round = 0; round < 2; round += 1) {
    for (const collection of tenantModels()) {
      const except =
        collection.modelName === InvoiceModel.modelName
          ? { $nor: [{ mode: 'live', receivedAmount: { $gt: 0 } }] }
          : {};
      await collection.deleteMany({ businessId, ...except });
    }
  }
  await withTransaction(async (session) => {
    const gone = await BusinessModel.deleteOne({ _id: businessId }, { session });
    if (gone.deletedCount === 0) return;
    await recordPlatformAudit(session, null, 'business.deleted', { _id: businessId, name });
  });
}

/** Removes what is due: planned deletions, old messages, and accounts that nobody confirmed. */
export async function sweepPrivacy(ctx: AppContext, now = Date.now()): Promise<void> {
  // A suspended business is kept, because its data may be needed to clear up what happened.
  const due = await BusinessModel.find(
    { deletionAt: { $lte: new Date(now) }, suspendedAt: null },
    'name',
  ).lean();
  for (const { _id, name } of due) {
    // It may have been cancelled since the list was read.
    const claimed = await BusinessModel.exists({ _id, deletionAt: { $lte: new Date(now) } });
    if (claimed) await erase(ctx, _id, name);
  }

  const limited = await BusinessModel.find(
    { messageMonths: { $ne: null } },
    'messageMonths',
  ).lean();
  for (const { _id: businessId, messageMonths } of limited) {
    const before = new Date(now);
    before.setUTCMonth(before.getUTCMonth() - (messageMonths ?? 0));
    // All kinds are named because the index starts with them.
    await MessageModel.deleteMany({
      businessId,
      kind: { $in: ['inbound', 'outbound', 'note', 'event'] },
      createdAt: { $lt: before },
    });
    await ConversationModel.updateMany(
      { businessId, lastMessageAt: { $lt: before }, lastMessageText: { $ne: '' } },
      { lastMessageText: '' },
    );
  }

  await UserModel.deleteMany({
    emailVerifiedAt: null,
    createdAt: { $lt: new Date(now - UNCONFIRMED_DAYS * DAY) },
  });
}

/**
 * Deletes a person's account at once. Their name stays in the history of the businesses they
 * worked for, because it is a record of those businesses.
 */
export async function deleteAccount(ctx: AppContext, user: UserDocument) {
  if (user.platformRole) {
    throw forbidden('Your access to the administration has to be taken away on the server first');
  }
  const userId = user._id;
  await withTransaction(async (session) => {
    await leaveAllBusinesses(user, session);
    // crossTenant: everything here is restricted to this person.
    const all = { session, crossTenant: true };
    await TaskModel.updateMany({ assigneeId: userId }, { assigneeId: null }, all);
    await NotificationModel.deleteMany({ userId }, all);
    await InvitationModel.deleteMany({ email: user.email }, all);
    await UserTokenModel.deleteMany({ userId }, { session });
    await SessionModel.deleteMany({ userId }, { session });
    await AccountEventModel.deleteMany({ userId }, { session });
    await UserModel.deleteOne({ _id: userId }, { session });
  });
  ctx.background.run('account deleted email', () =>
    ctx.mailer.send(accountDeletedEmail(ctx.env.WEB_ORIGIN, user.email, user.name)),
  );
}
