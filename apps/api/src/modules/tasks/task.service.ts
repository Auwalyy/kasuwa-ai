import type { Page, TaskDto } from '@kasuwa/shared-types';
import type { CreateTaskInput, TaskQuery } from '@kasuwa/validators';
import type { TenantContext } from '../../middleware/request-types.js';
import { AppError, notFound } from '../../utils/errors.js';
import { toPage } from '../../utils/query.js';
import { MembershipModel } from '../memberships/membership.model.js';
import { UserModel, type UserDocument } from '../users/user.model.js';
import { TaskModel, type Task } from './task.model.js';

async function toDtos(tasks: Task[]): Promise<(task: Task) => TaskDto> {
  const users = await UserModel.find({ _id: { $in: tasks.flatMap((t) => t.assigneeId ?? []) } })
    .select('name')
    .lean();
  const names = new Map(users.map((u) => [u._id.toString(), u.name]));
  return (t) => {
    const assigneeId = t.assigneeId?.toString();
    return {
      id: t._id.toString(),
      title: t.title,
      status: t.status,
      dueAt: t.dueAt?.toISOString() ?? null,
      assignee: assigneeId ? { id: assigneeId, name: names.get(assigneeId) ?? 'Unknown' } : null,
      createdByName: t.createdByName,
      customerId: t.customerId?.toString() ?? null,
      conversationId: t.conversationId?.toString() ?? null,
      orderId: t.orderId?.toString() ?? null,
      productId: t.productId?.toString() ?? null,
      createdAt: t.createdAt.toISOString(),
    };
  };
}

export async function listTasks(
  { businessId }: TenantContext,
  user: UserDocument,
  { cursor, limit, status, mine }: TaskQuery,
): Promise<Page<TaskDto>> {
  const rows = await TaskModel.find({
    businessId,
    status,
    ...(mine && { assigneeId: user._id }),
    ...(cursor && { _id: { $lt: cursor } }),
  })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  return toPage(rows, limit, await toDtos(rows));
}

export async function createTask(
  { businessId }: TenantContext,
  actor: UserDocument,
  { title, dueAt, assigneeId }: CreateTaskInput,
): Promise<TaskDto> {
  if (assigneeId && !(await MembershipModel.exists({ businessId, userId: assigneeId }))) {
    const message = 'This person is not in the team';
    throw new AppError(400, 'VALIDATION_ERROR', message, [{ path: 'assigneeId', message }]);
  }
  const task = await TaskModel.create({
    businessId,
    title,
    dueAt,
    assigneeId,
    createdByName: actor.name,
  });
  const row = task.toObject() as Task;
  return (await toDtos([row]))(row);
}

export async function setTaskStatus(
  { businessId }: TenantContext,
  id: string,
  status: Task['status'],
): Promise<TaskDto> {
  const row = await TaskModel.findOneAndUpdate(
    { businessId, _id: id },
    { status },
    { returnDocument: 'after' },
  ).lean();
  if (!row) throw notFound('Task');
  return (await toDtos([row]))(row);
}
