import { describe, expect, it, vi } from 'vitest';
import { saving } from './saving';

// The page's events, there before the module looks for them
const page = new EventTarget();
vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
vi.stubGlobal('document', document);
const { holdUnsaved, onGoing, onShown, saveUnsaved, storePending } = await import('./unsaved');

describe('unsaved', () => {
  it('as the page goes away: typed text first, then what keeps it, in the same turn (en3EsuCf)', () => {
    const order: string[] = [];
    const typed = holdUnsaved(() => order.push('typed'));
    onGoing(() => order.push('kept'));
    page.dispatchEvent(new Event('pagehide'));
    expect(order).toEqual(['typed', 'kept']);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(order).toHaveLength(2);
    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(order).toEqual(['typed', 'kept', 'typed', 'kept']);
    typed();
  });

  it('looked at again, it tells those that ask', () => {
    const shown = vi.fn();
    onShown(shown);
    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(shown).not.toHaveBeenCalled();
    document.visibilityState = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(shown).toHaveBeenCalledOnce();
  });

  it('keeps again what was handed on a moment later, as a new task does (wfgdxuBA)', async () => {
    let text = '';
    const kept: string[] = [];
    const typed = holdUnsaved(() => Promise.resolve().then(() => (text = 'Call Anna')));
    onGoing(() => kept.push(text));
    page.dispatchEvent(new Event('pagehide'));
    await Promise.resolve();
    await Promise.resolve();
    expect(kept).toEqual(['', 'Call Anna']);
    typed();
  });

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
