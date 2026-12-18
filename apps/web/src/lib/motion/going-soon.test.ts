// @vitest-environment happy-dom
/**
 * Rows going in one update are decided together (`goingSoon`): when Svelte asks for the first, or
 * sooner when something measures the layout without them (`flushLifts`, a block folding in the same
 * update). A row that came back before it was asked isn't decided at all.
 */
import { describe, expect, it } from 'vitest';
import { flushLifts, goingSoon } from './rows.svelte';

function row() {
  const el = document.createElement('li');
  document.body.append(el);
  // (Svelte makes a row going inert before it asks for its transition.)
  el.inert = true;
  return el;
}

describe('goingSoon', () => {
  it('decides every row going at the first one asked', () => {
    const order: string[] = [];
    const a = row();
    const b = row();
    const askA = goingSoon(a, () => (order.push('a'), { duration: 1 }));
    const askB = goingSoon(b, () => (order.push('b'), { duration: 2 }));
    expect(order).toEqual([]);
    expect(askA().duration).toBe(1);
    expect(order).toEqual(['a', 'b']);
    expect(askB().duration).toBe(2);
    expect(order).toEqual(['a', 'b']);
  });

  it('decides them before the lifts are laid out', () => {
    let decided = false;
    const ask = goingSoon(row(), () => ((decided = true), { duration: 3 }));
    flushLifts();
    expect(decided).toBe(true);
    expect(ask().duration).toBe(3);
  });

  it('leaves a row that came back alone', () => {
    let decided = false;
    const el = row();
    goingSoon(el, () => ((decided = true), { duration: 3 }));
    el.inert = false;
    flushLifts();
    expect(decided).toBe(false);
  });
});
