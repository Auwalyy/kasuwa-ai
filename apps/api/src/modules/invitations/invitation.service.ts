import { canGrantRole, type InvitationDto, type InvitationPreviewDto } from '@kasuwa/shared-types';
import type { CreateInvitationInput } from '@kasuwa/validators';
import type { Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import { isDuplicateKeyError, withTransaction } from '../../database/connection.js';
import type { TenantContext } from '../../middleware/request-types.js';
import { invitationEmail } from '../../services/email-templates.js';
import { generateToken, hashToken } from '../../utils/crypto.js';
import { AppError, conflict, forbidden, invalidToken, notFound } from '../../utils/errors.js';
import { recordAudit } from '../audit/audit.service.js';
import { limitProblem, requireRoom } from '../billing/access.js';
import { BusinessModel } from '../businesses/business.model.js';
import { MembershipModel } from '../memberships/membership.model.js';
import { UserModel, type UserDocument } from '../users/user.model.js';
import { InvitationModel } from './invitation.model.js';

const LIFETIME = 7 * 86_400_000;
const MAX_PENDING = 50;

type InvitationFields = Pick<InvitationDto, 'email' | 'role'> & {
  _id: Types.ObjectId;
  expiresAt: Date;
  createdAt: Date;
};

const toDto = (i: InvitationFields): InvitationDto => ({
  id: i._id.toString(),
  email: i.email,
  role: i.role,
  expired: i.expiresAt.getTime() <= Date.now(),
  expiresAt: i.expiresAt.toISOString(),
  createdAt: i.createdAt.toISOString(),
});

export async function listInvitations(businessId: Types.ObjectId): Promise<InvitationDto[]> {
  const rows = await InvitationModel.find({ businessId, status: 'pending' })
    .sort({ createdAt: -1 })
    .lean();
  return rows.map(toDto);
}

/** Inviting the same address again replaces the earlier invitation and its link. */
export async function createInvitation(
  { env, mailer, background }: AppContext,
  { businessId, role: actorRole }: TenantContext,
  actor: UserDocument,
  { email, role }: CreateInvitationInput,
): Promise<InvitationDto> {
  if (!canGrantRole(actorRole, role)) throw forbidden('You cannot invite someone to this role');

  const existingUser = await UserModel.findOne({ email }).lean();
  if (existingUser && (await MembershipModel.exists({ businessId, userId: existingUser._id }))) {
    throw conflict('This person is already a member');
  }
  const pending = await InvitationModel.countDocuments({
    businessId,
    status: 'pending',
    email: { $ne: email },
  });
  if (pending >= MAX_PENDING) {
    throw new AppError(409, 'LIMIT_REACHED', 'Revoke some pending invitations first');
  }
  await requireRoom(businessId, 'members', { extra: pending });
  const business = await BusinessModel.findById(businessId).lean().orFail();

  const token = generateToken();
  const invitation = await withTransaction(async (session) => {
    await InvitationModel.updateMany(
      { businessId, email, status: 'pending' },
      { status: 'revoked' },
      { session },
    );
    const [created] = await InvitationModel.create(
      [
        {
          businessId,
          email,
          role,
          invitedBy: actor._id,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + LIFETIME),
        },
      ],
      { session },
    );
    if (!created) throw new Error('Invitation was not created');
    await recordAudit(session, {
      businessId,
      actor,
      action: 'invitation.created',
      targetType: 'invitation',
      targetId: created._id,
      metadata: { email, role },
    });
    return created;
  });

  background.run('invitation email', () =>
    mailer.send(invitationEmail(env.WEB_ORIGIN, email, actor.name, business.name, role, token)),
  );
  return toDto(invitation);
}

export async function revokeInvitation(
  { businessId, role }: TenantContext,
  actor: UserDocument,
  invitationId: string,
): Promise<void> {
  await withTransaction(async (session) => {
    const invitation = await InvitationModel.findOne(
      { businessId, _id: invitationId, status: 'pending' },
      null,
      { session },
    );
    if (!invitation) throw notFound('Invitation');
    if (!canGrantRole(role, invitation.role)) throw forbidden();
    await InvitationModel.updateOne(
      { businessId, _id: invitation._id },
      { status: 'revoked' },
      { session },
    );
    await recordAudit(session, {
      businessId,
      actor,
      action: 'invitation.revoked',
      targetType: 'invitation',
      targetId: invitation._id,
      metadata: { email: invitation.email },
    });
  });
}

const usable = (token: string) => ({
  tokenHash: hashToken(token),
  status: 'pending' as const,
  expiresAt: { $gt: new Date() },
});

/** crossTenant (here and in accept): the secret token itself identifies the one invitation. */
export async function previewInvitation(token: string): Promise<InvitationPreviewDto> {
  const invitation = await InvitationModel.findOne(usable(token), null, {
    crossTenant: true,
  }).lean();
  if (!invitation) throw invalidToken();
  const business = await BusinessModel.findOne({
    _id: invitation.businessId,
    suspendedAt: null,
  }).lean();
  if (!business) throw invalidToken();
  return { businessName: business.name, email: invitation.email, role: invitation.role };
}

export async function acceptInvitation(
  user: UserDocument,
  token: string,
): Promise<{ businessId: string }> {
  try {
    return await withTransaction(async (session) => {
      const invitation = await InvitationModel.findOne(usable(token), null, {
        crossTenant: true,
        session,
      });
      if (!invitation) throw invalidToken();
      // A forwarded link must not grant access to a different person.
      if (invitation.email !== user.email) {
        throw forbidden(
          `This invitation was sent to ${invitation.email}. Sign in with that address.`,
        );
      }
      const { businessId, role } = invitation;
      // The change makes two people who join at the same time wait for each other.
      const business = await BusinessModel.updateOne(
        { _id: businessId, suspendedAt: null },
        { $inc: { membershipVersion: 1 } },
        { session },
      );
      if (business.modifiedCount !== 1) throw invalidToken();
      const isMember = await MembershipModel.exists({ businessId, userId: user._id }).session(
        session,
      );
      if (!isMember && (await limitProblem(businessId, 'members', { session }))) {
        throw new AppError(
          409,
          'LIMIT_REACHED',
          'The plan of this business has no room for another member. Ask the person who invited you.',
        );
      }
      const accepted = await InvitationModel.updateOne(
        { businessId, _id: invitation._id, status: 'pending' },
        { status: 'accepted' },
        { session },
      );
      if (accepted.modifiedCount !== 1) throw invalidToken();
      await MembershipModel.create([{ businessId, userId: user._id, role }], { session });
      await recordAudit(session, {
        businessId,
        actor: user,
        action: 'invitation.accepted',
        targetType: 'invitation',
        targetId: invitation._id,
        metadata: { role },
      });
      return { businessId: businessId.toString() };
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) throw conflict('You are already a member of this business');
    throw err;
  }
}
