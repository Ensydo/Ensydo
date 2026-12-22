// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { wearIslands } from './islands';
import { ROWS_REST_MS } from './row-mutations';

/** A list's pane, scrolled well below its top, in chunks of rows */
const PAGE = `
  <div data-list-pane>
    <div data-page-top><header><div><h1>List</h1></div></header></div>
    <main><div data-glass-scroller><ul id="rows">
      <li data-rows-chunk="0"><ul><li data-testid="task">One</li></ul></li>
      <li data-rows-hidden></li>
    </ul></div></main>
  </div>`;

const frames = async (n = 3) => {
  for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
};
let stop: () => void;
let scroller: HTMLElement;
let clock = 10_000;
/** How often the whole page was searched for the task panel: once per layout of the islands */
let layouts: () => number;

beforeEach(async () => {
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  document.body.innerHTML = PAGE;
  scroller = document.querySelector('[data-glass-scroller]')!;
  stop = wearIslands(document);
  scroller.scrollTop = 500;
  scroller.dispatchEvent(new Event('scroll'));
  await frames();
  clock += 5000;
  const searched = vi.spyOn(document, 'querySelector');
  layouts = () => searched.mock.calls.filter(([s]) => s === '[data-testid=detail-panel]').length;
});
afterEach(() => {
  stop();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('the islands while a list scrolls (TvcCSzE8)', () => {
  it('aren’t laid out again by a scroll, nor by the rows it brings', async () => {
    for (const top of [900, 1300, 1700]) {
      scroller.scrollTop = top;
      scroller.dispatchEvent(new Event('scroll'));
      const chunk = document.createElement('li');
      chunk.setAttribute('data-rows-chunk', '1');
      document.querySelector('#rows')!.append(chunk);
      await frames();
    }
    expect(layouts()).toBe(0);
    // Once it rests, for what changed meanwhile without a sign (a sidebar resized with the keys).
    await new Promise((r) => setTimeout(r, ROWS_REST_MS + 100));
    expect(layouts()).toBe(1);
    expect(document.documentElement.hasAttribute('data-islands-scrolled')).toBe(true);
  });

  it('are when the list comes back to its top', async () => {
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event('scroll'));
    await frames();
    expect(layouts()).toBeGreaterThan(0);
    expect(document.documentElement.hasAttribute('data-islands-scrolled')).toBe(false);
  });

  it('are when something else on the page changes, also in the same frame as a scroll', async () => {
    scroller.scrollTop = 900;
    scroller.dispatchEvent(new Event('scroll'));
    const panel = document.createElement('aside');
    panel.dataset.testid = 'detail-panel';
    document.body.append(panel);
    await frames();
    expect(layouts()).toBeGreaterThan(0);
  });
});
