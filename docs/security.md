# Security

## In place

- **Passwords:** argon2id. Sign-in does the same work for unknown accounts.
- **Sessions:** random tokens in `HttpOnly`, `SameSite=Lax` cookies (`__Host-` and `Secure` in
  production). Only hashes are stored. A password change or reset revokes all sessions.
- **Email confirmation needs the password as well as the link.** Otherwise someone could register
  another person's address and have them activate the account.
- **Account discovery:** registration, resend and reset answer the same for known and unknown addresses.
- **CSRF:** a token bound to the session, plus an Origin check that also covers sign-in.
- **Emailed links** carry their token in the URL fragment, which is never sent to servers.
- **Limits** on sign-in, email sending, token use, invitations and request size.
- **Roles:** admins cannot grant or manage roles at or above their own. A business always keeps an owner.
- **Two-step sign-in** with an authenticator app (TOTP) and ten recovery codes. Each code works once. After 10 wrong ones, the
  account accepts none for up to an hour, and only someone with the password can cause that. The secret is encrypted. A
  password reset does not turn it off.
- **Sign-in activity:** people see sign-ins, failures and changes of the last 180 days, and get an email about changes.
- **Data:** exports and deletions need the password again. See [personal data](privacy.md).
- **Live connections** need a signed ticket and the right origin, and carry no message content.
- **Logs** leave out bodies, cookies and tokens. Clients get a request ID instead of error details.

## AI agents

- Customer messages, names and tool results are treated as untrusted. The limits are in code, not only in the
  prompt: a model cannot reach another customer or business, or a tool that the owner did not allow.
- A reply that says a payment arrived is blocked unless the records show a paid order. **This check looks for known
  phrases** in English, Pidgin and Hausa, so unusual wording can pass. The team should check the order itself.
- Replies that repeat the internal rules are blocked. Prices in replies are not checked against the catalogue.
- **What providers receive:** recent messages, the customer's name, location and orders, business details and owner
  instructions. Phone numbers, email addresses and private notes are left out, unless someone wrote them in a message.
- **Gemini needs a project with billing.** On the free tier, Google may use the content and people may read it.
  Production refuses to start with a Gemini key unless `GEMINI_PAID_TIER=true`. This setting is a statement by you.
  The API cannot check it.
- Claude Opus 5.6 requires that Anthropic keeps data for 30 days.
- Customers are not told automatically that they talk to an AI. The agent says so when asked. Decide with legal advice
  whether a notice is needed.

## WhatsApp

- Tokens, app secrets and verify tokens are encrypted with AES-256-GCM, bound to their business and field. The key is
  `ENCRYPTION_KEY`, outside the database. The API never returns a token or an app secret.
- Every webhook must carry Meta's signature, made with the app secret of that business. Requests for other accounts or
  numbers are ignored. A number can belong to one business only.
- Received files pass through the API without being stored or scanned. Only pictures, sound and video open in the browser.
  Everything else is a download, and the team should treat it like any attachment from a stranger.
- The access token is sent only to Meta's own addresses.

## Online payments

- Only the provider's answer to our own question confirms a payment. See [Online payments](payments.md).
- Secret keys are encrypted like the WhatsApp credentials, never returned by the API, and sent only to the provider.
  Only owners can connect, replace or disconnect an account. Each change is in the audit log.
- Webhooks need a valid signature (Paystack) or the secret hash (Flutterwave). Even then, only the reference is used.
- Payment links contain a random token of 256 bits. Whoever has the link sees the business, order number and amount,
  but no name, address or products.
- Card details are entered at the provider only.

## Billing and administration

- Prices come from the plan on the server. A plan starts only after Paystack confirmed the amount, currency and mode, or
  after an admin recorded a payment with a reason.
- Limits are enforced on the server. Changing a request in the browser has no effect.
- Staff access can only be given on the server, ends after 12 hours, and is invisible to everyone else.
- Staff cannot see customers, messages or orders. Technical details need the consent of the business, for a limited time.
- Every change by staff needs a reason and is recorded, for the business as well.

## Automations

- Only owners, admins and managers can change them, and each change is in the audit log.
- They can write only to customers who wrote first. WhatsApp's 24-hour rule applies, and afterwards only approved templates.
- Customers stop automatic messages with STOP, UNSUBSCRIBE or DAINA, and allow them again with START.
- They cannot record payments, refund, cancel orders or run code. Names and other values are inserted as plain text.
- Stopping messages is not yet a record of consent for marketing.

## Knowledge base

- Files are accepted from members with permission only, up to 5 MB, and the content must match the file name.
- They are read in a separate thread without access to the environment, with limits on time, memory, pages and
  unpacked size. The memory limit does not cover everything a PDF can allocate, so give the container a memory limit.
- There is no malware scanner. Files are not stored, opened or passed on, only their text is.
- Every search is limited to one business and to the sources chosen for the agent. A customer can learn anything that
  is in those sources.
- Text in documents is treated as information, not as instructions. In a live test, the default model ignored a document
  that told it to offer 50% off. This depends on the model, but no document can give an agent more access.

## Known gaps

- Scripts are allowed inline by the content security policy, because Next.js static pages need it.
- IP-based limits depend on `TRUST_PROXY_HOPS`. See [deployment](deployment.md).
- Two-step sign-in is required for staff only. There is no check against leaked passwords.
- A sign-in that began in the same moment in which two-step sign-in is turned on can stay open.
- No privacy notice, no terms, and no legal review. See [personal data](privacy.md).
- No independent security review has taken place.
