import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const connectionSchema = new Schema(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true, immutable: true },
    /** WhatsApp Business Account. */
    wabaId: { type: String, required: true },
    phoneNumberId: { type: String, required: true },
    displayPhoneNumber: { type: String, required: true },
    verifiedName: { type: String, default: null },
    qualityRating: { type: String, default: null },
    numberStatus: { type: String, default: null },
    /** Encrypted, see `SecretBox`. */
    accessToken: { type: String, required: true },
    appSecret: { type: String, required: true },
    verifyToken: { type: String, required: true },
    /** When Meta confirmed the webhook address. Before that, nothing can arrive. */
    webhookVerifiedAt: { type: Date, default: null },
    /** Latest request with a valid signature. */
    lastWebhookAt: { type: Date, default: null },
    error: { type: String, default: null },
  },
  { timestamps: true },
);
connectionSchema.plugin(tenantScoped);
connectionSchema.index({ businessId: 1 }, { unique: true });
// Messages of one number must never reach two businesses.
connectionSchema.index({ phoneNumberId: 1 }, { unique: true });

export type WhatsAppConnection = InferSchemaType<typeof connectionSchema> & {
  _id: Types.ObjectId;
};
export const WhatsAppConnectionModel = model('WhatsAppConnection', connectionSchema);
