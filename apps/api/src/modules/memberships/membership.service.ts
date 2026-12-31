import {
  canGrantRole,
  canManageMember,
  roleHasPermission,
  type BusinessRole,
  type MemberDto,
} from '@kasuwa/shared-types';
import type { ClientSession, Types } from 'mongoose';
import { withTransaction } from '../../database/connection.js';
import type { TenantContext } from '../../middleware/request-types.js';
import { AppError, forbidden, notFound } from '../../utils/errors.js';
import { recordAudit } from '../audit/audit.service.js';
import { BusinessModel } from '../businesses/business.model.js';
import { ConversationModel } from '../conversations/conversation.model.js';
import { UserModel, type UserDocument } from '../users/user.model.js';
import { MembershipModel } from './membership.model.js';

export async function listMembers(businessId: Types.ObjectId): Promise<MemberDto[]> {
  const memberships = await MembershipModel.find({ businessId }).sort({ _id: 1 }).lean();
  const users = await UserModel.find({ _id: { $in: memberships.map((m) => m.userId) } }).lean();
  const byId = new Map(users.map((u) => [u._id.toString(), u]));
  return memberships.map((m) => {
    const user = byId.get(m.userId.toString());
    return {
      id: m._id.toString(),
      userId: m.userId.toString(),
      name: user?.name ?? 'Deleted user',
      email: user?.email ?? '',
      role: m.role,
      joinedAt: m.createdAt.toISOString(),
    };
  });
}

/**
 * Makes concurrent membership changes in one business conflict on the same document. Without it,
 * two owners could demote each other at the same moment and leave the business without an owner.
 */
async function lockMemberships(businessId: Types.ObjectId, session: ClientSession) {
  await BusinessModel.updateOne(
    { _id: businessId },
    { $inc: { membershipVersion: 1 } },
    { session },
  );
}

/** Conversations must not stay assigned to someone who can no longer answer them. */
const unassignConversations = (
  businessId: Types.ObjectId,
  assigneeId: Types.ObjectId,
  session: ClientSession,
) => ConversationModel.updateMany({ businessId, assigneeId }, { assigneeId: null }, { session });

async function assertNotLastOwner(businessId: Types.ObjectId, session: ClientSession) {
  const owners = await MembershipModel.countDocuments({ businessId, role: 'owner' }, { session });
  if (owners <= 1) {
    throw new AppError(409, 'LAST_OWNER', 'Make someone else an owner first');
  }
}

/** Re-reads the actor's role inside the transaction, as it may have changed since the request. */
async function loadForChange(tenant: TenantContext, memberId: string, session: ClientSession) {
  const { businessId } = tenant;
  await lockMemberships(businessId, session);
  const actor = await MembershipModel.findOne({ businessId, _id: tenant.membershipId }, null, {
    session,
  });
  if (!actor) throw forbidden();
  const member = await MembershipModel.findOne({ businessId, _id: memberId }, null, { session });
  if (!member) throw notFound('Member');
  return { actorRole: actor.role, member };
}

export async function changeMemberRole(
  tenant: TenantContext,
  actor: UserDocument,
  memberId: string,
  role: BusinessRole,
): Promise<void> {
  const { businessId } = tenant;
  await withTransaction(async (session) => {
    const { actorRole, member } = await loadForChange(tenant, memberId, session);
    if (!canManageMember(actorRole, member.role) || !canGrantRole(actorRole, role)) {
      throw forbidden();
    }
    if (member.role === role) return;
    if (member.role === 'owner') await assertNotLastOwner(businessId, session);
    const previousRole = member.role;
    await MembershipModel.updateOne({ businessId, _id: member._id }, { role }, { session });
    if (!roleHasPermission(role, 'conversations:write')) {
      await unassignConversations(businessId, member.userId, session);
    }
    await recordAudit(session, {
      businessId,
      actor,
      action: 'member.role_changed',
      targetType: 'membership',
      targetId: member._id,
      metadata: { userId: member.userId.toString(), from: previousRole, to: role },
    });
  });
}

/** For someone who deletes their account. No business may be left without an owner. */
export async function leaveAllBusinesses(user: UserDocument, session: ClientSession) {
  // crossTenant: only the memberships of this person.
  const memberships = await MembershipModel.find({ userId: user._id }, null, {
    session,
    crossTenant: true,
  }).lean();
  for (const { _id, businessId, role } of memberships) {
    await lockMemberships(businessId, session);
    if (role === 'owner') {
      const owners = await MembershipModel.countDocuments({ businessId, role }, { session });
      if (owners <= 1) {
        const business = await BusinessModel.findById(businessId, 'name', { session }).lean();
        throw new AppError(
          409,
          'LAST_OWNER',
          `You are the only owner of ${business?.name ?? 'a business'}. Make someone else an owner, or delete the business and wait until it is gone.`,
        );
      }
    }
    await MembershipModel.deleteOne({ businessId, _id }, { session });
    await unassignConversations(businessId, user._id, session);
    await recordAudit(session, {
      businessId,
      actor: user,
      action: 'member.left',
      targetType: 'membership',
      targetId: _id,
      metadata: { userId: user._id.toString(), role },
    });
  }
}

/** Members may always remove themselves, except the last owner. */
export async function removeMember(
  tenant: TenantContext,
  actor: UserDocument,
  memberId: string,
): Promise<void> {
  const { businessId } = tenant;
  await withTransaction(async (session) => {
    const { actorRole, member } = await loadForChange(tenant, memberId, session);
    const leaving = member.userId.equals(actor._id);
    if (!leaving && !canManageMember(actorRole, member.role)) throw forbidden();
    if (member.role === 'owner') await assertNotLastOwner(businessId, session);
    await MembershipModel.deleteOne({ businessId, _id: member._id }, { session });
    await unassignConversations(businessId, member.userId, session);
    await recordAudit(session, {
      businessId,
      actor,
      action: leaving ? 'member.left' : 'member.removed',
      targetType: 'membership',
      targetId: member._id,
      metadata: { userId: member.userId.toString(), role: member.role },
    });
  });
}
