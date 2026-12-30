import type { PlanDto } from '@kasuwa/shared-types';
import { PlanModel, type Plan } from './billing.model.js';

const NAIRA = 100;
/**
 * A first proposal, not proven with customers. They are only used to create plans that do not exist
 * yet. After that, administrators change prices and limits in the app.
 */
const FIRST_PLANS = [
  {
    key: 'starter',
    name: 'Starter',
    description: 'For one person selling online',
    price: 10_000 * NAIRA,
    limits: { aiAnswers: 500, automationRuns: 500, members: 2, documents: 10 },
    aiBudgetUsd: 5,
  },
  {
    key: 'growth',
    name: 'Growth',
    description: 'For a growing sales team',
    price: 30_000 * NAIRA,
    limits: { aiAnswers: 2_000, automationRuns: 5_000, members: 6, documents: 50 },
    aiBudgetUsd: 15,
  },
  {
    key: 'business',
    name: 'Business',
    description: 'For established retailers',
    price: 75_000 * NAIRA,
    limits: { aiAnswers: 6_000, automationRuns: 20_000, members: 20, documents: 200 },
    aiBudgetUsd: 40,
  },
  {
    key: 'enterprise',
    name: 'Enterprise',
    description: 'For larger organisations',
    price: null,
    limits: { aiAnswers: null, automationRuns: null, members: null, documents: null },
    aiBudgetUsd: null,
  },
];
export const TRIAL_PLAN = 'growth';

/** Creates missing plans and never changes existing ones. */
export async function ensurePlans(): Promise<void> {
  for (const [position, { key, ...plan }] of FIRST_PLANS.entries()) {
    await PlanModel.updateOne({ key }, { $setOnInsert: { ...plan, position } }, { upsert: true });
  }
}

export const toPlanDto = (p: Plan): PlanDto => ({
  id: p._id.toString(),
  name: p.name,
  description: p.description,
  price: p.price ?? null,
  currency: p.currency,
  limits: {
    aiAnswers: p.limits.aiAnswers ?? null,
    automationRuns: p.limits.automationRuns ?? null,
    members: p.limits.members ?? null,
    documents: p.limits.documents ?? null,
  },
});

export const listVisiblePlans = async () =>
  (await PlanModel.find({ visible: true }).sort({ position: 1, _id: 1 }).lean()).map(toPlanDto);
