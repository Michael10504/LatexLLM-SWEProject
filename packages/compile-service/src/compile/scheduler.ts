/**
 * Step 3: a tiny slot scheduler for compile jobs.
 *
 *  - at most `max` jobs run at once (default 2 = the container CPU limit),
 *  - 'user' jobs (the Compile button) are started before 'shadow' jobs (validateProposedPatch),
 *  - shadow jobs can never take the last slot, so the user's compile never waits for a shadow run,
 *  - the waiting line is bounded (QueueFullError) so a runaway caller cannot pile up work.
 */
export type JobKind = 'user' | 'shadow';

export class QueueFullError extends Error {
  constructor(max: number) {
    super(`Too many builds are waiting (limit ${max}). Try again in a moment.`);
    this.name = 'QueueFullError';
  }
}

export class AbortedError extends Error {
  constructor() {
    super('Job was stopped before it started.');
    this.name = 'AbortedError';
  }
}

interface Waiter {
  kind: JobKind;
  seq: number;
  start: () => void;
  fail: (e: Error) => void;
  detach: () => void;
}

export class Scheduler {
  private readonly queue: Waiter[] = [];
  private readonly running: Record<JobKind, number> = { user: 0, shadow: 0 };
  private seq = 0;

  constructor(
    private readonly max = 2,
    private readonly maxShadow = Math.max(1, max - 1),
    private readonly maxQueue = 20,
  ) {
    if (max < 1) throw new Error('Scheduler needs at least one slot');
  }

  /** Jobs running right now (all kinds). */
  get active(): number {
    return this.running.user + this.running.shadow;
  }

  /** Jobs waiting for a slot. */
  get waiting(): number {
    return this.queue.length;
  }

  /**
   * Resolves with a release function once a slot is free. Rejects with AbortedError if `signal` fires first,
   * or QueueFullError if too many jobs are already waiting. release() is idempotent.
   */
  acquire(kind: JobKind, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(new AbortedError());
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        this.remove(waiter);
        reject(new AbortedError());
      };
      const waiter: Waiter = {
        kind,
        seq: ++this.seq,
        start: () => {
          signal?.removeEventListener('abort', onAbort);
          this.running[kind]++;
          let released = false;
          resolve(() => {
            if (released) return;
            released = true;
            this.running[kind]--;
            this.pump();
          });
        },
        fail: (e) => {
          signal?.removeEventListener('abort', onAbort);
          reject(e);
        },
        detach: () => signal?.removeEventListener('abort', onAbort),
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.queue.push(waiter);
      this.pump();
      if (this.queue.includes(waiter) && this.queue.length > this.maxQueue) {
        this.remove(waiter);
        waiter.fail(new QueueFullError(this.maxQueue));
      }
    });
  }

  private canStart(kind: JobKind): boolean {
    if (this.active >= this.max) return false;
    return kind === 'user' || this.running.shadow < this.maxShadow;
  }

  private pump(): void {
    // user jobs first, then first come first served
    const order = [...this.queue].sort((a, b) => (a.kind === b.kind ? a.seq - b.seq : a.kind === 'user' ? -1 : 1));
    for (const w of order) {
      if (!this.canStart(w.kind)) continue;
      this.remove(w);
      w.start();
    }
  }

  private remove(w: Waiter): void {
    const i = this.queue.indexOf(w);
    if (i >= 0) this.queue.splice(i, 1);
  }
}
