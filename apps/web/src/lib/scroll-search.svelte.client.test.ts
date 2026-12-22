// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flush } from './frame-batch';
import { trackBoardUnder } from './redesign-shell.svelte';
import { scrollEdge } from './scroll-fade';

/** A frame of a scroll: what it asked the page for */
let asked: string[] = [];
beforeEach(() => {
  asked = [];
  for (const [of, name] of [
    [Element.prototype, 'querySelectorAll'],
    [Element.prototype, 'querySelector'],
    [Document.prototype, 'querySelectorAll'],
    [Document.prototype, 'querySelector'],
  ] as const) {
    const search = of[name] as (selector: string) => unknown;
    vi.spyOn(of, name).mockImplementation(function (this: Element, selector: string) {
      asked.push(selector);
      return search.call(this, selector) as never;
    });
  }
});
afterEach(() => vi.restoreAllMocks());

it('a scroll of a list searches for nothing on its frames', async () => {
  document.body.innerHTML = `<div id="list" style="overflow-y: auto"><h2 data-sticky-heading>A</h2>
    ${'<p>row</p>'.repeat(50)}</div>`;
  const list = document.getElementById('list')!;
  vi.spyOn(list, 'scrollHeight', 'get').mockReturnValue(5000);
  vi.spyOn(list, 'clientHeight', 'get').mockReturnValue(500);
  const unfade = scrollEdge(list);
  const board = trackBoardUnder(document);
  await new Promise((r) => requestAnimationFrame(r));
  list.scrollTop = 100;
  list.dispatchEvent(new Event('scroll'));
  flush();
  asked = [];
  for (let i = 2; i < 6; i++) {
    list.scrollTop = i * 100;
    list.dispatchEvent(new Event('scroll'));
    flush();
    await new Promise((r) => requestAnimationFrame(r));
  }
  expect(asked).toEqual([]);
  expect(list.hasAttribute('data-fade-bottom')).toBe(true);
  unfade();
  board.stop();
});

it('a board slid sideways is noticed by its own scroll', async () => {
  document.body.innerHTML = '<div data-testid="board" data-board-scroll></div>';
  const el = document.querySelector<HTMLElement>('[data-testid=board]')!;
  const board = trackBoardUnder(document);
  const under = async (left: number) => {
    el.scrollLeft = left;
    el.dispatchEvent(new Event('scroll'));
    await new Promise((r) => requestAnimationFrame(r));
    return document.documentElement.hasAttribute('data-redesign-under');
  };
  expect(await under(40)).toBe(true);
  expect(await under(0)).toBe(false);
  expect(await under(40)).toBe(true);
  // Another view: MainApp asks for a look.
  el.remove();
  board.check();
  await new Promise((r) => requestAnimationFrame(r));
  expect(document.documentElement.hasAttribute('data-redesign-under')).toBe(false);
  board.stop();
});
