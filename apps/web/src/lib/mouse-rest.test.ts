// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { restOn } from './mouse-rest';

let el: HTMLElement;
const rested = vi.fn();
const at = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
  new PointerEvent(type, { clientX: x, clientY: y, pointerType: 'mouse', bubbles: true, ...init });
const move = (x: number, y: number, on: Element = el, init?: PointerEventInit) =>
  on.dispatchEvent(at('pointermove', x, y, init));

beforeEach(() => {
  vi.useFakeTimers();
  rested.mockClear();
  el = document.body.appendChild(document.createElement('a'));
  // (happy-dom has no pointer to hover with)
  vi.spyOn(el, 'matches').mockReturnValue(true);
  move(1, 1, document.body);
});
afterEach(() => {
  el.remove();
  vi.useRealTimers();
});

it('calls once the mouse that came there has rested', () => {
  restOn(at('pointerover', 5, 5), el, 200, rested);
  move(5, 5);
  vi.advanceTimersByTime(199);
  expect(rested).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(rested).toHaveBeenCalledOnce();
});

it('waits for the mouse to move when it was lying there already', () => {
  restOn(at('pointerover', 1, 1), el, 200, rested);
  vi.advanceTimersByTime(5000);
  move(1, 1);
  vi.advanceTimersByTime(5000);
  expect(rested).not.toHaveBeenCalled();
  move(2, 1);
  vi.advanceTimersByTime(200);
  expect(rested).toHaveBeenCalledOnce();
});

it('forgets it when that move goes elsewhere, or drags', () => {
  restOn(at('pointerover', 1, 1), el, 200, rested);
  move(9, 9, document.body);
  move(1, 1);
  vi.advanceTimersByTime(200);
  restOn(at('pointerover', 1, 1), el, 200, rested);
  move(2, 1, el, { buttons: 1 });
  vi.advanceTimersByTime(200);
  expect(rested).not.toHaveBeenCalled();
});

it('called off, it never calls: resting, or still waiting for a move', () => {
  restOn(at('pointerover', 5, 5), el, 200, rested)();
  vi.advanceTimersByTime(200);
  restOn(at('pointerover', 1, 1), el, 200, rested)();
  move(2, 2);
  vi.advanceTimersByTime(200);
  expect(rested).not.toHaveBeenCalled();
});

it('not when it has gone meanwhile', () => {
  restOn(at('pointerover', 5, 5), el, 200, rested);
  el.remove();
  vi.advanceTimersByTime(200);
  expect(rested).not.toHaveBeenCalled();
});
