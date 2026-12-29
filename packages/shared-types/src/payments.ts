export const PAYMENT_PROVIDERS = ['paystack', 'flutterwave'] as const;
export type PaymentProviderName = (typeof PAYMENT_PROVIDERS)[number];
export const PAYMENT_PROVIDER_LABELS: Record<PaymentProviderName, string> = {
  paystack: 'Paystack',
  flutterwave: 'Flutterwave',
};
/** In test mode the provider moves no money. */
export type PaymentMode = 'test' | 'live';

export interface PaymentAccountDto {
  provider: PaymentProviderName;
  mode: PaymentMode;
  error: string | null;
  /** To be entered at the provider. Without it, payments are confirmed later but still safely. */
  webhookUrl: string;
  /** Flutterwave only: the secret hash to enter there. */
  secretHash: string | null;
  /** Paystack only: whether its webhook signing secret is stored. */
  hasSigningSecret: boolean;
  /** Whether requests from the provider can be checked. */
  webhookReady: boolean;
  lastWebhookAt: string | null;
}

/**
 * Why money that a provider received did not settle its order, or no longer does. A person has to
 * decide, usually by returning it.
 */
export const PAYMENT_PROBLEMS = [
  'underpaid',
  'overpaid',
  'already_paid',
  'order_cancelled',
  'reversed',
] as const;
export type PaymentProblem = (typeof PAYMENT_PROBLEMS)[number];

export interface PaymentDto {
  id: string;
  orderId: string;
  orderNumber: number;
  /** `manual`: on the word of a team member. `provider`: confirmed by Paystack or Flutterwave. */
  source: 'manual' | 'provider';
  provider: PaymentProviderName | null;
  method: string | null;
  reference: string | null;
  amount: number;
  currency: string;
  /** Refunds are entries of their own, with a positive amount. */
  kind: 'payment' | 'refund';
  test: boolean;
  createdAt: string;
}

export interface PaymentProblemDto {
  id: string;
  orderId: string;
  orderNumber: number;
  provider: PaymentProviderName;
  problem: PaymentProblem;
  reference: string;
  /** What the provider received. */
  amount: number;
  currency: string;
  test: boolean;
  createdAt: string;
}

export interface OrderPaymentsDto {
  /** Connected accounts, first the one that is used by default. */
  accounts: { provider: PaymentProviderName; mode: PaymentMode }[];
  link: { url: string; provider: PaymentProviderName } | null;
  problems: PaymentProblemDto[];
}

/** What anyone with the link sees. It contains nothing about the customer or the products. */
export interface PayPageDto {
  businessName: string;
  orderNumber: number;
  /** What is still to be paid, or the total of a paid order. */
  amount: number;
  /** Received before. */
  alreadyPaid: number;
  currency: string;
  /** `closed`: cancelled, returned or refunded. `unavailable`: the business cannot take payments now. */
  status: 'payable' | 'paid' | 'closed' | 'unavailable';
  provider: PaymentProviderName;
  test: boolean;
  /** The providers need an email address for the receipt. */
  needsEmail: boolean;
}
