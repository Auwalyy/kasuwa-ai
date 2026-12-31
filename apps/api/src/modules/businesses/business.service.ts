import {
  permissionsForRole,
  type BusinessDto,
  type BusinessMembershipDto,
} from '@kasuwa/shared-types';
import { COUNTRIES, type CreateBusinessInput, type UpdateBusinessInput } from '@kasuwa/validators';
import type { Types } from 'mongoose';
import { withTransaction } from '../../database/connection.js';
import { AppError, conflict, notFound } from '../../utils/errors.js';
import { recordAudit } from '../audit/audit.service.js';
import { MembershipModel } from '../memberships/membership.model.js';
import { ProductModel } from '../products/product.model.js';
import type { UserDocument } from '../users/user.model.js';
import { BusinessModel, type Business } from './business.model.js';

const MAX_OWNED_BUSINESSES = 10;

export const toBusinessDto = (b: Business & { _id: Types.ObjectId }): BusinessDto => ({
  id: b._id.toString(),
  name: b.name,
  industry: b.industry,
  country: b.country,
  city: b.city ?? null,
  phone: b.phone ?? null,
  website: b.website ?? null,
  description: b.description ?? null,
  currency: b.currency,
  timezone: b.timezone,
  onboardingCompletedAt: b.onboardingCompletedAt?.toISOString() ?? null,
  supportAccessUntil: b.supportAccessUntil?.toISOString() ?? null,
  deletionAt: b.deletionAt?.toISOString() ?? null,
  messageMonths: b.messageMonths ?? null,
  createdAt: b.createdAt.toISOString(),
});

const localeFor = (country: keyof typeof COUNTRIES) => {
  const { currency, timezone } = COUNTRIES[country];
  return { currency, timezone };
};

export async function listBusinessesForUser(
  userId: Types.ObjectId,
): Promise<{ businesses: BusinessMembershipDto[]; suspended: string[] }> {
  // crossTenant: lists the user's own memberships, restricted by userId.
  const memberships = await MembershipModel.find({ userId }, null, { crossTenant: true })
    .sort({ _id: 1 })
    .lean();
  const found = await BusinessModel.find({
    _id: { $in: memberships.map((m) => m.businessId) },
  }).lean();
  const businesses = found.filter((b) => !b.suspendedAt);
  const byId = new Map(businesses.map((b) => [b._id.toString(), b]));
  return {
    businesses: memberships.flatMap(({ businessId, role }) => {
      const business = byId.get(businessId.toString());
      return business
        ? [{ business: toBusinessDto(business), role, permissions: permissionsForRole(role) }]
        : [];
    }),
    suspended: found.filter((b) => b.suspendedAt).map((b) => b.name),
  };
}

export async function createBusiness(
  user: UserDocument,
  input: CreateBusinessInput,
): Promise<BusinessMembershipDto> {
  // crossTenant: counts the user's own memberships, restricted by userId.
  const owned = await MembershipModel.countDocuments(
    { userId: user._id, role: 'owner' },
    { crossTenant: true },
  );
  if (owned >= MAX_OWNED_BUSINESSES) {
    throw new AppError(
      409,
      'LIMIT_REACHED',
      `You can own up to ${MAX_OWNED_BUSINESSES} businesses`,
    );
  }
  const business = await withTransaction(async (session) => {
    const [created] = await BusinessModel.create([{ ...input, ...localeFor(input.country) }], {
      session,
    });
    if (!created) throw new Error('Business was not created');
    const businessId = created._id;
    await MembershipModel.create([{ businessId, userId: user._id, role: 'owner' }], { session });
    await recordAudit(session, {
      businessId,
      actor: user,
      action: 'business.created',
      targetType: 'business',
      targetId: businessId,
    });
    return created;
  });
  return {
    business: toBusinessDto(business),
    role: 'owner',
    permissions: permissionsForRole('owner'),
  };
}

export async function getBusiness(businessId: Types.ObjectId): Promise<BusinessDto> {
  const business = await BusinessModel.findById(businessId).lean();
  if (!business) throw notFound('Business');
  return toBusinessDto(business);
}

export async function updateBusiness(
  businessId: Types.ObjectId,
  actor: UserDocument,
  input: UpdateBusinessInput,
): Promise<BusinessDto> {
  return withTransaction(async (session) => {
    if (input.country) {
      const { currency } = COUNTRIES[input.country];
      const current = await BusinessModel.findById(businessId, null, { session }).lean();
      // Prices are plain numbers, so a new currency would silently change what they are worth.
      if (
        current?.currency !== currency &&
        (await ProductModel.exists({ businessId }).session(session))
      ) {
        throw conflict('The country cannot change to another currency once you have products');
      }
    }
    const business = await BusinessModel.findByIdAndUpdate(
      businessId,
      { ...input, ...(input.country && localeFor(input.country)) },
      { session, returnDocument: 'after', runValidators: true },
    ).lean();
    if (!business) throw notFound('Business');
    await recordAudit(session, {
      businessId,
      actor,
      action: 'business.updated',
      targetType: 'business',
      targetId: businessId,
      metadata: { fields: Object.keys(input) },
    });
    return toBusinessDto(business);
  });
}

/** Idempotent: completing twice keeps the first completion time. */
export async function completeOnboarding(
  businessId: Types.ObjectId,
  actor: UserDocument,
): Promise<BusinessDto> {
  await withTransaction(async (session) => {
    const updated = await BusinessModel.updateOne(
      { _id: businessId, onboardingCompletedAt: null },
      { onboardingCompletedAt: new Date() },
      { session },
    );
    if (updated.modifiedCount === 0) return;
    await recordAudit(session, {
      businessId,
      actor,
      action: 'business.onboarding_completed',
      targetType: 'business',
      targetId: businessId,
    });
  });
  return getBusiness(businessId);
}

/** The business decides itself whether, and for how long, our support may look at details. */
export const setSupportAccess = (
  businessId: Types.ObjectId,
  actor: UserDocument,
  hours: number,
): Promise<BusinessDto> =>
  withTransaction(async (session) => {
    const business = await BusinessModel.findByIdAndUpdate(
      businessId,
      { supportAccessUntil: hours > 0 ? new Date(Date.now() + hours * 3_600_000) : null },
      { session, returnDocument: 'after' },
    )
      .orFail()
      .lean();
    await recordAudit(session, {
      businessId,
      actor,
      action: hours > 0 ? 'support.access_granted' : 'support.access_ended',
      targetType: 'business',
      targetId: businessId,
      metadata: { hours },
    });
    return toBusinessDto(business);
  });
