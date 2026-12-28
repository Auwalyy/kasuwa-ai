import type { Logger } from 'pino';

/**
 * Runs work after the response without losing errors, and lets shutdown wait for it.
 * In-process only: work is lost if the process is killed. Use it for work the user can retry,
 * such as resending an email. Durable jobs belong in a queue.
 */
export class BackgroundTasks {
  private readonly pending = new Set<Promise<void>>();

  constructor(private readonly logger: Logger) {}

  run(name: string, task: () => Promise<unknown>): void {
    const promise: Promise<void> = task()
      .then(() => undefined)
      .catch((err: unknown) => this.logger.error({ err, task: name }, 'Background task failed'))
      .finally(() => this.pending.delete(promise));
    this.pending.add(promise);
  }

  async drain(): Promise<void> {
    while (this.pending.size > 0) await Promise.all(this.pending);
  }
}
