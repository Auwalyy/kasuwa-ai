import type { ClientSession } from 'mongoose';
import { Schema, model } from 'mongoose';
import type { UserDocument } from '../users/user.model.js';

/** What the staff of KASUWA AI did. Nobody can change it, not even an administrator. */
const platformAuditSchema = new Schema(
  {
    action: { type: String, required: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    actorName: { type: String, required: true },
    /** In words, so that the trail stays readable. */
    target: { type: String, required: true },
    targetId: { type: Schema.Types.ObjectId, default: null },
    reason: { type: String, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false },
);
platformAuditSchema.pre(
  [
    'updateOne',
    'updateMany',
    'findOneAndUpdate',
    'findOneAndReplace',
    'replaceOne',
    'deleteOne',
    'findOneAndDelete',
  ],
  { query: true, document: false },
  () => {
    throw new Error('Audit logs are append-only');
  },
);
export const PlatformAuditModel = model('PlatformAudit', platformAuditSchema);

export type PlatformAction =
  | 'staff.changed'
  | 'business.suspended'
  | 'business.reactivated'
  | 'business.deleted'
  | 'business.diagnostics_viewed'
  | 'billing.time_granted'
  | 'billing.trial_extended'
  | 'invoice.accepted'
  | 'invoice.returned'
  | 'user.two_factor_reset'
  | 'user.disabled'
  | 'user.enabled'
  | 'plan.created'
  | 'plan.updated'
  | 'settings.updated';

/** `staff` is null for the script on the server. */
export async function recordPlatformAudit(
  session: ClientSession | null,
  staff: Pick<UserDocument, '_id' | 'name'> | null,
  action: PlatformAction,
  target: { _id: UserDocument['_id'] | null; name: string },
  details: { reason?: string; metadata?: Record<string, unknown> } = {},
): Promise<void> {
  await PlatformAuditModel.create(
    [
      {
        ...details,
        action,
        actorId: staff?._id ?? null,
        actorName: staff?.name ?? 'Server',
        target: target.name,
        targetId: target._id,
      },
    ],
    { session },
  );
}
