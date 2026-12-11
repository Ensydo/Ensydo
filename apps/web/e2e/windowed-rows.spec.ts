import { expect } from '@playwright/test';
import { test, setUp, tasks } from './helpers';

// A long list renders its rows in chunks near the screen (WindowedRows). One coming in as the list
// scrolls, a screen ahead, was 50 rows built in one frame, and measuring them right away (where a
// row's details go, its title's cut) laid out all 50, though the browser skips the rows out of
// sight (content-visibility): 142 ms frames at the median while scrolling, up to 543 ms on Android
// (0oEBKe3X). Now chunks are about a screen's rows, and rows in one that came out of sight are
// measured once the browser draws them. Counted, not timed: layout reads on rows not drawn yet.

/** Rows in the list */
const N = 150;
/** Two rows alike, one at the top (measured as it comes), one far down (once drawn) */
const TWINS = [2, 120];
/** Their title: long, wrapping over a few lines, with details too wide to follow its last line (a
 * date and time, tags, notes: tags alone are one small icon) */
const LONG =
  'with a title long enough to wrap onto a third and a fourth line on a phone, so it is cut';

test('phone: scrolling a long list builds chunks of about a screen and measures rows once drawn', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({
    viewport: { width: 432, height: 700 },
    hasTouch: true,
    isMobile: true,
  });
  const a = await ctx.newPage();
  // Layout reads (what makes the browser lay a row out) on rows of a chunk past the first two
  // (those come only as the list scrolls) while the browser hasn't drawn them (no data-near).
  await a.addInitScript(() => {
    const w = window as unknown as { __undrawnReads: number; __lateSeen: number };
    w.__undrawnReads = 0;
    w.__lateSeen = 0;
    const undrawn = (node: Node | null) => {
      const el = node instanceof Element ? node : node?.parentElement;
      const row = el?.closest<HTMLElement>('main [data-testid=task]');
      if (!row || 'near' in row.dataset || row.style.contentVisibility) return false;
      const chunk = row.closest<HTMLElement>('[data-rows-chunk]');
      return !!chunk && Number(chunk.dataset.rowsChunk) >= 2;
    };
    const count = (proto: object, name: string, getter: boolean, of: (t: never) => Node | null) => {
      const d = Object.getOwnPropertyDescriptor(proto, name)!;
      const f = (getter ? d.get : d.value) as (...a: unknown[]) => unknown;
      const wrapped = function (this: never, ...args: unknown[]) {
        if (undrawn(of(this))) w.__undrawnReads++;
        return f.apply(this, args);
      };
      Object.defineProperty(
        proto,
        name,
        getter ? { ...d, get: wrapped } : { ...d, value: wrapped },
      );
    };
    const self = (t: Node) => t;
    count(Element.prototype, 'getBoundingClientRect', false, self);
    count(Element.prototype, 'getClientRects', false, self);
    count(Range.prototype, 'getClientRects', false, (r: Range) => r.commonAncestorContainer);
    count(Range.prototype, 'getBoundingClientRect', false, (r: Range) => r.commonAncestorContainer);
    for (const n of ['clientWidth', 'clientHeight', 'scrollHeight'])
      count(Element.prototype, n, true, self);
    for (const n of ['offsetWidth', 'offsetHeight', 'offsetTop'])
      count(HTMLElement.prototype, n, true, self);
  });
  await setUp(a, `e2e-windowed-${Date.now()}`, async (s) => {
    const list = await s.list('Long', {
      tasks: Array.from({ length: N }, (_, i) =>
        TWINS.includes(i + 1)
          ? {
              title: `Task ${i + 1} ${LONG}`,
              tags: ['home', 'errand', 'call', 'later'],
              start: { date: '2030-01-15', time: '09:30' },
              body: 'Some notes about it',
            }
          : `Task ${i + 1}`,
      ),
    });
    s.open(list);
  });
  await expect(tasks(a).first()).toBeVisible();

  // Chunks of about a screen's rows (20 at least), not 50.
  const sizes = await a
    .locator('[data-rows-chunk]')
    .evaluateAll((els) => els.map((el) => el.querySelectorAll('[data-testid=task]').length));
  expect(sizes.length).toBeGreaterThan(0);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(30);

  /** A twin's paragraph: what measuring it set (its title's cut, where its details go) */
  const placed = (n: number) =>
    tasks(a)
      .filter({ hasText: `Task ${n} with` })
      .locator('[data-details-place]')
      .evaluate((p) =>
        [...p.attributes]
          .map((x) => x.name)
          .filter((n) => n.startsWith('data-'))
          .sort(),
      );
  // The one at the top, measured as it came.
  const top = await placed(TWINS[0]!);
  // (Measured: its details on a line of their own, or after its cut title.)
  expect(top.some((n) => ['data-details-below', 'data-details-cut'].includes(n))).toBe(true);

  // Scrolled down a third of a screen at a time, as a finger does.
  const scroller = a.locator('main .overflow-y-auto').first();
  for (let i = 0; i < 60; i++) {
    const moved = await scroller.evaluate((el) => {
      const top = el.scrollTop;
      el.scrollTop += 230;
      return el.scrollTop !== top;
    });
    await a.evaluate(
      () =>
        new Promise<void>((done) => {
          const w = window as unknown as { __lateSeen: number };
          w.__lateSeen += document.querySelectorAll('[data-rows-late]').length;
          requestAnimationFrame(() => requestAnimationFrame(() => done()));
        }),
    );
    if (!moved) break;
  }
  const { reads, late } = await a.evaluate(() => {
    const w = window as unknown as { __undrawnReads: number; __lateSeen: number };
    return { reads: w.__undrawnReads, late: w.__lateSeen };
  });
  expect(late, 'chunks came in out of sight').toBeGreaterThan(0);
  expect(reads, 'layout reads on rows not drawn yet').toBe(0);

  // Measured once drawn: the one far down, scrolled back to, ends up as its twin at the top.
  const far = tasks(a).filter({ hasText: `Task ${TWINS[1]} with` });
  for (let i = 0; i < 60 && !(await far.isVisible()); i++) {
    await scroller.evaluate((el) => (el.scrollTop -= 230));
    await a.evaluate(() => new Promise((done) => requestAnimationFrame(done)));
  }
  await far.scrollIntoViewIfNeeded();
  await expect.poll(() => placed(TWINS[1]!)).toEqual(top);
  await ctx.close();
});
