export const PLAN_LIMITS = ['aiAnswers', 'automationRuns', 'members', 'documents'] as const;
export type PlanLimit = (typeof PLAN_LIMITS)[number];
/** `null` means without a limit. The first two count per calendar month (UTC). */
export type PlanLimits = Record<PlanLimit, number | null>;

export interface PlanDto {
  id: string;
  name: string;
  description: string;
  /** Per month in kobo. `null` means on request, so it cannot be bought online. */
  price: number | null;
  currency: string;
  limits: PlanLimits;
}

/**
 * `free`: the platform does not charge yet. `grace`: the time that was paid for is over, and
 * everything still works for some days. `restricted`: agents and automations stop. The team can
 * always keep working by hand and see all its data.
 */
export const BILLING_STATES = ['free', 'trial', 'active', 'grace', 'restricted'] as const;
export type BillingState = (typeof BILLING_STATES)[number];

export const BILLING_MONTHS = [1, 3, 12] as const;

export type BillingUsageDto = Record<PlanLimit, number> & {
  /** Conversations in which customers wrote this month. For information only. */
  conversations: number;
};

/**
 * `review`: money arrived but does not fit, so a person at KASUWA AI has to look. `returned`: the
 * money went back, so it bought nothing.
 */
export const INVOICE_STATUSES = ['open', 'failed', 'paid', 'review', 'returned'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export interface InvoiceDto {
  id: string;
  /** Given when it is paid, without gaps. */
  number: number | null;
  planName: string;
  months: number;
  amount: number;
  /** Value of an earlier plan that was taken off the price. */
  credit: number;
  currency: string;
  status: InvoiceStatus;
  source: 'paystack' | 'manual';
  test: boolean;
  from: string | null;
  until: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface BillingDto {
  state: BillingState;
  plan: PlanDto | null;
  /** End of the trial or of the time that was paid for. */
  until: string | null;
  graceUntil: string | null;
  /** Time that is paid for and starts later. */
  upcoming: { planName: string; from: string; until: string }[];
  cancelled: boolean;
  limits: PlanLimits | null;
  usage: BillingUsageDto;
  plans: PlanDto[];
  /** False while the platform has no payment account. */
  canPayOnline: boolean;
  testMode: boolean;
  invoices: InvoiceDto[];
}

export interface BillingQuoteDto {
  amount: number;
  credit: number;
  currency: string;
  /** An upgrade starts at once. Anything else follows the time that is already paid for. */
  isUpgrade: boolean;
  from: string;
  until: string;
}

/** What visitors of the website may know. */
export interface PublicSiteDto {
  plans: PlanDto[];
  /** While false, using KASUWA AI costs nothing. */
  charging: boolean;
  trialDays: number;
  registrationOpen: boolean;
  contactEmail: string | null;
}
