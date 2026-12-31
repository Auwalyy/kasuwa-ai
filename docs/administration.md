# Administration

The area at `/admin` is for the people who run KASUWA AI, not for businesses. Everyone else gets "not found".

## Giving access

Access is given on the server only. There is no way to do it in the app, so a stolen admin account cannot create more.

1. The person registers and confirms their email address.
2. Run `npm run platform:access -- person@example.com admin` on a development machine, or
   `node apps/api/dist/scripts/platform-access.js person@example.com admin` with the production variables set.
3. The person signs in again. `support` instead of `admin` gives read access, and `none` takes access away.

Staff have to sign in again after 12 hours. The first visit asks them to set up two-step sign-in with an app on their
phone. Without it, the area stays closed. This needs `ENCRYPTION_KEY` on the server. Keep the number of admins small.

## Someone lost their phone

A recovery code replaces it once. If those are lost as well, make sure that it is really this person, for example in a call to a
number you already know. Then run the same command with `reset-two-factor` instead of a role. It works for staff and for
businesses, signs the person out everywhere, and is recorded.

## What each role can do

| Area                                       | Support | Admin              |
| ------------------------------------------ | ------- | ------------------ |
| Overview, health, businesses, users        | See     | See                |
| Technical details of a business            | See\*   | See\*              |
| Suspend a business, disable an account     | No      | Yes                |
| Give paid time, extend a trial, decide     | No      | Yes                |
| Plans, charging, registration, AI switches | See     | Change             |
| Customers, messages, orders of a business  | No      | No                 |
| Staff accounts                             | No      | Only on the server |

\* Only while the business allows it. Its owner can do so for a limited time under Settings. The details are technical: which
work failed, when, and the reason. They contain no messages and no customers.

## What is recorded

Every change needs a reason. It is stored in the audit trail of the platform, which the app never changes or deletes. Changes that
affect a business are also in that business's own activity log, with the name of the person.

## In an emergency

- **An AI model misbehaves:** Settings, switch off the model, or pause all agents. Customers then wait for the team.
- **A business abuses the service:** open it and suspend it. Its data stays, and it can be reactivated.
- **An account was stolen:** Users, disable it. Its sessions end at once.
- **Too many sign-ups:** Settings, close registration. Invited people can still join.
