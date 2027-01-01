/**
 * Fills the database of `.env` with a made-up shop, see `demo-data.ts`. Other data is not touched.
 * Usage: npm run seed            adds the shop, or says that it is already there
 *        npm run seed -- --reset makes it new, with a new password
 */
import mongoose from 'mongoose';
import { createEmbedder } from '../src/ai/embedder.js';
import { agentOptions, createAiProviders } from '../src/ai/providers.js';
import { loadEnv } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../src/database/connection.js';
import { generateToken } from '../src/utils/crypto.js';
import { DEMO_PEOPLE, createDemo, hasDemo, removeDemo } from './demo-data.js';

const env = loadEnv();
if (env.NODE_ENV === 'production') {
  console.error('This is for development only. NODE_ENV is production.');
  process.exit(1);
}
const isReset = process.argv.includes('--reset');
try {
  await connectDatabase(env);
  console.log(`Database: ${mongoose.connection.name}`);
  // A transaction cannot wait for collections and indexes that are still being made.
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  if ((await hasDemo()) && !isReset) {
    console.log('The demo shop is already there. `npm run seed -- --reset` makes it new.');
  } else {
    if (isReset) await removeDemo();
    const password = generateToken().slice(0, 16);
    const counts = await createDemo({
      password,
      now: Date.now(),
      model: agentOptions(createAiProviders(env), env.AI_DEFAULT_MODEL, []).defaultModel,
      hasEmbedder: createEmbedder(env) !== null,
    });
    console.table(counts);
    console.log(`Sign in at ${env.WEB_ORIGIN}/login. The password is shown only now.`);
    for (const { email, role } of DEMO_PEOPLE) console.log(`  ${email} (${role})`);
    console.log(`  Password: ${password}`);
  }
} finally {
  await disconnectDatabase();
}
