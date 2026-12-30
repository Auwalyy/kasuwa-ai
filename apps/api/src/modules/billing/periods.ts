import type { ClientSession, Types } from 'mongoose';
import { withTransaction } from '../../database/connection.js';
import { membersWith, notify } from '../notifications/notification.service.js';
import { PlatformSettingsModel } from '../platform/settings.model.js';
import { getAccess, type Access } from './access.js';
import { InvoiceModel, SubscriptionModel, type Invoice, type Plan } from './billing.model.js';

const DAY = 86_400_000;
/** An unused credit loses value every day, so an old offer with one no longer counts. */
const CREDIT_VALID = 2 * DAY;

export const formatDay = (date: Date) =>
  date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

/** The same day of a later month, or its last day if it is shorter. */
export function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0));
  result.setUTCDate(Math.min(date.getUTCDate(), lastDay.getUTCDate()));
  return result;
}

/** Which time an upgrade replaces. If this changed since, its credit may have been used already. */
const basisOf = ({ periods }: Access) =>
  periods.map((p) => `${p._id.toString()}@${p.until.toISOString()}`).join() || 'none';

/** Where time starts that replaces nothing, so that none is lost and none is free. */
function startAfter({ periods, trialEndsAt, state, until }: Access, now: Date): Date {
  const last = periods.at(-1);
  if (last) return last.until;
  if (trialEndsAt && trialEndsAt > now) return trialEndsAt;
  // The days of grace after paid time are part of the next month. The trial was a gift.
  return state === 'grace' && until && trialEndsAt && until > trialEndsAt ? until : now;
}

/** A larger plan starts at once. Anything else waits for the end of what is there. */
export function planPeriod(access: Access, plan: Plan, months: number, now = new Date()) {
  const { periods, state } = access;
  const isRunning = periods.length > 0 || state === 'trial';
  const isUpgrade = isRunning && (plan.price ?? Infinity) > (access.plan?.price ?? 0);
  const credit = isUpgrade
    ? periods.reduce((sum, p) => {
        const left = p.until.getTime() - Math.max(p.from.getTime(), now.getTime());
        return sum + Math.floor((p.fullPrice * left) / (p.until.getTime() - p.from.getTime()));
      }, 0)
    : 0;
  const from = isUpgrade ? now : startAfter(access, now);
  return {
    isUpgrade,
    credit,
    basis: isUpgrade ? basisOf(access) : '',
    from,
    until: addMonths(from, months),
  };
}

/** Everything that changes paid time goes through this, so that two changes never overlap. */
export async function lockSubscription(session: ClientSession, businessId: Types.ObjectId) {
  await SubscriptionModel.updateOne(
    { businessId },
    { $inc: { version: 1 } },
    { session, upsert: true },
  );
}

/**
 * Turns an invoice into time. Returns false if that needs a decision, because its credit no longer
 * fits. `isDecided` skips that question and adds the time at the end.
 */
export async function activate(
  session: ClientSession,
  invoice: Invoice,
  { receivedAmount, isDecided = false }: { receivedAmount: number; isDecided?: boolean },
): Promise<boolean> {
  const { businessId, _id, basis, credit, months, mode } = invoice;
  const now = new Date();
  await lockSubscription(session, businessId);
  const access = await getAccess(businessId, session, now);
  const isReplacing = !isDecided && basis !== '' && basis === basisOf(access);
  const isOld = now.getTime() - invoice.createdAt.getTime() > CREDIT_VALID;
  if (credit > 0 && !isDecided && (!isReplacing || isOld)) return false;

  if (isReplacing) {
    for (const { _id: replaced, from } of access.periods) {
      await InvoiceModel.updateOne(
        { businessId, _id: replaced },
        { until: from > now ? from : now },
        { session },
      );
    }
  }
  const from = isReplacing ? now : startAfter(access, now);
  const until = addMonths(from, months);
  // Only real income gets a number, so that the numbers have no gaps.
  const settings =
    mode === 'live' && receivedAmount > 0
      ? await PlatformSettingsModel.findOneAndUpdate(
          { _id: 'settings' },
          { $inc: { lastInvoiceNumber: 1 } },
          { session, upsert: true, returnDocument: 'after' },
        ).lean()
      : null;
  await InvoiceModel.updateOne(
    { businessId, _id },
    {
      status: 'paid',
      receivedAmount,
      from,
      until,
      paidAt: now,
      number: settings?.lastInvoiceNumber ?? null,
      nextCheckAt: null,
    },
    { session },
  );
  await SubscriptionModel.updateOne(
    { businessId },
    { cancelledAt: null, notices: [] },
    { session },
  );
  await notify(session, await membersWith(session, businessId, 'billing:manage'), {
    businessId,
    source: 'Billing',
    text: `Your ${invoice.planName} plan is confirmed from ${formatDay(from)} until ${formatDay(until)}.`,
  });
  return true;
}

/** Records what the provider received for an invoice. Repeating it does nothing. */
export const settle = (invoice: Invoice, charge: { amount: number; currency: string }) =>
  withTransaction(async (session) => {
    const { businessId, _id } = invoice;
    const claimed = await InvoiceModel.updateOne(
      { businessId, _id, status: { $in: ['open', 'failed'] } },
      { status: 'review', receivedAmount: charge.amount, nextCheckAt: null },
      { session },
    );
    if (claimed.modifiedCount === 0) return;
    // More than the price is the fee, if the payer has to bear it.
    if (charge.currency !== invoice.currency || charge.amount < invoice.amount) return;
    await activate(session, invoice, { receivedAmount: charge.amount });
  });
