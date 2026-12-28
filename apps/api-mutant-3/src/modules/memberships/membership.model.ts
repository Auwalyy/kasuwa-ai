import { BUSINESS_ROLES } from '@kasuwa/shared-types';
import { Schema, model } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const membershipSchema = new Schema(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true, immutable: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    role: { type: String, enum: BUSINESS_ROLES, required: true },
  },
  { timestamps: true },
);
membershipSchema.plugin(tenantScoped);
membershipSchema.index({ businessId: 1, userId: 1 }, { unique: true });
membershipSchema.index({ userId: 1 });

export const MembershipModel = model('Membership', membershipSchema);
