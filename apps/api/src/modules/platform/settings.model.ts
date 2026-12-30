import type { ClientSession } from 'mongoose';
import { Schema, model, type InferSchemaType } from 'mongoose';

/** The one document with settings for the whole platform. Administrators change it. */
const settingsSchema = new Schema(
  {
    _id: { type: String, default: 'settings' },
    /** While false, no business is limited or asked for money. */
    charging: { type: Boolean, default: false },
    /** Set once. Businesses that were there before get their trial from this moment. */
    chargingSince: { type: Date, default: null },
    trialDays: { type: Number, default: 14 },
    graceDays: { type: Number, default: 7 },
    trialPlanId: { type: Schema.Types.ObjectId, ref: 'Plan', default: null },
    registrationOpen: { type: Boolean, default: true },
    aiPaused: { type: Boolean, default: false },
    disabledModels: { type: [String], default: [] },
    contactEmail: { type: String, default: null },
    lastInvoiceNumber: { type: Number, default: 0 },
  },
  { timestamps: true },
);
export type PlatformSettings = InferSchemaType<typeof settingsSchema>;
export const PlatformSettingsModel = model('PlatformSettings', settingsSchema);

export const getSettings = async (session: ClientSession | null = null) =>
  (await PlatformSettingsModel.findById('settings').session(session).lean()) ??
  new PlatformSettingsModel().toObject();
