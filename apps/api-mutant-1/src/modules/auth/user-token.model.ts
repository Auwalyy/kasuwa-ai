import { Schema, model } from 'mongoose';

export const USER_TOKEN_PURPOSES = ['verify_email', 'reset_password'] as const;
export type UserTokenPurpose = (typeof USER_TOKEN_PURPOSES)[number];

/** Single-use emailed tokens. They are deleted when consumed. */
const userTokenSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    purpose: { type: String, enum: USER_TOKEN_PURPOSES, required: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
userTokenSchema.index({ userId: 1, purpose: 1 });
userTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const UserTokenModel = model('UserToken', userTokenSchema);
