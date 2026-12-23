import { describe, expect, it } from 'vitest';
import { emptyTrash, runJobs, type AfterSyncJob } from './after-sync';

interface Ctx {
  log: string[];
  value?: number;
}

function setUp(jobs: AfterSyncJob<Ctx>[]) {
  const ctx: Ctx = { log: [] };
  const reported: [string, unknown][] = [];
  const run = () => runJobs(jobs, ctx, (where, err) => void reported.push([where, err]));
  return { ctx, reported, run };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

describe('runJobs', () => {
  it('runs the jobs in order, each once the one before is done', async () => {
    const { ctx, reported, run } = setUp([
      {
        name: 'slow',
        run: async (c) => {
          await tick();
          c.log.push('slow');
        },
      },
      { name: 'quick', run: (c) => void c.log.push('quick') },
      {
        name: 'last',
        run: async (c) => {
          await tick();
          c.log.push('last');
        },
      },
    ]);
    await run();
    expect(ctx.log).toEqual(['slow', 'quick', 'last']);
    expect(reported).toEqual([]);
  });

  it('skips a job whose `when` says no', async () => {
    const { ctx, run } = setUp([
      { name: 'a', run: (c) => void c.log.push('a') },
      { name: 'b', when: () => false, run: (c) => void c.log.push('b') },
      { name: 'c', when: () => true, run: (c) => void c.log.push('c') },
    ]);
    await run();
    expect(ctx.log).toEqual(['a', 'c']);
  });

  it("asks `when` at the job's turn, so earlier jobs decide it", async () => {
    const { ctx, run } = setUp([
      { name: 'read', when: (c) => c.value === undefined, run: (c) => void (c.value = 2) },
      { name: 'uses it', when: (c) => c.value === 2, run: (c) => void c.log.push('used') },
      { name: 'read again', when: (c) => c.value === undefined, run: (c) => void c.log.push('x') },
    ]);
    await run();
    expect(ctx.log).toEqual(['used']);
  });

  it('reports a failed job by its name and goes on with the rest', async () => {
    const boom = new Error('boom');
    const { ctx, reported, run } = setUp([
      {
        name: 'throws',
        run: () => {
          throw boom;
        },
      },
      { name: 'rejects', run: () => Promise.reject(new TypeError('offline')) },
      { name: 'after', run: (c) => void c.log.push('after') },
    ]);
    await run();
    expect(reported.map(([where]) => where)).toEqual(['throws', 'rejects']);
    expect(reported[0]![1]).toBe(boom);
    expect(reported[1]![1]).toBeInstanceOf(TypeError);
    expect(ctx.log).toEqual(['after']);
  });

  it('reports a `when` that throws as its job, and skips it', async () => {
    const { ctx, reported, run } = setUp([
      {
        name: 'bad when',
        when: () => {
          throw new Error('no');
        },
        run: (c) => void c.log.push('ran'),
      },
      { name: 'next', run: (c) => void c.log.push('next') },
    ]);
    await run();
    expect(reported.map(([where]) => where)).toEqual(['bad when']);
    expect(ctx.log).toEqual(['next']);
  });

  it('does nothing without jobs', async () => {
    const { ctx, reported, run } = setUp([]);
    await run();
    expect(ctx.log).toEqual([]);
    expect(reported).toEqual([]);
  });
});

describe('emptyTrash (zQK6zDIE)', () => {
  it("waits until every comment has its task's tag, so none is left behind", async () => {
    let untagged = true;
    let purges = 0;
    const storage = { untaggedLeft: async () => untagged };
    const purge = async () => void purges++;
    expect(await emptyTrash(storage, purge)).toBe(false);
    expect(purges).toBe(0);
    untagged = false;
    expect(await emptyTrash(storage, purge)).toBe(true);
    expect(purges).toBe(1);
  });
});
