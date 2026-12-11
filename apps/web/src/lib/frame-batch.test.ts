import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('readThenWrite', () => {
  let frames: FrameRequestCallback[] = [];
  beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn));
    vi.resetModules();
  });
  afterEach(() => vi.unstubAllGlobals());
  const runFrame = () => {
    const now = frames;
    frames = [];
    for (const fn of now) fn(0);
  };

  it('runs every job’s reads before any job’s writes, in one frame', async () => {
    const { readThenWrite } = await import('./frame-batch');
    const log: string[] = [];
    for (const name of ['a', 'b', 'c'])
      readThenWrite(() => {
        log.push(`read ${name}`);
        return () => log.push(`write ${name}`);
      });
    expect(frames).toHaveLength(1);
    expect(log).toEqual([]);
    runFrame();
    expect(log).toEqual(['read a', 'read b', 'read c', 'write a', 'write b', 'write c']);
  });

  it('skips a job taken off the queue, and one with nothing to write', async () => {
    const { readThenWrite } = await import('./frame-batch');
    const log: string[] = [];
    const cancel = readThenWrite(() => {
      log.push('cancelled');
    });
    readThenWrite(() => {
      log.push('read only');
    });
    cancel();
    runFrame();
    expect(log).toEqual(['read only']);
  });

  it('leaves a job queued while the frame runs for the next frame', async () => {
    const { readThenWrite } = await import('./frame-batch');
    const log: string[] = [];
    readThenWrite(() => {
      log.push('first');
      readThenWrite(() => {
        log.push('second');
      });
    });
    runFrame();
    expect(log).toEqual(['first']);
    expect(frames).toHaveLength(1);
    runFrame();
    expect(log).toEqual(['first', 'second']);
  });

  it('one job throwing doesn’t stop the others', async () => {
    const { readThenWrite } = await import('./frame-batch');
    const thrown: unknown[] = [];
    vi.stubGlobal('queueMicrotask', (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        thrown.push(e);
      }
    });
    const log: string[] = [];
    readThenWrite(() => {
      throw new Error('read');
    });
    readThenWrite(() => () => {
      throw new Error('write');
    });
    readThenWrite(() => () => log.push('ok'));
    runFrame();
    expect(log).toEqual(['ok']);
    expect(thrown.map((e) => (e as Error).message)).toEqual(['read', 'write']);
  });
});
