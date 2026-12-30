import type { PlatformRole } from './platform.js';
import type { BusinessRole, Permission } from './permissions.js';

export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'INVALID_JSON',
  'PAYLOAD_TOO_LARGE',
  'UNAUTHENTICATED',
  'INVALID_CREDENTIALS',
  'EMAIL_NOT_VERIFIED',
  'ACCOUNT_DISABLED',
  'TWO_FACTOR_REQUIRED',
  'INVALID_TOKEN',
  'CSRF_FAILED',
  'ORIGIN_NOT_ALLOWED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'LAST_OWNER',
  'LIMIT_REACHED',
  'OUT_OF_STOCK',
  'DUPLICATE_REFERENCE',
  'INVALID_STATE',
  'IDEMPOTENCY_CONFLICT',
  'CHANNEL_UNAVAILABLE',
  'AI_UNAVAILABLE',
  'RATE_LIMITED',
  'SERVICE_UNAVAILABLE',
  'INTERNAL_ERROR',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ErrorDetail {
  path: string;
  message: string;
}

export interface ApiSuccess<T> {
  success: true;
  message: string;
  data: T;
}

export interface ApiFailure {
  success: false;
  message: string;
  error: { code: ErrorCode; details: ErrorDetail[]; requestId?: string };
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export interface UserDto {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  /** Set for people who work for KASUWA AI. */
  platformRole: PlatformRole | null;
  twoFactor: boolean;
  createdAt: string;
}

export interface BusinessDto {
  id: string;
  name: string;
  industry: string;
  country: string;
  city: string | null;
  phone: string | null;
  website: string | null;
  description: string | null;
  currency: string;
  timezone: string;
  onboardingCompletedAt: string | null;
  /** Until then, the support of KASUWA AI may see technical details. */
  supportAccessUntil: string | null;
  /** When everything will be deleted, if an owner asked for it. */
  deletionAt: string | null;
  /** Messages are deleted after this many months. Null keeps them. */
  messageMonths: number | null;
  createdAt: string;
}

export interface BusinessMembershipDto {
  business: BusinessDto;
  role: BusinessRole;
  permissions: readonly Permission[];
}

export interface SessionStateDto {
  user: UserDto;
  csrfToken: string;
  businesses: BusinessMembershipDto[];
  /** Names of businesses that the platform has suspended. */
  suspended: string[];
}

export interface SessionDto {
  id: string;
  current: boolean;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  lastSeenAt: string;
}

export interface MemberDto {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: BusinessRole;
  joinedAt: string;
}

export interface InvitationDto {
  id: string;
  email: string;
  role: BusinessRole;
  expired: boolean;
  expiresAt: string;
  createdAt: string;
}

export interface InvitationPreviewDto {
  businessName: string;
  email: string;
  role: BusinessRole;
}

export interface AuditLogDto {
  id: string;
  action: string;
  actorName: string | null;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
