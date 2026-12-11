import { describe, expect, it, vi } from 'vitest';
import { saving } from './saving';
import { holdUnsaved, saveUnsaved, storePending } from './unsaved';

describe('unsaved', () => {
  it('waits for every pending save, also when one fails, and forgets removed ones', async () => {
    const saved: string[] = [];
    const slow = holdUnsaved(
      () => new Promise<void>((r) => setTimeout(() => (saved.push('slow'), r()), 20)),
    );
    const failing = holdUnsaved(() => Promise.reject(new Error('no')));
    const gone = holdUnsaved(() => saved.push('gone'));
    gone();
    await saveUnsaved();
    expect(saved).toEqual(['slow']);
    slow();
    failing();
    await saveUnsaved();
    expect(saved).toEqual(['slow']);
  });

  it('storePending saves typed text, then waits for the edits it queued and the others', async () => {
    const order: string[] = [];
    let end!: () => void;
    // An edit already in the queue, and typed text that queues one more when saved.
    void saving(new Promise<void>((r) => (end = r))).then(() => order.push('queued'));
    const typed = holdUnsaved(() => {
      void saving(Promise.resolve()).then(() => order.push('typed'));
    });
    const stored = storePending().then(() => order.push('reload'));
    await new Promise((r) => setTimeout(r, 10));
    expect(order).toEqual(['typed']);
    end();
    await stored;
    expect(order).toEqual(['typed', 'queued', 'reload']);
    typed();
  });

  it('storePending gives up on a write that hangs after `max` ms', async () => {
    vi.useFakeTimers();
    try {
      let end!: () => void;
      void saving(new Promise<void>((r) => (end = r)));
      let done = false;
      const stored = storePending(2000).then(() => (done = true));
      await vi.advanceTimersByTimeAsync(1999);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await stored;
      expect(done).toBe(true);
      end();
    } finally {
      vi.useRealTimers();
    }
  });
});
