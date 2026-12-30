import type { BillingState, InvoiceStatus, PlanLimit } from '@kasuwa/shared-types';

export const STATE_LABELS: Record<BillingState, string> = {
  free: 'Free',
  trial: 'Free trial',
  active: 'Active',
  grace: 'Payment due',
  restricted: 'Ended',
};
export const LIMIT_LABELS: Record<PlanLimit, string> = {
  aiAnswers: 'AI answers per month',
  automationRuns: 'Automation runs per month',
  members: 'Team members',
  documents: 'Knowledge documents',
};
export const INVOICE_LABELS: Record<InvoiceStatus, string> = {
  open: 'Not paid',
  failed: 'Not paid',
  paid: 'Paid',
  review: 'Being checked',
  returned: 'Returned',
};
export const count = (value: number) => value.toLocaleString('en-NG');
export const monthsLabel = (months: number) => (months === 1 ? '1 month' : `${months} months`);
