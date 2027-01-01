# Deployment

Nothing has been deployed yet. These steps follow from the code and are untested on real hosting.

## Website on Vercel, API on Render

`render.yaml` and `apps/web/vercel.json` hold the settings. Use a database of its own, such as `kasuwa_prod`, never the
development database with its demo accounts.

1. **Email:** get an SMTP account, and its address as `smtps://user:password@host:465`. Special characters in the
   user name or password have to be URL-encoded.
2. **Atlas:** create a database user that can only read and write `kasuwa_prod`. Look up the region of the cluster.
3. **Render:** if the region is not Frankfurt, first change `region` in `render.yaml`. Then choose New, Blueprint, and
   this repository. Enter `MONGODB_URI` (ending in `/kasuwa_prod`), `EMAIL_FROM`, `SMTP_URL`, and for now
   `https://example.com` as `WEB_ORIGIN`.
4. **Atlas again:** allow the outbound addresses that Render shows for the service under Connect, Outbound. The first
   deployment fails until this is done. Then deploy again and open `/ready` at the address of the service.
5. **Vercel:** import the repository with `apps/web` as Root Directory. Set `API_URL` and `NEXT_PUBLIC_REALTIME_URL`,
   both to the address of the Render service, and deploy.
6. **Render:** change `WEB_ORIGIN` to the address of the website. Only this address can sign in, so preview deployments
   of Vercel cannot.
7. Copy `ENCRYPTION_KEY` from Render to a safe place.
8. Register, and compare the address under Settings with your own, see Client addresses below.

Add AI keys later. The API does not start with a Gemini key unless `GEMINI_PAID_TIER=true`.
Vercel allows commercial use only on a paid plan.

### Testing on Render's free plan

Only for trying it out. The service sleeps after 15 minutes without visitors, and then no automations, follow-ups or
AI replies run. Create it as a Web Service by hand, because `render.yaml` asks for the paid plan.

- The ports 25, 465 and 587 are blocked. Use an email provider that also accepts port 2525:
  `smtp://user:password@host:2525?requireTLS=true`. Gmail does not.
- There is no Pre-Deploy Command, so the Start Command does that work:
  `npm run db:indexes -w @kasuwa/api && exec node apps/api/dist/server.js`

## API on any host

1. Create a MongoDB Atlas cluster (a replica set by default) and a database user limited to one database.
2. Set the variables from `.env.example`. In production the API refuses to start unless `WEB_ORIGIN`
   uses HTTPS and `EMAIL_PROVIDER=smtp`. Keep `SESSION_SECRET`, `MONGODB_URI` and `SMTP_URL` in a
   secret manager.
3. Build with `npm ci && npm run build:packages && npm run build:api`. The API build does not check types, to fit on
   small servers. Run `npm run typecheck` before each push.
4. Make a backup, then run `npm run db:indexes -w @kasuwa/api` before each release. It brings the data of earlier versions
   up to date, creates the indexes and adds missing plans. It never changes a plan that exists. Neither happens automatically in production, and uniqueness rules depend on
   the indexes. Stop the old version first if a release changes orders or payments.
5. Start with `npm run start -w @kasuwa/api`. Use `/health` for liveness and `/ready` for readiness.

On Cloud Run, keep the CPU allocated outside requests and at least one instance running, because emails and AI replies
are prepared after the response, and a timer resumes interrupted AI work.

For AI agents, set at least one provider key as a secret. With Gemini, use a project with billing and set
`GEMINI_PAID_TIER=true`. Also set a spending limit at the provider: `AI_MONTHLY_BUDGET_USD` applies per business, and
answers already in progress can exceed it slightly.

For two-step sign-in, WhatsApp and online payments, set `ENCRYPTION_KEY` (32 random bytes in base64) as a secret and keep a safe copy. If it is lost, people need their
recovery codes to sign in, and every
business has to connect WhatsApp and its payment accounts again. Meta, Paystack and Flutterwave reach the API through the web app, so `WEB_ORIGIN` must pass
`/api/v1/webhooks/` on with its body unchanged. See [WhatsApp](whatsapp.md) and
[online payments](payments.md).

To charge for the service, follow [billing](billing.md). `BILLING_PAYSTACK_SECRET_KEY` is a secret. Give the first admin access
as described in [administration](administration.md).

Links to payment pages contain a secret token. Keep the paths under `/pay/` out of the access logs of the web host, or
limit who can read them. The API's own log hides the token.

## Web

Build with `API_URL` set to the API's address. It is compiled into the build, so changing it needs a
new build.

On Vercel, a build without these addresses fails on purpose.

Set `NEXT_PUBLIC_REALTIME_URL` in the same way, to the public HTTPS address of the API. It is also added to
the content security policy.

Live updates need one API instance, or a Socket.IO adapter. On Cloud Run, raise the request timeout above
15 minutes, because it also limits WebSocket connections.

## Client addresses

`TRUST_PROXY_HOPS` must equal the number of proxies in front of the API. Too high lets clients forge
their address and avoid limits. Too low makes all visitors share one limit. After deploying, open
Settings, compare the address in `GET /api/v1/account/sessions` with your own, and adjust.

The API must be reachable directly for live updates, so a caller can skip the web proxy and forge an address.
Before launch, put a proxy or load balancer that overwrites the forwarding headers in front of the API.

## Recovery

Not set up. Before launch, enable Atlas continuous backup and rehearse a restore.
