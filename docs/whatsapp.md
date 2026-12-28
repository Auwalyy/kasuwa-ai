# WhatsApp

KASUWA AI uses Meta's official WhatsApp Business Platform (Cloud API). **No real number has been connected yet.** The
code follows Meta's documentation of December 2026 and is tested with imitated answers only.

## On the server

- Set `ENCRYPTION_KEY`: 32 random bytes in base64. `npm run setup` creates one for development. Without it, WhatsApp and
  online payments are switched off. If it is lost or changed, every business has to connect again.
- `WEB_ORIGIN` must be a public HTTPS address. Meta sends messages to `WEB_ORIGIN/api/v1/webhooks/whatsapp/<connection>`,
  and the web app passes them on to the API. `localhost` cannot receive anything from Meta.

## For each business

Every business connects its own Meta app. This works without approval of KASUWA AI as a Meta partner.

1. Create a business portfolio in Meta Business Suite and start **business verification**. It depends on Meta's review of
   company documents. Meta limits what unverified businesses can send.
2. Create an app at developers.facebook.com, add WhatsApp, and connect it to the portfolio.
3. Add a phone number. It must not be in use in the WhatsApp or WhatsApp Business app.
4. Create a system user with access to the app and the WhatsApp account. Generate a permanent token with
   `business_management`, `whatsapp_business_management` and `whatsapp_business_messaging`.
5. Switch the app to **Live** mode. Before that, Meta holds back some webhooks.
6. In KASUWA AI, open **Integrations** as an owner or admin. Enter the WhatsApp Business Account ID, the phone number ID,
   the token and the app secret. They are checked with Meta before they are stored.
7. Copy the callback URL and the verify token into the WhatsApp configuration of the app, and subscribe to `messages`.
   The state changes to **Connected** when Meta has confirmed the address.
8. If the number is not reported as connected, register it with a six-digit PIN. Meta allows only a few attempts.
9. Activate an agent for WhatsApp, or answer from the inbox.

Meta charges the business directly for messages. Check the current prices before launch.

## Meta's rules, and what the code does

| Rule                                                             | In KASUWA AI                                                                               |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Free replies only within 24 hours of the customer's last message | Refused by the API for the team and agents. The inbox offers templates instead             |
| Afterwards only approved templates                               | Approved `UTILITY` templates with variables in the text                                    |
| Marketing needs the customer's consent                           | Marketing templates are not offered, because consent is not recorded yet                   |
| Automation needs a clear way to a person                         | Agents hand over on request, and the team can take over at any time                        |
| No general-purpose assistants as the main function               | Agents only serve the customers of a business. **Meta alone decides what complies**        |
| Message content must not be used to train AI models              | Not done here. Use paid provider plans whose terms exclude it. See [security](security.md) |

Owners remain responsible for having permission to message people. Get legal advice on these rules before launch.

## Limits

- One number per business. Text, templates and received files work. Sending files does not.
- A conversation starts when a customer writes. The team cannot message a new person first.
- Received files are fetched from Meta when someone opens them and are not stored, so they disappear when Meta deletes
  them. They are not scanned for malware.
- Agents cannot see pictures or hear voice notes. They say so and ask the customer to write.
- Someone who hides their phone number is identified by the ID that Meta assigns.

## Later: connecting without a Meta app

With Embedded Signup, a business would connect in a few clicks. KASUWA AI first has to become a Meta Tech Provider, which
needs its own business verification and app review with advanced access to both WhatsApp permissions.

## Problems

| What you see                    | Cause                                                                                     |
| ------------------------------- | ----------------------------------------------------------------------------------------- |
| Stays "Waiting for the webhook" | The address or verify token is not entered in the Meta app, or `WEB_ORIGIN` is not public |
| "Wrong signature"               | The app secret belongs to another app. Connect again with the right one                   |
| Token no longer accepted        | It expired, was revoked or lacks a permission. Use a permanent token of a system user     |
| Connected, but nothing arrives  | The `messages` field is not subscribed, or the app is not Live                            |
