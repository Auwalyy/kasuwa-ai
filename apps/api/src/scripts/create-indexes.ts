/** Release step: creates missing indexes. It never drops any. Run before deploying new code. */
import mongoose from 'mongoose';
import '../middleware/rate-limit.js';
import '../modules/agents/agent.model.js';
import '../modules/audit/audit.model.js';
import '../modules/auth/session.model.js';
import '../modules/auth/user-token.model.js';
import '../modules/businesses/business.model.js';
import '../modules/conversations/conversation.model.js';
import '../modules/customers/customer.model.js';
import '../modules/follow-ups/follow-up.model.js';
import '../modules/invitations/invitation.model.js';
import '../modules/knowledge/knowledge.model.js';
import '../modules/memberships/membership.model.js';
import '../modules/orders/order.model.js';
import '../modules/payments/payment.model.js';
import '../modules/products/product.model.js';
import '../modules/users/user.model.js';
import '../modules/whatsapp/connection.model.js';
import { loadEnv } from '../config/env.js';
import { createLogger } from '../config/logger.js';
import { connectDatabase, disconnectDatabase } from '../database/connection.js';

const env = loadEnv();
const logger = createLogger(env);
await connectDatabase(env);
for (const model of Object.values(mongoose.models)) {
  await model.createIndexes();
  logger.info({ model: model.modelName }, 'Indexes ready');
}
await disconnectDatabase();
