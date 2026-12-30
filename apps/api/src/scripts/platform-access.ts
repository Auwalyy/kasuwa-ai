/**
 * Gives a person access to the administration, or takes it away. This is the only way to do so.
 * `reset-two-factor` is for anyone who lost both their phone and their recovery codes. First make sure
 * that it is really this person who asks, for example in a call to a number you already know.
 * Usage: npm run platform:access -- person@example.com admin|support|none|reset-two-factor
 */
import { PLATFORM_ROLES } from '@kasuwa/shared-types';
import { loadEnv } from '../config/env.js';
import { connectDatabase, disconnectDatabase, withTransaction } from '../database/connection.js';
import { SessionModel } from '../modules/auth/session.model.js';
import { NO_TWO_FACTOR } from '../modules/account/two-factor.service.js';
import { recordPlatformAudit } from '../modules/platform/platform.model.js';
import { UserModel } from '../modules/users/user.model.js';

const [email = '', wanted = ''] = process.argv.slice(2);
const isReset = wanted === 'reset-two-factor';
const role = PLATFORM_ROLES.find((r) => r === wanted) ?? null;
if (!email.includes('@') || (!role && !isReset && wanted !== 'none')) {
  console.error(
    'Usage: npm run platform:access -- person@example.com admin|support|none|reset-two-factor',
  );
  process.exit(1);
}
await connectDatabase(loadEnv());
await withTransaction(async (session) => {
  const user = await UserModel.findOneAndUpdate(
    { email: email.toLowerCase(), emailVerifiedAt: { $ne: null } },
    isReset ? NO_TWO_FACTOR : { platformRole: role },
    { session },
  );
  if (!user) throw new Error('There is no confirmed account with this address');
  // The person has to sign in again, so an open session gains nothing.
  await SessionModel.deleteMany({ userId: user._id }, { session });
  await recordPlatformAudit(
    session,
    null,
    isReset ? 'user.two_factor_reset' : 'staff.changed',
    { _id: user._id, name: user.email },
    isReset ? {} : { metadata: { from: user.platformRole ?? null, to: role } },
  );
});
await disconnectDatabase();
console.log(`Done: ${wanted}. The person has to sign in again.`);
