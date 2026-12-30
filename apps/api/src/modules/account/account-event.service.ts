import type { AccountEvent, AccountEventDto } from '@kasuwa/shared-types';
import type { Request } from 'express';
import type { ClientSession, Types } from 'mongoose';
import { AccountEventModel } from './account-event.model.js';

export async function recordAccountEvent(
  userId: Types.ObjectId,
  action: AccountEvent,
  req: Request,
  session: ClientSession | null = null,
): Promise<void> {
  const userAgent = req.get('user-agent')?.slice(0, 300) ?? null;
  await AccountEventModel.create([{ userId, action, ip: req.ip ?? null, userAgent }], { session });
}

export async function listAccountEvents(userId: Types.ObjectId): Promise<AccountEventDto[]> {
  const events = await AccountEventModel.find({ userId }).sort({ _id: -1 }).limit(30).lean();
  return events.map((e) => ({
    id: e._id.toString(),
    action: e.action,
    ip: e.ip ?? null,
    userAgent: e.userAgent ?? null,
    createdAt: e.createdAt.toISOString(),
  }));
}
