// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { wearGlass } from './glass';
import { ROWS_REST_MS } from './row-mutations';

/** Undo's card over a phone's nav pill, px (0: gone) */
let undo = 0;
let stop: () => void;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  // (Its first note of what it starts observing, as in a browser; happy-dom lays nothing out.)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      on = true;
      constructor(private cb: () => void) {}
      observe() {
        this.on = true;
        queueMicrotask(() => this.on && this.cb());
      }
      unobserve() {}
      disconnect() {
        this.on = false;
      }
    },
  );
  document.body.innerHTML = `
    <div data-list-pane><main><div data-view-scroller class="overflow-y-auto"><ul id="rows">
      <li data-rows-chunk="0"></li></ul></div></main></div>
    <nav data-fabs data-testid="nav-bar"><div data-testid="undo-dock"></div></nav>`;
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.dataset.testid === 'undo-dock' ? undo : 0;
  });
});
afterEach(() => {
  stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

it('phones: Undo’s room at a list’s end goes once the list is scrolled away from it', async () => {
  const scroller = document.querySelector<HTMLElement>('main > div')!;
  let below = 0;
  Object.defineProperties(scroller, {
    scrollHeight: { get: () => 5000 },
    clientHeight: { get: () => 800 },
    scrollTop: { get: () => 4200 - below },
  });
  const room = () => parseFloat(scroller.style.getPropertyValue('--nav-room'));
  undo = 72;
  stop = wearGlass(document);
  const withUndo = room();
  expect(withUndo).toBeGreaterThan(72);

  // Undo goes at the list's end: its room stays, or the rows would jump down.
  undo = 0;
  document.querySelector('nav')!.append(document.createElement('i'));
  await wait(20);
  expect(room()).toBe(withUndo);

  // Scrolled up, rows come in: given back once that rests (only the rows changed: TvcCSzE8).
  below = 1000;
  const chunk = document.createElement('li');
  chunk.setAttribute('data-rows-chunk', '1');
  document.querySelector('#rows')!.append(chunk);
  await wait(ROWS_REST_MS + 100);
  expect(room()).toBe(withUndo - 72);
});
