import { AbortedError, QueueFullError, Scheduler } from '../../src/compile/scheduler';

const tick = () => new Promise((r) => setImmediate(r));

describe('Scheduler (Step 3)', () => {
  it('runs up to `max` jobs at once and queues the rest in order', async () => {
    const s = new Scheduler(2);
    const order: string[] = [];
    const a = await s.acquire('user');
    const b = await s.acquire('user');
    const c = s.acquire('user').then((r) => (order.push('c'), r));
    const d = s.acquire('user').then((r) => (order.push('d'), r));
    await tick();
    expect(s.active).toBe(2);
    expect(s.waiting).toBe(2);
    a();
    const rc = await c;
    expect(order).toEqual(['c']);
    b();
    const rd = await d;
    expect(order).toEqual(['c', 'd']);
    rc();
    rd();
    expect(s.active).toBe(0);
  });

  it('start order: user jobs before shadow jobs, first come first served inside a kind', async () => {
    const s = new Scheduler(1, 1);
    const hold = await s.acquire('user');
    const order: string[] = [];
    const sh1 = s.acquire('shadow').then((r) => (order.push('shadow1'), r()));
    const u1 = s.acquire('user').then((r) => (order.push('user1'), r()));
    const sh2 = s.acquire('shadow').then((r) => (order.push('shadow2'), r()));
    const u2 = s.acquire('user').then((r) => (order.push('user2'), r()));
    hold();
    await Promise.all([sh1, u1, sh2, u2]);
    expect(order).toEqual(['user1', 'user2', 'shadow1', 'shadow2']);
  });

  it('shadow jobs can never take the last slot (default: max 1 shadow of 2)', async () => {
    const s = new Scheduler(2);
    const sh1 = await s.acquire('shadow');
    let sh2Started = false;
    const sh2 = s.acquire('shadow').then((r) => ((sh2Started = true), r));
    await tick();
    expect(sh2Started).toBe(false);
    expect(s.active).toBe(1); // one slot is still free for the user…
    const u = await s.acquire('user'); // …and the user's compile gets it immediately
    expect(s.active).toBe(2);
    u();
    sh1();
    (await sh2)();
  });

  it('release is idempotent', async () => {
    const s = new Scheduler(1);
    const r = await s.acquire('user');
    r();
    r();
    expect(s.active).toBe(0);
    const r2 = await s.acquire('user');
    expect(s.active).toBe(1);
    r2();
  });

  it('a waiting job whose signal aborts leaves the line and rejects; the slot goes to the next job', async () => {
    const s = new Scheduler(1);
    const hold = await s.acquire('user');
    const ac = new AbortController();
    const aborted = s.acquire('user', ac.signal);
    const next = s.acquire('user');
    await tick();
    ac.abort();
    await expect(aborted).rejects.toBeInstanceOf(AbortedError);
    expect(s.waiting).toBe(1);
    hold();
    (await next)();
    expect(s.active).toBe(0);
  });

  it('an already-aborted signal rejects at once without taking a slot', async () => {
    const s = new Scheduler(1);
    const ac = new AbortController();
    ac.abort();
    await expect(s.acquire('user', ac.signal)).rejects.toBeInstanceOf(AbortedError);
    expect(s.active).toBe(0);
    expect(s.waiting).toBe(0);
  });

  it('abort after the job started does nothing (no double release, no rejection)', async () => {
    const s = new Scheduler(1);
    const ac = new AbortController();
    const r = await s.acquire('user', ac.signal);
    ac.abort();
    expect(s.active).toBe(1);
    r();
    expect(s.active).toBe(0);
  });

  it('refuses new jobs when too many are waiting (bounded queue)', async () => {
    const s = new Scheduler(1, 1, 2);
    const hold = await s.acquire('user');
    const w1 = s.acquire('user');
    const w2 = s.acquire('user');
    await expect(s.acquire('user')).rejects.toBeInstanceOf(QueueFullError);
    expect(s.waiting).toBe(2);
    hold();
    (await w1)();
    (await w2)();
  });

  it('5 simultaneous requests with 2 slots: never more than 2 at once, all 5 finish', async () => {
    const s = new Scheduler(2);
    let running = 0;
    let peak = 0;
    const job = async () => {
      const release = await s.acquire('user');
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      release();
    };
    await Promise.all(Array.from({ length: 5 }, job));
    expect(peak).toBe(2);
    expect(s.active).toBe(0);
    expect(s.waiting).toBe(0);
  });

  it('needs at least one slot', () => {
    expect(() => new Scheduler(0)).toThrow();
  });
});
