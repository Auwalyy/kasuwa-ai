import type { BusinessRole } from '@kasuwa/shared-types';
import type { Types } from 'mongoose';
import type { UserDocument } from '../modules/users/user.model.js';

export interface AuthContext {
  user: UserDocument;
  sessionId: Types.ObjectId;
  sessionToken: string;
}

/** Built only from a verified membership, never from client input. */
export interface TenantContext {
  businessId: Types.ObjectId;
  membershipId: Types.ObjectId;
  role: BusinessRole;
}
