import { BUSINESS_ROLES } from '@kasuwa/shared-types';
import { Schema, model } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const invitationSchema = new Schema(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true, immutable: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    role: { type: String, enum: BUSINESS_ROLES, required: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    tokenHash: { type: String, required: true, unique: true },
    status: { type: String, enum: ['pending', 'accepted', 'revoked'], default: 'pending' },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);
invitationSchema.plugin(tenantScoped);
invitationSchema.index(
  { businessId: 1, email: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
);
invitationSchema.index({ businessId: 1, status: 1, createdAt: -1 });

export const InvitationModel = model('Invitation', invitationSchema);
