import type { AuditLogDto, Page } from '@kasuwa/shared-types';
import type { PageQuery } from '@kasuwa/validators';
import type { ClientSession, Types } from 'mongoose';
import type { UserDocument } from '../users/user.model.js';
import { AuditLogModel } from './audit.model.js';

export type AuditAction =
  | 'business.created'
  | 'business.updated'
  | 'business.onboarding_completed'
  | 'business.exported'
  | 'business.deletion_planned'
  | 'business.deletion_cancelled'
  | 'business.retention_changed'
  | 'invitation.created'
  | 'invitation.revoked'
  | 'invitation.accepted'
  | 'member.role_changed'
  | 'member.removed'
  | 'member.left'
  | 'customer.deleted'
  | 'customers.exported'
  | 'customers.imported'
  | 'product.created'
  | 'product.updated'
  | 'product.archived'
  | 'product.restored'
  | 'order.payment_recorded'
  | 'order.refund_recorded'
  | 'order.cancelled'
  | 'agent.created'
  | 'agent.updated'
  | 'agent.activated'
  | 'agent.paused'
  | 'agent.action_approved'
  | 'agent.action_rejected'
  | 'knowledge.created'
  | 'knowledge.updated'
  | 'knowledge.deleted'
  | 'whatsapp.connected'
  | 'whatsapp.registered'
  | 'whatsapp.disconnected'
  | 'payment_account.connected'
  | 'payment_account.updated'
  | 'payment_account.disconnected'
  | 'payment.problem_resolved'
  | 'order.returned'
  | 'order.delivery_fee_changed'
  | 'automation.created'
  | 'automation.updated'
  | 'automation.activated'
  | 'automation.paused'
  | 'automation.deleted'
  | 'billing.checkout_started'
  | 'billing.cancelled'
  | 'billing.resumed'
  | 'billing.changed_by_platform'
  | 'support.access_granted'
  | 'support.access_ended'
  | 'support.viewed'
  | 'support.suspended'
  | 'support.reactivated';

interface AuditEntry {
  businessId: Types.ObjectId;
  actor: UserDocument;
  action: AuditAction;
  targetType:
    | 'business'
    | 'invitation'
    | 'membership'
    | 'customer'
    | 'product'
    | 'order'
    | 'agent'
    | 'agent_action'
    | 'knowledge_source'
    | 'whatsapp_connection'
    | 'payment_account'
    | 'automation'
    | 'invoice';
  targetId: Types.ObjectId | null;
  metadata?: Record<string, unknown>;
}

/** The session is required, so an audited change and its record are committed together. */
export async function recordAudit(session: ClientSession, { actor, ...entry }: AuditEntry) {
  await AuditLogModel.create([{ ...entry, actorId: actor._id, actorName: actor.name }], {
    session,
  });
}

export async function listAuditLogs(
  businessId: Types.ObjectId,
  { cursor, limit }: PageQuery,
): Promise<Page<AuditLogDto>> {
  const rows = await AuditLogModel.find({ businessId, ...(cursor && { _id: { $lt: cursor } }) })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  const items = rows.slice(0, limit);
  return {
    items: items.map((row) => ({
      id: row._id.toString(),
      action: row.action,
      actorName: row.actorName,
      targetType: row.targetType,
      targetId: row.targetId?.toString() ?? null,
      metadata: (row.metadata ?? {}) as Record<string, unknown>,
      createdAt: row.createdAt.toISOString(),
    })),
    nextCursor: rows.length > limit ? (items.at(-1)?._id.toString() ?? null) : null,
  };
}
