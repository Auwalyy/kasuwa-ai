# Architecture

A modular monolith: one Express API and one Next.js app in an npm workspace.

## Requests

The browser only calls the web app's own origin. Next.js forwards `/api/v1/*` to the API. This keeps
the session cookie first-party and means CORS stays switched off.

Every endpoint is registered through `ApiRouter` (`apps/api/src/http/route.ts`) with one of four
methods, so an endpoint cannot exist without an access rule:

- `public_`: anyone
- `user`: a session, plus a CSRF token for changes
- `tenant`: membership of `:businessId` with a named permission
- `platform`: the staff of KASUWA AI, as support or admin. Others get 404. These are left out of the OpenAPI document

The OpenAPI document at `/api/v1/openapi.json` is generated from the same declarations. It describes
requests and the response envelope. It does not yet describe the shape of each `data` value.

## Tenant isolation

1. **Membership.** `tenant` routes load the caller's membership on every request. The tenant context is
   built from that record, never from client input. Non-members receive 404.
2. **Database.** Tenant-owned schemas use the `tenantScoped` plugin. Any query, update, delete or
   aggregation without one exact `businessId` throws. The `crossTenant` option opts out, and each use
   carries a comment explaining why it is safe.
3. **Web.** The business ID is part of the URL and of every cache key.

To add a tenant-owned model: apply the plugin, start compound indexes with `businessId`, import the
model in `src/scripts/create-indexes.ts`, and add its endpoints to the cross-tenant test.

## Data

| Collection                   | Tenant-owned | Notes                                                            |
| ---------------------------- | ------------ | ---------------------------------------------------------------- |
| `users`                      | no           | Email is unique. The password hash is excluded from queries.     |
| `sessions`                   | no           | Stores a token hash. 7 days idle, 30 days maximum. TTL index.    |
| `usertokens`                 | no           | Single-use emailed tokens, stored as hashes. TTL index.          |
| `businesses`                 | tenant root  |                                                                  |
| `memberships`                | yes          | One per user and business. Removal deletes the record.           |
| `invitations`                | yes          | At most one pending per address.                                 |
| `auditlogs`                  | yes          | Append-only, written in the same transaction as the change.      |
| `customers`, `customernotes` | yes          | Phone (international format) and email are unique per business.  |
| `products`                   | yes          | Archived, never deleted.                                         |
| `variants`                   | yes          | The unit that is priced and stocked. SKU is unique per business. |
| `stockmovements`             | yes          | One entry per stock change. They add up to the quantity.         |
| `orders`, `orderevents`      | yes          | Names and prices are copied at the time of sale.                 |
| `payments`                   | yes          | One entry per payment or refund. `source` says who confirmed it. |
| `conversations`, `messages`  | yes          | Messages also hold private notes and events such as assignments. |
| `agents`                     | yes          | One active customer agent per channel, enforced by an index.     |
| `agentruns`                  | yes          | One per answer, with tools, tokens and cost.                     |
| `agentactions`               | yes          | Changes that agents made or asked for.                           |
| `knowledgesources`           | yes          | The text and the state of processing.                            |
| `knowledgechunks`            | yes          | Parts of a source with their vectors.                            |
| `embeddingcharges`           | yes          | Cost of vectors, counted in the monthly budget.                  |
| `paymentaccounts`            | yes          | One per business and provider. Keys are encrypted.               |
| `paymentlinks`               | yes          | One per order. The token is the customer's permission.           |
| `paymentattempts`            | yes          | Each payment page opened at a provider, and what came of it.     |
| `followups`                  | yes          | Reminders to write to a customer again.                          |
| `automations`                | yes          | Trigger, waiting time, conditions and actions.                   |
| `automationruns`             | yes          | One per event and automation. Kept for 180 days.                 |
| `tasks`                      | yes          | Open work for the team.                                          |
| `notifications`              | yes          | One per person. Kept for 90 days.                                |
| `whatsappconnections`        | yes          | One per business and per number. Credentials are encrypted.      |
| `earlystatuses`              | yes          | Delivery reports that came before their message. TTL index.      |
| `ratelimits`                 | no           | Fixed-window counters. TTL index.                                |

MongoDB must be a replica set, because changes that span documents use transactions. Membership
changes also increment a counter on the business, so two owners cannot leave at the same moment.

## Orders and money

- Amounts are whole numbers of the minor unit (kobo). The server calculates every total from stored prices.
- Creating an order reserves stock, takes the next number and writes the history in one transaction.
- `idempotencyKey` is required. A repeated request returns the first order. The same key with different
  content is refused. AI agents must use one key per intended order.
- `changeOrder` makes every change by a person. It writes to the order first, so simultaneous changes conflict in the
  database and the later one runs again with current data. A request key on the history entry recognises repeated requests.
- `creditOrder` is the only code that raises the paid amount, for the team and for providers.
- Revenue is the total of orders that were fully paid in the period, minus their refunds. Deposits are not revenue yet.
- `upgradeData` brings documents of earlier versions up to date. It runs in the release step, and at every start in
  development.

An order has three separate states instead of one long list, because goods and money do not move together:

| State      | Values                                                                        |
| ---------- | ----------------------------------------------------------------------------- |
| Order      | open, cancelled                                                               |
| Payment    | unpaid, partially paid, paid, refunded                                        |
| Fulfilment | unfulfilled, processing, ready, shipped, delivery failed, delivered, returned |

`FULFILMENT_STEPS` lists the allowed steps. The API and the screens use the same list. Drafts and orders waiting for
confirmation do not exist as orders: an order proposed by an agent waits as an `AgentAction` until someone approves it, and
reserves no stock before that.

Deliveries are recorded by hand. To connect a delivery company later, let its adapter call `updateFulfilment` with an actor
of its own, as payment providers do with `creditOrder`. There is no such adapter, and no interface for one, until a real
provider and its documentation have been examined.

## Analytics

`modules/reports` only reads. `paidBetween` in the order service defines revenue for the overview and the reports, and
`periodOf` defines the days. Figures are calculated on request, which is enough for small businesses. If it becomes slow,
store totals per day. The definitions are in [analytics](analytics.md).

## Automations

- Events call `startAutomations` inside their own transaction, so a run exists exactly if the event happened. A unique key
  per event prevents a second run. `scan.ts` finds conversations in which nothing has happened for the chosen time.
- A run is `waiting`, `running`, and then `succeeded`, `failed` or `skipped`. Each action and the progress of the run are
  stored in one transaction. A message is sent only after that, so it is never sent twice.
- Faults are tried again after 1, 5 and 30 minutes. Refusals are not. A person can continue a failed run where it stopped.
- **Changes made by automations start no other automations.** This rules out loops.
- Limits: 50 automations and 2,000 runs a day per business, 3 automatic messages per customer in 24 hours, none after STOP,
  and delayed ones only between 8:00 and 20:00 of the business.

## Online payments

- The rules for confirming payments are in [Online payments](payments.md). `confirmAttempt` is the only code that lets a
  provider settle an order. Everything else can only cause it to ask the provider.
- An attempt is stored before the provider hears of it, so a payment can never be unknown here.
- A payment settles an order once. The status of the attempt and of the order are part of the updates, in one
  transaction. Money that does not fit stays on the attempt as a problem, and the order does not change.
- To add a provider, implement `PaymentProvider` (`modules/payments/provider.ts`).

## Billing and administration

- `getAccess` (`modules/billing/access.ts`) works out what a business may use from the settings, the trial and the paid
  invoices. No state is stored, so none can be wrong, and no job has to run on time.
- `requireRoom` and `limitProblem` are called where the work happens: runs of agents and automations, members, documents.
- `activate` (`periods.ts`) is the only code that turns an invoice into time. It locks the subscription first. `settle` is the
  only way to it for a payment online.
- `modules/platform` reads across businesses with `crossTenant`, and returns counts and settings, never customers or messages.
- See [billing](billing.md) and [administration](administration.md).

## Conversations

- Every channel passes customer messages to `receiveMessage`. It finds or creates the customer and the
  conversation, and ignores a provider message ID that is already stored.
- There is one conversation per customer address and channel. A new message reopens it.
- Replies are stored before they are sent. If the process stops in between, the team is told that delivery
  is uncertain, and nothing is sent again automatically.
- To add a channel, implement `ChannelAdapter` (`apps/api/src/channels/channel.ts`), register it in
  `createChannels` and call `receiveMessage` from its verified webhook.
- The `simulator` channel is for development. Production has neither the channel nor its endpoint.

## WhatsApp

- Each business has one connection with its own webhook address. Setup and Meta's rules: [WhatsApp](whatsapp.md).
- The webhook is handled before it is answered. If anything fails, Meta sends it again, for up to seven days, and the
  message ID prevents duplicates. This is why there is no queue of incoming requests.
- Delivery reports can arrive in any order. A state only moves forward. A report for an unknown message is kept for a
  day, because it can be faster than the answer to our own request.
- Requests to Meta are repeated only after a clear refusal that is temporary. After a timeout nobody knows whether the
  customer got the message, so a person decides.
- `replyUntil` on a conversation holds the end of the 24-hour window. It is checked before every attempt to send.

## AI agents

- `src/ai` talks to providers and knows nothing about businesses. To add a provider, implement `AiProvider` and add
  its models and prices to `catalogue.ts`. The answer of a provider is kept as it came and sent back unchanged,
  because some models require this between steps.
- One engine runs every agent type. A run ends when the model calls `respond`, or answers in plain text.
- **Work is stored on the conversation** (`aiPendingAt`, `aiRunId`, `aiLockedUntil`), so a restart loses nothing.
  A sweep every 15 seconds resumes interrupted work and retries. After three failures a person is asked.
- **People come first.** A reply, assignment or pause by the team clears `aiRunId`. A run that is still going then
  can no longer send its reply or make changes.
- **Tools** (`modules/agents/tools.ts`) are the only way to data. The server decides the business and the customer,
  validates the input and removes fields that are not listed. Changes are recorded as `AgentAction` first. Its ID is
  the idempotency key, so repeating a change is safe.
- **Approval:** orders and payment links wait for the team by default. Approving needs the permission that the change itself needs.
- Tools for recording payments, refunds, discounts and cancellations do not exist. Those services require a signed-in user.
- **Payment links:** a reply with a payment link that the server did not make for this conversation is blocked.
- **Recommendations** follow stock, budget, matching words and real orders. **Lead status** follows a fixed rule. The
  model only passes on what the customer said.
- **Follow-ups** need the customer's agreement. When one is due, the agent writes. If it cannot, for example because
  the 24-hour window is over, the team is asked to.
- A change in behaviour needs a new test chat before the agent can be activated.
- An agent stops at the monthly budget, at 30 runs per conversation and hour, and for messages older than 6 hours.

## Knowledge base

- An uploaded file is read in a worker thread, which is stopped after 20 seconds. Only its text is stored, so no file
  storage is needed and no file is ever served again.
- The text is split into parts of up to 1,200 characters. Each part is stored with a vector from the embedding model.
  Processing is recorded on the source, and the sweep resumes it after a restart.
- `Embedder` (`src/ai/embedder.ts`) hides the provider. Vectors of different models are never compared. After a change
  of the model, the sweep renews all sources.
- `VectorStore` (`modules/knowledge/vector-store.ts`) hides the storage. The current one compares a question with every
  part of the chosen sources, which is exact and works on any MongoDB. This is why a business is limited to 100 sources
  and 3,000 parts. The vectors are stored in a format that Atlas Vector Search accepts, for when more is needed.
- Agents search with the `searchKnowledge` tool, and only in sources that were chosen for them. The titles of what they
  read are recorded with each answer.

## Live updates

Browsers open a WebSocket straight to the API (`NEXT_PUBLIC_REALTIME_URL`), because hosts such as Vercel do
not forward them. A ticket that is valid for one minute replaces the session cookie. Connections end after
15 minutes, and a new one needs a new ticket.

Events say only which conversation changed. Clients reload it through the normal API, so permissions always
apply. Events reach clients of the same API instance. Others catch up by polling every 30 seconds. Add a
Socket.IO adapter, for example with Redis, before running several instances.

## Differences from the original brief

- Stock is a field of the variant instead of a separate Inventory model.
- Automations and other background work use queues in MongoDB instead of BullMQ and Redis. They are part of the same
  transaction as the event, and there is one server less to run.

- Dashboard URLs are `/dashboard/<businessId>/...`, so tabs for different businesses cannot mix.
- Sessions are opaque and revocable, instead of access and refresh tokens.
- Rate limits for sensitive endpoints live in MongoDB, so Redis is not needed yet.
- TypeScript is held at 6.0 and ESLint at 9 until the lint tooling supports newer versions.
