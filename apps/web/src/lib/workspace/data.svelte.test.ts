import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpError, LookOnlyError, RecordTooLargeError } from '@ensydo/kernel';

const app = vi.hoisted(() => ({ changed: vi.fn(), engine: { id: 'engine' } as unknown }));
const feedback = vi.hoisted(() => ({ warn: vi.fn(), clear: vi.fn() }));
vi.mock('#lib/app.svelte.js', () => ({ app }));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback }));
const report = vi.hoisted(() => ({ reportError: vi.fn(), reportProblem: vi.fn() }));
vi.mock('#lib/report.js', () => report);
import { LocalData } from './data.svelte.js';

// Unit tests run Svelte's server build: the read effects don't run, `edit` and its queue do.

/** A promise settled from outside */
function gate<T = void>() {
  let open!: (value: T) => void;
  const promise = new Promise<T>((resolve) => (open = resolve));
  return { promise, open };
}

function setUp() {
  const data = new LocalData();
  const log: string[] = [];
  data.readNow = vi.fn(async () => void log.push('read'));
  app.changed.mockImplementation(() => void log.push('changed'));
  return { data, log };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('LocalData.edit', () => {
  it('writes and reads back an edit whose changes can’t be shown (gMAtEoIl)', async () => {
    const { data, log } = setUp();
    data.showNow = () => {
      throw new Error('no prediction');
    };
    const shows = [{ id: 't1', fields: { priority: 3 } }];
    expect(await data.edit(async () => (log.push('write'), 'done'), { shows })).toBe('done');
    expect(log).toEqual(['write', 'read', 'changed']);
    expect(report.reportProblem).toHaveBeenCalledWith('overlay failed', {
      kinds: ['fields'],
      error: 'Error',
    });
    expect(feedback.warn).not.toHaveBeenCalled();
  });

  it('runs edits one after another, each read back and announced', async () => {
    const { data, log } = setUp();
    const first = gate();
    const a = data.edit(async () => {
      log.push('a start');
      await first.promise;
      log.push('a end');
      return 1;
    });
    const b = data.edit(async () => (log.push('b'), 2));
    await Promise.resolve();
    expect(log).toEqual(['a start']);
    first.open();
    expect(await Promise.all([a, b])).toEqual([1, 2]);
    expect(log).toEqual(['a start', 'a end', 'read', 'changed', 'b', 'read', 'changed']);
  });

  it('refuses an edit too large to sync with a message, and goes on', async () => {
    const { data, log } = setUp();
    const refused = await data.edit(async () => {
      throw new RecordTooLargeError(2_000_000);
    });
    expect(refused).toBeUndefined();
    expect(feedback.warn).toHaveBeenCalledWith(expect.objectContaining({ key: 'save' }));
    expect(await data.edit(async () => 'next')).toBe('next');
    expect(log).toEqual(['read', 'changed']);
  });

  it('says a list can only be looked at, and resolves to undefined (TZUZD20X)', async () => {
    const { data, log } = setUp();
    const refused = await data.edit(async () => {
      throw new LookOnlyError();
    });
    expect(refused).toBeUndefined();
    expect(feedback.warn).toHaveBeenCalledWith({
      key: 'save',
      message: "Your last change wasn't saved.",
      detail: 'You can look at this list, not change it.',
    });
    expect(log).toEqual([]);
  });

  it('says a file that failed to go up, still announces the change, and resolves', async () => {
    const { data, log } = setUp();
    expect(
      await data.edit(async () => {
        throw new HttpError(413);
      }),
    ).toBeUndefined();
    expect(feedback.warn).toHaveBeenCalledTimes(1);
    expect(log).toEqual(['changed']);
  });

  it('says a write that failed otherwise and rejects, but not a failed read-back', async () => {
    const { data } = setUp();
    await expect(
      data.edit(async () => {
        throw new Error('disk full');
      }),
    ).rejects.toThrow('disk full');
    expect(feedback.warn).toHaveBeenCalledTimes(1);
    vi.mocked(data.readNow).mockRejectedValueOnce(new Error('read'));
    await expect(data.edit(async () => 1)).rejects.toThrow('read');
    expect(feedback.warn).toHaveBeenCalledTimes(1);
  });

  it('marks the page as saving until the edit is done', async () => {
    const dataset: Record<string, string> = {};
    vi.stubGlobal('document', { documentElement: { dataset }, visibilityState: 'visible' });
    const { data } = setUp();
    const open = gate();
    const run = data.edit(() => open.promise);
    expect('saving' in dataset).toBe(true);
    open.open();
    await run;
    await Promise.resolve();
    expect('saving' in dataset).toBe(false);
  });

  describe('long', () => {
    it('starts after the edits before it, and the ones after it do not wait for it', async () => {
      const { data, log } = setUp();
      const before = gate();
      const upload = gate();
      const a = data.edit(async () => {
        await before.promise;
        log.push('a');
      });
      const long = data.edit(
        async () => {
          log.push('long start');
          await upload.promise;
          log.push('long end');
          return 'id';
        },
        { long: true },
      );
      const b = data.edit(async () => void log.push('b'));
      await Promise.resolve();
      expect(log).toEqual([]);
      before.open();
      await Promise.all([a, b]);
      expect(log.filter((l) => !['read', 'changed'].includes(l))).toEqual(['a', 'long start', 'b']);
      upload.open();
      expect(await long).toBe('id');
      expect(log.at(-2)).toBe('read');
      expect(log.at(-1)).toBe('changed');
    });

    it('holds the saving marker while it runs, and has the same messages', async () => {
      const dataset: Record<string, string> = {};
      vi.stubGlobal('document', { documentElement: { dataset }, visibilityState: 'visible' });
      const { data } = setUp();
      const upload = gate();
      const long = data.edit(() => upload.promise, { long: true });
      await Promise.resolve();
      expect('saving' in dataset).toBe(true);
      upload.open();
      await long;
      await Promise.resolve();
      expect('saving' in dataset).toBe(false);
      expect(
        await data.edit(
          async () => {
            throw new RecordTooLargeError(2_000_000);
          },
          { long: true },
        ),
      ).toBeUndefined();
      expect(feedback.warn).toHaveBeenCalledTimes(1);
    });
  });

  it('reads and writes with the app engine', () => {
    const { data } = setUp();
    expect(data.engine()).toBe(app.engine);
    expect(data.reader()).toBe(app.engine);
    app.engine = null;
    expect(data.reader()).toBeNull();
  });
});
