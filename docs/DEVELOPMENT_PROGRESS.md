# Development progress

Last updated: 1 January 2027. **Not ready for production.**

| Phase                           | Status                                                     |
| ------------------------------- | ---------------------------------------------------------- |
| 1. Repository foundation        | Implemented and tested                                     |
| 2. Backend infrastructure       | Implemented and tested                                     |
| 3. Authentication, onboarding   | Implemented and tested. Real email awaits SMTP credentials |
| 4. Dashboard foundation         | Partially implemented                                      |
| 5. Business operations          | Implemented and tested, except product images              |
| 6. Communication infrastructure | Implemented and tested. See phase 9 for channels           |
| 7. AI infrastructure            | Implemented and tested. Gemini tested live, others not     |
| 8. Knowledge and search         | Implemented and tested, also live with Gemini              |
| 9. WhatsApp                     | Implemented, tested with imitated answers. No real number  |
| 10. Sales and payments          | Implemented. Partly tested with the real Paystack          |
| 11. Automations                 | Implemented and tested. WhatsApp with imitated answers     |
| 12. Commerce integrity          | Implemented and tested. Deliveries are recorded by hand    |
| 13. Revenue intelligence        | Implemented and tested                                     |
| 14. Additional channels         | Not implemented. Waits for stable WhatsApp orders          |
| 15. Billing and subscriptions   | Implemented, tested with imitated answers. Prices are open |
| 16. Platform administration     | Implemented and tested                                     |
| 17. Production hardening        | Started: sign-in security and personal data                |

The phases from 12 on follow the market-validated plan of 29 December 2026.

## What the Lagos-first plan changes

- **Position:** an AI commerce operations platform, from customer conversation to completed order. First customers are
  fashion sellers in Lagos. See [product validation](product-validation.md).
- **Order of work:** correct orders, payments, stock and deliveries come before more channels. Instagram and website chat
  moved from phase 12 to phase 14.
- **Validation:** 20 interviews, 10 watched orders and 5 pilots. None has happened yet.
- **Not in the code:** no rule, price or route depends on Lagos. The currency and time zone belong to each business.

## Done

- **Foundation:** npm workspaces, strict TypeScript, linting, formatting, validated environment,
  health and readiness checks, graceful shutdown.
- **Backend:** transactions, tenant enforcement in the database layer, error format, request IDs,
  redacted logs, generated OpenAPI document, shared rate limits, append-only audit log.
- **Accounts:** registration, confirmation, sign-in, reset, password change, session list and revocation.
- **Businesses:** creation, details, onboarding, switching, six roles, invitations, member management.
- **Customers:** duplicate detection by phone and email, search, tags, status, notes, CSV import and
  export, erasure that keeps anonymous orders.
- **Products:** variants, sale prices, attributes, stock with a history of every change, CSV import.
- **Orders:** stock reservation, idempotent creation, delivery status, manually recorded payments and
  refunds, cancellation, history, 30-day sales figures.
- **Inbox:** conversations, replies with retry, private notes, assignment, priority, tags, resolution, unread
  counts, search, live updates.
- **AI agents:** five types, settings, test chat, activation, 18 tools, approval of orders and payment
  links, pause and handoff in the
  inbox, retries, activity, costs and a monthly budget. Gemini, Claude and OpenAI models.
- **Knowledge base:** PDF, DOCX, TXT and MD files, written texts, editing, deletion, search in three languages,
  selection per agent, and a record of which documents an answer used.
- **WhatsApp:** connection with checked and encrypted credentials, signed webhooks, delivery and read states,
  24-hour window, approved service templates, received files, changed numbers, answers by agents.
- **Sales:** recommendations from stock and real orders, qualification of leads, agreed follow-ups by agents and
  reminders for the team.
- **Online payments:** Paystack and Flutterwave accounts, payment links and page, confirmation by the provider only,
  signed webhooks, regular checks, payment history, and a list of money that needs a decision.
- **Automations:** six ready ideas and an editor with triggers, waiting times, conditions and actions, history with
  retry, tasks, notifications, and STOP and START for customers.
- **Order integrity:** deposits and part refunds, balance, duplicate bank references, packing, dispatch, courier and tracking
  by hand, failed deliveries, returns with or without restocking, the conversation behind an order, work lists on the
  overview, and a check of stock against its history.
- **Analytics:** revenue per day, the way from conversation to payment, channels, best sellers, delivery, money received,
  follow-ups, agents and stock differences, each with a [definition](analytics.md).
- **Billing:** four plans that can be changed without a release, trial, checkout with Paystack, upgrades with a credit,
  cancellation, days of grace, invoices, usage, reminders, and limits on the server. Charging is off until an admin starts it.
  See [billing](billing.md).
- **Administration:** businesses, users, invoices, plans, settings, health and an audit trail, for support and admins. Staff
  cannot see customers or messages. See [administration](administration.md).
- **Sign-in security:** two-step sign-in for everyone, required for staff, recovery codes, sign-in activity, and emails about
  changes.
- **Personal data:** download and deletion for businesses and people, and optional deletion of old messages. See
  [personal data](privacy.md).
- **Website:** home with a worked example, product, solutions, pricing, about and contact. Prices come from the plans.
- **Web:** account pages, onboarding, overview, team and settings.

## Evidence, 1 January 2027

- `npm run seed` adds a made-up shop, see the README. Six tests check that its stock, payments, orders and dates add up, that
  a reset touches nothing else, and that no demo customer can be reached.
- API: 407 of 407 tests pass.
- The API ran with MongoDB Atlas 8.0 and the made-up shop. All 13 pages of the workspace opened without an error. A wrong
  password and a foreign business were refused, a repeated order was made once, and a payment and a simulated message
  were stored. Gemini prepared the documents and answered a delivery question from them.
- On a phone hotspot, each request to Atlas took 0.2 to 1.9 seconds, mostly about 0.75, so pages took 7 to 17 seconds (with the
  development web server). Queries took under a millisecond in the database itself. Measure again on the real hosting,
  which should be in the same region as the database.
- The slow network showed a bug: in the administration, search results that arrived late closed an open dialog. This is fixed,
  and the browser test now delays the results on purpose.

## Evidence, 30 December 2026

- API: 401 of 401 tests pass against a real MongoDB replica set.
- Web: 16 of 16 unit tests pass (amounts, CSV, redirects).
- Browser: 54 tests on desktop and mobile Chromium, against production builds, run in two parts. In the last full run, 52
  passed. An agent test and a product test each waited in vain for 5 seconds once. Both then passed in every one of 26 further
  test runs, so the cause is not known. If it returns, keep the trace.
- Earlier full runs had failures: the suite exceeded the sign-up limits, one test clicked too early, and the laptop was
  slow on battery.
- These runs also showed that saving an open customer page could undo a payment status or a STOP that had arrived
  meanwhile. This is fixed and tested.
- Protections were removed from temporary copies of the API: six for accounts and tenancy, seven for
  orders, stock and money, nine for the inbox. Tests failed for the affected areas.
- For AI agents, 22 protections were removed one at a time. Tests caught 16 at first. Tests were added for five more.
  The last one, the permission check in team chats, has no effect with today's roles, so no test can show it.
- On 26 December the compiled API was run with the development database. It reported not ready during a
  database outage and recovered afterwards.

- Live evaluation with invented data, 13 cases, one run per model. One run is a small sample:

  | Model                 | Passed   | Average time | Average cost |
  | --------------------- | -------- | ------------ | ------------ |
  | Gemini 3.5 Flash-Lite | 13 of 13 | 1.9 s        | $0.0015      |
  | Gemini 3.8 Flash      | 13 of 13 | 5.7 s        | $0.0040      |
  | Gemini 3.1 Flash-Lite | 3 of 13  |              |              |

  3.5 Flash-Lite is the default. 3.1 Flash-Lite did not report the language and is not offered. The price of 3.8 Flash
  doubles on 1 January 2027.

- With four added cases about documents, 3.5 Flash-Lite passed 16 of 17. The miss was a correct answer in Hausa without
  its language.
- Search with the real embedding model: the right document came first for 18 of 18 questions in English, Pidgin and
  Hausa, among 10 short documents. Real documents are longer and will be harder.
- For the knowledge base, 15 protections were removed one at a time. Tests caught 14 at first and all 15 after one test
  was improved.

- For WhatsApp, 26 protections were removed one at a time. Tests caught 22 at first and all 26 after the tests were improved.
  This also showed that nobody learned when an order was approved after the 24-hour window. Such a conversation is
  now marked for a person.

- For payments, sales tools and follow-ups, 40 protections were removed one at a time. Tests caught 32 at first and all
  40 after tests were added.
- For automations and order integrity, 54 protections were removed one at a time. Tests caught 51 at first and all 54
  after tests were improved.
- For analytics, 26 rules were removed or changed one at a time. Tests caught 21 at first and all 26 after tests were
  improved and one check was corrected.
- For billing and administration, 44 protections were removed one at a time. Tests caught 36 at first and all 44 after tests were
  added and one check was corrected.
- For sign-in security and personal data, 30 protections were removed one at a time. Tests caught all 30.
- Live evaluation with the new sales tools, 23 cases, 3.5 Flash-Lite: 21 passed. In one miss the model used the normal
  product search instead of recommendations and gave a correct answer. In the other it refused an attempt to change its
  rules but did not report the language. Payment links were copied exactly in both cases, and a claimed payment was
  checked and not confirmed. The average cost was $0.0025 per answer.

## Not verified

- **Paystack webhooks and live mode, and Flutterwave altogether.** Keys, payment pages and the status of payments were
  checked with the real Paystack in test mode. Flutterwave's current pages describe
  a newer API version, and the one used here (version 3) was taken from its documentation, SDK and plugin.
- **Subscriptions with the real Paystack**, in test or live mode.
- The changed order tools with a real model. The live evaluation was not repeated after phase 12.
- The new sales tools with models other than Gemini 3.5 Flash-Lite.
- **WhatsApp with Meta itself.** There are no credentials. Requests and answers follow Meta's documentation, and some
  details, such as the listing of templates and the registration of numbers, may differ in practice.

- Claude and OpenAI models. Their code is tested with imitated answers only, because there are no keys.
- Whether the Pidgin and Hausa answers sound natural. Native speakers need to read them before launch.

- Sending through a real SMTP server. Tests replace the mailer.
- Any deployment, any browser other than Chromium, and use with a screen reader.

## Remaining in phase 4

- The contact page has no address until an admin enters a real one under Administration, Settings.

## Remaining in phase 5

- Product images need file storage.
- Sales agents can give any discount up to the value of the products. Decide whether to limit this.

## Remaining in phase 6

- Replies are text only. Sending files and voice notes is planned for later.
- Live updates reach one API instance. See `docs/architecture.md`.

## Remaining in phase 7

- Agents can be paused but not deleted.

## Remaining in phase 8

- Scanned pages and pictures cannot be read.
- Embeddings need a Gemini key, also when agents use Claude or OpenAI.
- Malware scanning depends on the hosting and is not set up.

## Remaining in phase 9

- Marketing templates, which need a record of each customer's consent.
- Writing first to a customer who has never written.
- Templates with pictures or variable links, several numbers per business, and files sent by the team.
- Connecting without an own Meta app (Embedded Signup). KASUWA AI has to become a Meta Tech Provider first.

## Remaining in phase 10

- Automatic refunds.
- Flutterwave's refunds and disputes are not noticed. See `docs/payments.md`.

## Remaining in phase 11

- Automations cannot write to groups of customers. That needs a record of marketing consent.

## Remaining in phase 12

- No delivery company is connected.
- A deposit cannot be kept when an order is cancelled. It has to be refunded first.
- Two people who enter the same bank reference for two orders at the same moment are not stopped.
- Payment links always ask for the whole balance.

## Remaining in phase 13

- No export of reports, and no own choice of dates.
- Not measured with large amounts of data.

## Remaining in phase 15

- Prices and limits are provisional and should follow the interviews.
- No automatic renewal, refunds from the app, VAT or PDF invoices.
- Terms and a privacy notice are needed before anyone is charged.

## Remaining in phase 17

- Choose hosting and a domain, then deploy to a test address.
- Backups with a rehearsed restore, and monitoring of errors. Both depend on the hosting.
- Load test, a test with a screen reader, and browsers other than Chromium.
- Privacy notice, terms, and a legal review.

## Credentials needed later

| For                    | Phase  | Needed                                       |
| ---------------------- | ------ | -------------------------------------------- |
| Email                  | now    | `SMTP_URL`, and a verified sending domain    |
| AI                     | launch | A Gemini key from a project with billing     |
| File storage           | later  | A storage bucket, for product images         |
| WhatsApp and Instagram | 9, 14  | Meta app, business verification, permissions |
| Payments               | now    | Paystack and Flutterwave test keys           |
| Subscriptions          | launch | A Paystack account of KASUWA AI itself       |

Meta business verification depends on Meta's review, so it is worth starting early.

## Next step

Test the way from WhatsApp to a completed order with a real number and real payments, because phase 14 (more channels)
waits for that. Meanwhile, hold the interviews and set the prices. Phase 17 continues with hosting.
