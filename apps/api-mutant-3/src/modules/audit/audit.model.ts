import { Schema, model } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const auditLogSchema = new Schema(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true, immutable: true },
    action: { type: String, required: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** Copied so that the trail stays readable after a user is deleted or renamed. */
    actorName: { type: String, required: true },
    targetType: { type: String, required: true },
    targetId: { type: Schema.Types.ObjectId, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false },
);
auditLogSchema.plugin(tenantScoped);
auditLogSchema.index({ businessId: 1, _id: -1 });

auditLogSchema.pre(
  ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne'],
  { query: true, document: false },
  () => {
    throw new Error('Audit logs are append-only');
  },
);

export const AuditLogModel = model('AuditLog', auditLogSchema);
