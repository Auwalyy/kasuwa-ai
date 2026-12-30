import type { UserDto } from '@kasuwa/shared-types';
import type { UserDocument } from './user.model.js';

export const toUserDto = (user: UserDocument): UserDto => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  emailVerified: user.emailVerifiedAt != null,
  platformRole: user.platformRole ?? null,
  twoFactor: user.twoFactorAt != null,
  createdAt: user.createdAt.toISOString(),
});
