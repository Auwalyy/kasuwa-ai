# Online payments

Customers pay orders with a link, through Paystack or Flutterwave. The code follows the providers'
published specifications, documentation and plugins of December 2026.

**Tested with the real Paystack in test mode, 28 December 2026:** checking a key, opening a payment page, and reading an
open and a paid payment. Webhooks and the whole path through the app have only been tested with imitated answers.
**Flutterwave has not been tested with a real account.** Neither has live mode.

## On the server

- Set `ENCRYPTION_KEY`, as for [WhatsApp](whatsapp.md). Without it, online payments are switched off.
- `WEB_ORIGIN` must be a public HTTPS address. It is part of every payment link, and providers send their messages to
  `WEB_ORIGIN/api/v1/webhooks/payments/<account>`.

## For each business

Each business uses its own provider account and receives the money directly. KASUWA AI never holds money and never sees
card details. Only the owner can connect an account.

1. Copy the **test** secret key from the provider's dashboard: `sk_test_...` at Paystack, `FLWSECK_TEST-...` at
   Flutterwave (API version 3).
2. In KASUWA AI, open **Integrations** and enter it. The key is checked with the provider and stored encrypted.
3. Enter the webhook URL that appears there in the provider's dashboard.
   - Paystack: if the dashboard shows a signing secret (`whsec_...`), save it in KASUWA AI. It is required with a
     restricted key (`rk_...`).
   - Flutterwave: also enter the secret hash, and switch on webhook retries.
   - Each provider account has one webhook address. Do not replace the one of another shop system. Payments are then
     confirmed by the regular checks instead.
4. Make a test order, open its payment link and pay with a test card from the provider's documentation.
5. Replace the test key with the live key. Agents send payment links to real customers only in live mode.

## How a payment is confirmed

1. The team or an agent creates the link of an order. It leads to a page of KASUWA AI and stays the same.
2. When the customer presses **Pay**, the server opens a payment page at the provider. The amount comes from the order.
3. A webhook, the return of the customer, a team member, an agent or the clock makes the server **ask the provider**.
   Nothing else can confirm a payment: not the content of a webhook, the address in the browser or a screenshot.
4. What arrived counts towards the order, up to the amount we asked for. The order becomes paid when nothing is left.

Without a webhook, the server asks after 1 minute, then less and less often, at most an hour apart, for three days.

## Money that needs a person

These cases appear on the order, under **Orders > Payments** and in the customer's conversation:

| Case                     | What happened                                                           |
| ------------------------ | ----------------------------------------------------------------------- |
| Paid too little          | It counts as a part payment. Solved by itself once the rest is paid     |
| Paid more than was open  | For example after the team had recorded a deposit. Shows what to return |
| Paid a second time       | For example online, after the team had recorded a transfer              |
| Paid after cancellation  | Or after all goods came back. The provider's page was still open        |
| Returned to the customer | Reported by Paystack only. The order still counts as paid here          |

Marking a case as solved records what you did. It moves no money.

## Part payments and refunds

- The team can record any part of what is open. The order shows what was received and what is still to be paid.
- A bank reference that is already recorded is refused, because the same receipt is often sent twice. If one transfer
  really pays for several orders, the person can confirm that.
- A paid order can be refunded in part. Before that, only everything received can be refunded.
- An order that still holds money cannot be cancelled. Refund it first. Keeping a deposit after a cancellation cannot be
  recorded yet.

## Limits

- Paystack can add its fee to what the customer pays. **Switch this off in its dashboard**, so that customers see one
  price. The page of KASUWA AI shows the price of the order, without a fee.
- **Refunds are made in the provider's dashboard** and then recorded on the order. Refunds and disputes at Flutterwave are
  not noticed automatically.
- A payment page that is already open at the provider cannot be closed.
- After disconnecting, or switching to another account or mode, payments that were still open are no longer confirmed.
- Payment links always ask for everything that is open. The team can record deposits, but customers cannot choose an
  amount online.
- Payments in test mode are marked and do not count as revenue.
