import {
  BUSINESS_ROLES,
  roleHasPermission,
  type NotificationsDto,
  type Permission,
} from '@kasuwa/shared-types';
import type { ClientSession, Types } from 'mongoose';
import type { TenantContext } from '../../middleware/request-types.js';
import { MembershipModel } from '../memberships/membership.model.js';
import type { UserDocument } from '../users/user.model.js';
import { NotificationModel, type Notification } from './notification.model.js';

const SHOWN = 30;

type Content = Pick<Notification, 'businessId' | 'text' | 'source'> &
  Partial<
    Record<
      'customerId' | 'conversationId' | 'orderId' | 'productId' | 'automationId',
      Types.ObjectId | null | undefined
    >
  >;

/** The members whose role has a permission. */
export async function membersWith(
  session: ClientSession | null,
  businessId: Types.ObjectId,
  permission: Permission,
): Promise<Types.ObjectId[]> {
  const role = { $in: BUSINESS_ROLES.filter((r) => roleHasPermission(r, permission)) };
  const members = await MembershipModel.find({ businessId, role }).session(session).lean();
  return members.map((m) => m.userId);
}

export const notify = (session: ClientSession, userIds: Types.ObjectId[], content: Content) =>
  NotificationModel.create(
    userIds.map((userId) => ({ ...content, userId })),
    { session, ordered: true },
  );

export async function listNotifications(
  { businessId }: TenantContext,
  user: UserDocument,
): Promise<NotificationsDto> {
  const filter = { businessId, userId: user._id };
  const [unread, rows] = await Promise.all([
    NotificationModel.countDocuments({ ...filter, readAt: null }),
    NotificationModel.find(filter).sort({ _id: -1 }).limit(SHOWN).lean(),
  ]);
  return {
    unread,
    items: rows.map((n) => ({
      id: n._id.toString(),
      text: n.text,
      source: n.source,
      read: n.readAt !== null,
      customerId: n.customerId?.toString() ?? null,
      conversationId: n.conversationId?.toString() ?? null,
      orderId: n.orderId?.toString() ?? null,
      productId: n.productId?.toString() ?? null,
      automationId: n.automationId?.toString() ?? null,
      createdAt: n.createdAt.toISOString(),
    })),
  };
}

export async function markAllRead({ businessId }: TenantContext, user: UserDocument) {
  await NotificationModel.updateMany(
    { businessId, userId: user._id, readAt: null },
    { readAt: new Date() },
  );
}
