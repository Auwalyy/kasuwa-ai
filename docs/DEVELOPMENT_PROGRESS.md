# Development progress

Last updated: 28 December 2026. **Not ready for production.**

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
| 10 to 15                        | Not implemented                                            |
| 16. Production readiness        | Not implemented, apart from the notes in `docs/`           |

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
- **AI agents:** five types, settings, test chat, activation, 12 tools, approval of orders, pause and handoff in the
  inbox, retries, activity, costs and a monthly budget. Gemini, Claude and OpenAI models.
- **Knowledge base:** PDF, DOCX, TXT and MD files, written texts, editing, deletion, search in three languages,
  selection per agent, and a record of which documents an answer used.
- **WhatsApp:** connection with checked and encrypted credentials, signed webhooks, delivery and read states,
  24-hour window, approved service templates, received files, changed numbers, answers by agents.
- **Web:** home and pricing pages, account pages, onboarding, overview, team and settings.

## Evidence, 28 December 2026

- API: 216 of 216 tests pass against a real MongoDB replica set.
- Web: 14 of 14 unit tests pass (amounts, CSV, redirects).
- Browser: 24 of 24 tests pass on desktop and mobile Chromium, against production builds.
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

## Not verified

- **WhatsApp with Meta itself.** There are no credentials. Requests and answers follow Meta's documentation, and some
  details, such as the listing of templates and the registration of numbers, may differ in practice.

- Claude and OpenAI models. Their code is tested with imitated answers only, because there are no keys.
- Whether the Pidgin and Hausa answers sound natural. Native speakers need to read them before launch.

- Sending through a real SMTP server. Tests replace the mailer.
- Any deployment, any browser other than Chromium, and use with a screen reader.

## Remaining in phase 4

- Product, Solutions, About and Contact pages. Contact needs a real address from the business.
- Business suspension works in the API but has no interface until phase 15.

## Remaining in phase 5

- Product images need file storage.
- Only full payments and refunds can be recorded, and refunded goods that were already shipped must be
  added back to stock by hand.
- Sales agents can give any discount up to the value of the products. Decide whether to limit this.

## Remaining in phase 6

- Replies are text only. Sending files and voice notes is planned for later.
- Live updates reach one API instance. See `docs/architecture.md`.

## Remaining in phase 7

- Follow-ups and payment links belong to phases 10 and 11.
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

## Credentials needed later

| For                    | Phase  | Needed                                       |
| ---------------------- | ------ | -------------------------------------------- |
| Email                  | now    | `SMTP_URL`, and a verified sending domain    |
| AI                     | launch | A Gemini key from a project with billing     |
| File storage           | later  | A storage bucket, for product images         |
| WhatsApp and Instagram | 9, 12  | Meta app, business verification, permissions |
| Payments               | 10, 14 | Paystack and Flutterwave test keys           |

Meta business verification depends on Meta's review, so it is worth starting early.

## Next step

Phase 10: recommendations, qualification, payment links and verified payments. It can be built with imitated answers.
Real test payments need Paystack and Flutterwave test keys.
