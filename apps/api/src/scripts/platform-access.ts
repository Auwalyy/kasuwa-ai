/**
 * Gives a person access to the administration, or takes it away. This is the only way to do so.
 * Usage: npm run platform:access -- person@example.com admin|support|none
 */
import { PLATFORM_ROLES } from '@kasuwa/shared-types';
import { loadEnv } from '../config/env.js';
import { connectDatabase, disconnectDatabase, withTransaction } from '../database/connection.js';
import { SessionModel } from '../modules/auth/session.model.js';
import { recordPlatformAudit } from '../modules/platform/platform.model.js';
import { UserModel } from '../modules/users/user.model.js';

const [email = '', wanted = ''] = process.argv.slice(2);
const role = PLATFORM_ROLES.find((r) => r === wanted) ?? null;
if (!email.includes('@') || (!role && wanted !== 'none')) {
  console.error('Usage: npm run platform:access -- person@example.com admin|support|none');
  process.exit(1);
}
await connectDatabase(loadEnv());
await withTransaction(async (session) => {
  const user = await UserModel.findOneAndUpdate(
    { email: email.toLowerCase(), emailVerifiedAt: { $ne: null } },
    { platformRole: role },
    { session },
  );
  if (!user) throw new Error('There is no confirmed account with this address');
  // The person has to sign in again, so an open session gains nothing.
  await SessionModel.deleteMany({ userId: user._id }, { session });
  await recordPlatformAudit(
    session,
    null,
    'staff.changed',
    { _id: user._id, name: user.email },
    { metadata: { from: user.platformRole ?? null, to: role } },
  );
});
await disconnectDatabase();
console.log(`Done. Access: ${role ?? 'none'}. The person has to sign in again.`);
