import { createTaskSchema, taskQuerySchema } from '@kasuwa/validators';
import type { ApiRouter } from '../../http/route.js';
import { createTask, listTasks, setTaskStatus } from './task.service.js';

export function taskRoutes(api: ApiRouter) {
  const base = '/businesses/:businessId/tasks' as const;
  api.tenant(
    'get',
    base,
    'tasks:manage',
    { summary: 'List tasks, newest first', query: taskQuerySchema },
    ({ auth, tenant, query }) => listTasks(tenant, auth.user, query),
  );
  api.tenant(
    'post',
    base,
    'tasks:manage',
    { summary: 'Add a task', body: createTaskSchema, status: 201 },
    ({ auth, tenant, body }) => createTask(tenant, auth.user, body),
  );
  for (const [action, status] of [
    ['done', 'done'],
    ['reopen', 'open'],
  ] as const) {
    api.tenant(
      'post',
      `${base}/:taskId/${action}`,
      'tasks:manage',
      { summary: `Mark a task as ${status}` },
      ({ tenant, id }) => setTaskStatus(tenant, id('taskId'), status),
    );
  }
}
