import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { scrollGlide } from './scroll-glide.js';

let frames: Map<number, FrameRequestCallback>;
/** Draws the next frame, begun at `now` */
const draw = (now: number) => {
  const due = [...frames.values()];
  frames.clear();
  for (const f of due) f(now);
};
const scroller = (scrollTop: number) =>
  ({ scrollTop, scrollHeight: 1000, clientHeight: 400 }) as HTMLElement;
const how = { slowing: 0.998, longest: 64 };

beforeEach(() => {
  frames = new Map();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => {
    frames.set(++id, f);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (n: number) => frames.delete(n));
  vi.spyOn(performance, 'now').mockReturnValue(100);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('a first frame begun before the finger lifted doesn’t scroll back, and it glides on after it', () => {
  const el = scroller(300);
  scrollGlide(el, 1.5, how);
  draw(91);
  expect(el.scrollTop).toBe(300);
  draw(108);
  expect(el.scrollTop).toBeCloseTo(312);
});

test('at the end already, it stays there', () => {
  const el = scroller(600);
  scrollGlide(el, 1.5, how);
  draw(91);
  expect(el.scrollTop).toBe(600);
  expect(frames.size).toBe(0);
});

test('it slows down to a stop, up or down, never past an end', () => {
  for (const v of [0.1, -0.1, 3, -3]) {
    const el = scroller(300);
    scrollGlide(el, v, how);
    let now = 100;
    for (let i = 0; i < 500 && frames.size; i++) draw((now += 16));
    expect(frames.size, `${v} px/ms`).toBe(0);
    if (v === 3) expect(el.scrollTop).toBe(600);
    else if (v === -3) expect(el.scrollTop).toBe(0);
    else expect(Math.sign(el.scrollTop - 300)).toBe(Math.sign(v));
  }
});

test('stopped, it stands still', () => {
  const el = scroller(300);
  const stop = scrollGlide(el, 1, how);
  draw(116);
  const at = el.scrollTop;
  stop();
  draw(132);
  expect(el.scrollTop).toBe(at);
});
