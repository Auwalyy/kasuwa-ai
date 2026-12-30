import { ACCOUNT_EVENTS } from '@kasuwa/shared-types';
import { Schema, model } from 'mongoose';

const KEEP_SECONDS = 180 * 86_400;

/** What happened to the sign-in of a person. Only that person can see it. */
const accountEventSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  action: { type: String, enum: ACCOUNT_EVENTS, required: true, immutable: true },
  ip: { type: String, default: null },
  userAgent: { type: String, default: null, maxlength: 300 },
  createdAt: { type: Date, default: Date.now, immutable: true, expires: KEEP_SECONDS },
});
accountEventSchema.index({ userId: 1, _id: -1 });

export const AccountEventModel = model('AccountEvent', accountEventSchema);
