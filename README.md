# KASUWA AI

From customer conversation to completed order. KASUWA AI helps social-commerce businesses turn customer conversations into
organised, verified and fulfilled orders. First customers: fashion sellers in Lagos.

**In development, not ready for real customers.** Accounts, teams, customers, products, stock, orders, delivery, returns,
the shared inbox, AI agents, the knowledge base and automations work. WhatsApp and online payments are built but not fully
tested with real accounts. Analytics, subscriptions, the administration and the
website work too, but subscriptions are not tested with the real Paystack. Other channels are not built yet. See
[docs/DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md) for the exact status.

## Run it locally

Requires Node.js 24 or newer. MongoDB and Docker are not required.

```sh
npm install
npm run setup            # creates .env with a random secret
npm run build:packages   # repeat after changing packages/*
npm run dev:db           # terminal 1 (downloads MongoDB on first use)
npm run dev:api          # terminal 2
npm run dev:web          # terminal 3, then open http://localhost:3000
```

`npm run seed` adds a made-up fashion shop to the database in `.env`: 14 customers, 49 orders, chats, payments and
stock. It prints the three sign-in addresses and a new password. `npm run seed -- --reset` makes the shop new, with a
new password. Other data stays as it is. It refuses to run with `NODE_ENV=production`.

To use MongoDB Atlas instead of `npm run dev:db`, set `MONGODB_URI`, with a database name such as `/kasuwa_dev` after
the host. If the API reports `querySrv`, the network cannot look up `mongodb+srv://` addresses. Use the `mongodb://`
address with the three hosts instead. Atlas shows it under Connect, Drivers, for an older driver version.

Emails are printed in the API terminal. Copy the confirmation link from there after registering.
To try the inbox, open it and use **Simulate a customer**. This exists in development only.
For AI agents, add an AI key to `.env` and restart the API.

## Checks

| Command             | What it does                                                                |
| ------------------- | --------------------------------------------------------------------------- |
| `npm run typecheck` | Type-checks every workspace                                                 |
| `npm run lint`      | ESLint with type-aware rules                                                |
| `npm test`          | API tests against a real, temporary MongoDB                                 |
| `npm run test:e2e`  | Browser tests, desktop and mobile. First: `npx playwright install chromium` |
| `npm run build`     | Production builds                                                           |

`npm run eval:ai -w @kasuwa/api -- [model ...]` asks real models 23 questions in English, Pidgin and Hausa.
`npm run eval:search -w @kasuwa/api` measures whether questions find the right document. Both need a key.
The first one uses
the keys in `.env` and costs a few US cents per model.

## Layout

- `apps/api`: Express API
- `apps/web`: Next.js marketing site and dashboard
- `packages/shared-types`: API types, roles and permissions
- `packages/validators`: Zod schemas used by both apps
- `docs`: [architecture](docs/architecture.md), [security](docs/security.md),
  [deployment](docs/deployment.md), [WhatsApp](docs/whatsapp.md),
  [online payments](docs/payments.md), [billing](docs/billing.md), [administration](docs/administration.md),
  [personal data](docs/privacy.md)
- Market: [validation](docs/product-validation.md), [research](docs/market-research.md),
  [competitors](docs/competitor-analysis.md), [interview guide](docs/customer-interview-guide.md),
  [pilot](docs/pilot-programme.md)
