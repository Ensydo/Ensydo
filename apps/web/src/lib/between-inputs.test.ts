import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { betweenInputs } from './between-inputs';
import { holdKeys } from './held-keys';

// The frames: requestAnimationFrame's callbacks run when the test draws one.
let frames: (() => void)[] = [];
const draw = () => {
  const now = frames;
  frames = [];
  for (const f of now) f();
};
// The page's input listeners.
const listeners = new Map<string, Set<() => void>>();
const input = (type: string) => {
  for (const fn of listeners.get(type) ?? []) fn();
};

beforeEach(() => {
  vi.useFakeTimers();
  frames = [];
  listeners.clear();
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f));
  // (Cancelling clears the timer; a frame callback left behind only sets one.)
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('addEventListener', (type: string, fn: () => void) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)!.add(fn);
  });
  vi.stubGlobal('removeEventListener', (type: string, fn: () => void) =>
    listeners.get(type)?.delete(fn),
  );
  vi.stubGlobal('window', { setTimeout });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('betweenInputs (ASzexEQa)', () => {
  it('runs after the next frame is drawn, then lets go of the inputs', async () => {
    const fn = vi.fn();
    betweenInputs(fn);
    await vi.advanceTimersByTimeAsync(50);
    expect(fn).not.toHaveBeenCalled();
    draw();
    expect(fn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(1);
    expect([...listeners.values()].every((s) => s.size === 0)).toBe(true);
  });

  it('waits out the frame of a key typed before it ran: not between the key and what it shows', async () => {
    const fn = vi.fn();
    betweenInputs(fn);
    draw();
    // The key comes after the frame, before the task the work was to run in.
    input('keydown');
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).not.toHaveBeenCalled();
    // The key's frame is drawn: then.
    draw();
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('waits out the frame of a key held back while a view loads, which it never hears of (EeVEKqK4)', async () => {
    const page = new EventTarget();
    const view = holdKeys(page, { replay: true });
    const fn = vi.fn();
    betweenInputs(fn);
    page.dispatchEvent(new Event('keydown', { cancelable: true }));
    draw();
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).not.toHaveBeenCalled();
    draw();
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(1);
    view.stop();
  });

  // (A tap before the frame registers the guard's frame after ours: its window would still be open.)
  it('waits again for each tap that comes before a frame', async () => {
    const fn = vi.fn();
    betweenInputs(fn);
    input('pointerdown');
    draw();
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).not.toHaveBeenCalled();
    input('click');
    draw();
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).not.toHaveBeenCalled();
    draw();
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('never runs once cancelled', async () => {
    const fn = vi.fn();
    const cancel = betweenInputs(fn);
    draw();
    cancel();
    await vi.advanceTimersByTimeAsync(100);
    draw();
    await vi.advanceTimersByTimeAsync(100);
    expect(fn).not.toHaveBeenCalled();
    expect([...listeners.values()].every((s) => s.size === 0)).toBe(true);
  });
});
