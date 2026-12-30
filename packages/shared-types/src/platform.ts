import type { AiProviderName } from './agents.js';
import type { BillingState, BillingUsageDto, InvoiceDto, PlanDto, PlanLimits } from './billing.js';

/** People who work for KASUWA AI. `support` may look, `admin` may also change things. */
export const PLATFORM_ROLES = ['support', 'admin'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export interface PlatformPlanDto extends PlanDto {
  key: string;
  /** Hidden plans keep working for those who have them. */
  visible: boolean;
  position: number;
  /** Highest AI cost per month in US dollars. `null` uses the default of the server. */
  aiBudgetUsd: number | null;
}

export interface PlatformSettingsDto {
  charging: boolean;
  trialDays: number;
  graceDays: number;
  trialPlanId: string | null;
  registrationOpen: boolean;
  /** Stops all AI agents of all businesses. */
  aiPaused: boolean;
  disabledModels: string[];
  contactEmail: string | null;
}

export interface PlatformOverviewDto {
  businesses: number;
  newBusinesses: number;
  /** With an order or a customer message in the last 30 days. */
  activeBusinesses: number;
  suspendedBusinesses: number;
  users: number;
  states: Record<BillingState, number>;
  /** Paid invoices of this calendar month (UTC), without test mode. */
  income: number;
  currency: string;
  aiCostMicros: number;
  invoicesToReview: number;
}

/** Counts and settings only. Nothing that customers wrote. */
export interface PlatformBusinessDto {
  id: string;
  name: string;
  industry: string;
  country: string;
  createdAt: string;
  suspendedAt: string | null;
  owners: { name: string; email: string }[];
}
export interface PlatformBusinessDetailDto extends PlatformBusinessDto {
  suspendedReason: string | null;
  supportAccessUntil: string | null;
  billing: {
    state: BillingState;
    planName: string | null;
    until: string | null;
    limits: PlanLimits | null;
    usage: BillingUsageDto;
    invoices: InvoiceDto[];
  };
  aiCostMicros: number;
  counts: { customers: number; products: number; orders: number; conversations: number };
  integrations: { name: string; status: string; ok: boolean }[];
}

/** Technical details without anything that customers wrote or who they are. */
export interface PlatformDiagnosticsDto {
  failures: { area: string; at: string; detail: string }[];
  changes: { at: string; actorName: string; action: string }[];
}

export interface PlatformUserDto {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  disabledAt: string | null;
  platformRole: PlatformRole | null;
  businesses: { id: string; name: string; role: string }[];
  createdAt: string;
}

export interface PlatformInvoiceDto extends InvoiceDto {
  businessId: string;
  businessName: string;
  reference: string;
  receivedAmount: number | null;
}

export interface PlatformHealthDto {
  startedAt: string;
  environment: string;
  services: { name: string; status: string; ok: boolean }[];
  models: {
    id: string;
    label: string;
    provider: AiProviderName;
    hasKey: boolean;
    enabled: boolean;
  }[];
  /** Work that should have been done by now. */
  backlog: { name: string; waiting: number }[];
  /** In the last 24 hours. */
  failures: { name: string; count: number }[];
}

export interface PlatformAuditDto {
  id: string;
  action: string;
  actorName: string;
  target: string;
  reason: string | null;
  createdAt: string;
}
