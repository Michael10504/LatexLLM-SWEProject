/**
 * Per-project FIFO mutex. Pushes, version snapshots and restores
 * for one project run strictly one after another, in arrival order, so that
 * concurrent multi-user operations resolve deterministically (FR-10.5) and a
 * restore is never interleaved with a push (FR-08.5).
 * Reads (download, pull) are not locked; they use consistent DB transactions.
 */
export class ProjectLock {
  private readonly tails = new Map<string, Promise<unknown>>();

  public run<T>(projectId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(projectId) ?? Promise.resolve();
    const result = previous.then(task, task);
    const tail = result.catch(() => undefined);
    this.tails.set(projectId, tail);
    void tail.then(() => { if (this.tails.get(projectId) === tail) this.tails.delete(projectId); });
    return result;
  }
}

export const projectLock = new ProjectLock();
