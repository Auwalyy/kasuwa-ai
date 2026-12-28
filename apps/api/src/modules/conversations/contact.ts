import type { Channel } from '@kasuwa/shared-types';
import type { Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import { isDuplicateKeyError } from '../../database/connection.js';
import { CustomerModel } from '../customers/customer.model.js';
import { ConversationModel } from './conversation.model.js';

/** Follows a customer whose address in a channel changed, as reported by the provider. */
export async function updateContact(
  { logger, realtime }: AppContext,
  businessId: Types.ObjectId,
  channel: Channel,
  previousId: string,
  { id, phone }: { id: string; phone: string | null },
): Promise<void> {
  try {
    const conversation = await ConversationModel.findOneAndUpdate(
      { businessId, channel, contactId: previousId },
      { contactId: id },
    ).lean();
    if (!conversation) return;
    if (phone) {
      await CustomerModel.updateOne({ businessId, _id: conversation.customerId }, { phone });
    }
    realtime.conversationChanged(businessId, conversation._id);
  } catch (err) {
    // The new address or number already belongs to another record. Merging needs a person.
    if (!isDuplicateKeyError(err)) throw err;
    logger.warn({ channel }, 'A changed contact already exists');
  }
}
