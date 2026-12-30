import { PLATFORM_ROLES } from '@kasuwa/shared-types';
import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // Excluded from queries by default so that it cannot be serialised by accident.
    passwordHash: { type: String, required: true, select: false },
    emailVerifiedAt: { type: Date, default: null },
    disabledAt: { type: Date, default: null },
    /** Since when a code is needed to sign in. Until then, the secret only waits for its first code. */
    twoFactorAt: { type: Date, default: null },
    /** Encrypted, see `SecretBox`. */
    twoFactorSecret: { type: String, default: null, select: false },
    /** Time step of the latest accepted code, so that none works twice. */
    twoFactorStep: { type: Number, default: 0 },
    recoveryHashes: { type: [String], default: [], select: false },
    /** Works for KASUWA AI. Only `scripts/platform-access.ts` on the server can set this. */
    platformRole: { type: String, enum: [...PLATFORM_ROLES, null], default: null },
  },
  { timestamps: true },
);

export type User = InferSchemaType<typeof userSchema>;
export type UserDocument = HydratedDocument<User>;
export const UserModel = model('User', userSchema);
