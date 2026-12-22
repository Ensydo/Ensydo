import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const frame: (() => void)[] = [];
const idle: (() => void)[] = [];
vi.mock('./calm', () => ({
  afterFirstFrame: (fn: () => void) => void frame.push(fn),
  whenIdle: (fn: () => void) => void idle.push(fn),
}));

import { flushSync } from 'svelte';
import { resting } from './resting.svelte';

let live = $state.raw(1);
let shown = $state(false);
let it: { readonly current: number };
let stop: () => void;
const runFrame = () => {
  for (const fn of frame.splice(0)) fn();
  flushSync();
};
const runIdle = () => {
  for (const fn of idle.splice(0)) fn();
  flushSync();
};

beforeEach(() => {
  frame.length = idle.length = 0;
  live = 1;
  shown = false;
  stop = $effect.root(() => {
    it = resting(
      () => live,
      () => shown,
    );
  });
  flushSync();
});
afterEach(() => stop());

test('hidden, it follows only once a frame is drawn and the app is idle', () => {
  live = 2;
  flushSync();
  runIdle();
  expect(it.current).toBe(1);
  runFrame();
  expect(it.current).toBe(1);
  runIdle();
  expect(it.current).toBe(2);
});

test('shown, it is the live one at once, also when it was behind', () => {
  live = 2;
  flushSync();
  shown = true;
  expect(it.current).toBe(2);
  live = 3;
  expect(it.current).toBe(3);
});

test('hiding it changes nothing', () => {
  shown = true;
  live = 2;
  flushSync();
  shown = false;
  expect(it.current).toBe(2);
  flushSync();
  expect(it.current).toBe(2);
});

test('idle work asked for an older value sets nothing', () => {
  live = 2;
  flushSync();
  runFrame();
  live = 3;
  flushSync();
  runIdle();
  expect(it.current).toBe(1);
  runFrame();
  runIdle();
  expect(it.current).toBe(3);
});
