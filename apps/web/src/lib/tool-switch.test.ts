// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { markToolSwitch } from './tool-switch';

const root = document.documentElement;
const marked = () => root.dataset.toolSwitch !== undefined;
let idle: (() => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  idle = [];
  vi.stubGlobal('requestIdleCallback', (cb: () => void) => idle.push(cb));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete root.dataset.toolSwitch;
});

it('stays on for its time, then until the page is idle', async () => {
  markToolSwitch(root, 300);
  vi.advanceTimersByTime(299);
  expect(idle).toHaveLength(0);
  vi.advanceTimersByTime(1);
  // (The time is up in the middle of the work: the restyle waits for its end.)
  expect(marked()).toBe(true);
  idle[0]!();
  await vi.advanceTimersByTimeAsync(0);
  expect(marked()).toBe(false);
});

it("comes off at once when asked to, and doesn't take the next switch's off", async () => {
  const off = markToolSwitch(root, 300);
  vi.advanceTimersByTime(300);
  off();
  expect(marked()).toBe(false);
  markToolSwitch(root, 300);
  idle[0]!();
  await vi.advanceTimersByTimeAsync(0);
  expect(marked()).toBe(true);
});
