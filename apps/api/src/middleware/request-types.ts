import type { BusinessRole } from '@kasuwa/shared-types';
import type { CountryCode } from '@kasuwa/validators';
import type { Types } from 'mongoose';
import type { UserDocument } from '../modules/users/user.model.js';

export interface AuthContext {
  user: UserDocument;
  sessionId: Types.ObjectId;
  sessionToken: string;
  signedInAt: Date;
}

/** What services need to know about the business they work for. */
export interface BusinessContext {
  businessId: Types.ObjectId;
  country: CountryCode;
  currency: string;
}

/** Built only from a verified membership, never from client input. */
export interface TenantContext extends BusinessContext {
  membershipId: Types.ObjectId;
  role: BusinessRole;
}

/**
 * Whoever makes a change that does not need an audit entry: a team member or an AI agent. Audited
 * changes, such as payments and refunds, require a `UserDocument`, so an agent cannot make them.
 */
export interface Actor {
  name: string;
}
