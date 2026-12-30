import type { UserDto } from './api.js';
import type { BusinessRole } from './permissions.js';

export const ACCOUNT_EVENTS = [
  'signed_in',
  'sign_in_failed',
  'password_changed',
  'password_reset',
  'two_factor_enabled',
  'two_factor_disabled',
  'recovery_code_used',
] as const;
export type AccountEvent = (typeof ACCOUNT_EVENTS)[number];

export interface AccountEventDto {
  id: string;
  action: AccountEvent;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface TwoFactorDto {
  /** False if the server cannot store secrets. */
  available: boolean;
  enabledAt: string | null;
  recoveryCodesLeft: number;
}

export interface TwoFactorSetupDto {
  /** For typing it into the app by hand. */
  secret: string;
  /** For the picture that the app scans. */
  uri: string;
}

/** What a person can take along about themselves. */
export interface AccountExportDto {
  exportedAt: string;
  profile: UserDto;
  /** The role is null while the business is suspended. */
  businesses: { name: string; role: BusinessRole | null }[];
  activity: AccountEventDto[];
}
