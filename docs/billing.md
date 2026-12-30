# Billing

How businesses pay for KASUWA AI. This is separate from the [online payments](payments.md) that customers make to a
business: another account, another key, another webhook.

**Prices and limits are provisional.** They are a starting point, not the result of research. Decide them after the
[interviews](customer-interview-guide.md). An admin can change them under Administration, Plans, without a new release.

| Plan       | Per month  | AI answers | Automation runs | Team members | Documents |
| ---------- | ---------- | ---------- | --------------- | ------------ | --------- |
| Starter    | ₦10,000    | 500        | 500             | 2            | 10        |
| Growth     | ₦30,000    | 2,000      | 5,000           | 6            | 50        |
| Business   | ₦75,000    | 6,000      | 20,000          | 20           | 200       |
| Enterprise | On request | As agreed  | As agreed       | As agreed    | As agreed |

Each plan also has a hidden monthly AI budget in US dollars, so that one business cannot cost more than it pays.

## Before you charge

1. Talk to merchants and set the prices and limits.
2. Create a Paystack account for KASUWA AI itself. In its settings, switch off that the customer pays the fee.
3. Set `BILLING_PAYSTACK_SECRET_KEY` on the server. In production it has to be a live key.
4. In Paystack, enter `https://<your domain>/api/v1/webhooks/billing` as the webhook address.
5. Buy a plan yourself with a small price, and check that it becomes active.
6. Publish terms and a privacy notice. Neither exists yet.
7. Under Administration, Settings, switch on charging. Existing businesses get a full trial from that moment.

Until step 7, everything is free and nothing is limited.

## How it works

| State      | Meaning                                                                                  |
| ---------- | ---------------------------------------------------------------------------------------- |
| Free       | The platform does not charge                                                             |
| Trial      | 14 days with the limits of Growth                                                        |
| Active     | Paid time is running                                                                     |
| Grace      | It ended less than 7 days ago. Everything still works. Not after a cancellation          |
| Restricted | Agents and automations stop, and nobody can be added. The team can still work and export |

- **Time is bought for 1, 3 or 12 months and does not renew itself.** No card is stored. Reminders go out 3 days before the
  end, at the end, and when agents stop, each one once.
- **A larger plan** starts at once, and the unused value of the current one is taken off the price.
- **A smaller plan or a renewal** starts when the paid time is over.
- **A cancellation** keeps the paid time and stops the reminders.
- **Limits** are checked on the server, where the work happens. A business is told at 80% and at 100%. Months follow UTC.
- Failed AI answers and skipped automation runs do not count. Test chats do.

## How a payment is confirmed

Only an answer from Paystack to our own question counts. The webhook and the return from the payment page only cause that
question, and open invoices are checked regularly as well. Mode, currency and amount have to match. The price comes from the
plan, never from the browser.

If money arrives that does not fit, the invoice waits under Administration, Invoices for a person. This happens if it is
too little, in another currency, or if the credit in the price was used meanwhile. There is no automatic refund.

Money that was paid by bank transfer can be recorded there by an admin, with a reason. Only invoices with real income get a
number.

## Limits

- **Not tested with Paystack itself.** The tests use imitated answers.
- No automatic renewal, no refund from the app, no VAT, and no invoice as a PDF. Ask an accountant which documents the law
  requires before charging.
- Two answers at the same moment can exceed a monthly limit by one or two.
