import { expect, type Page } from '@playwright/test';
import { setUp, tasks, test } from './helpers';

/**
 * The sidebar island stays put (it's always at the window's left, lib/islands.ts placeLayout, so it doesn't jump between a
 * list in the window's middle and a board's full layout). Before that (zCKn9V13) its surface (the container's ::before)
 * glided by the container's own transition while the rail (now the sidebar's head) jumped. On a
 * window resized or a board shown, every frame, the surface, the sidebar's lists and its head stay
 * where they were.
 */

interface Spot {
  t: number;
  /** The island's surface (the container's ::before), from the window's left */
  surface: number;
  /** The sidebar's lists (its inner box) */
  inner: number;
  /** The sidebar's head (the account and the tools) */
  head: number;
}

/** Each frame's places from before `start` until nothing on the island moves any more */
async function spots(page: Page, start: () => Promise<unknown>): Promise<Spot[]> {
  // (Sampling before `start` runs: its first frames are the island's place before)
  await page.evaluate(
    () =>
      new Promise<void>((ready) => {
        const w = window as { __spots?: Promise<Spot[]>; __spotsEnd?: number };
        delete w.__spotsEnd;
        w.__spots = new Promise<Spot[]>((done) => {
          const out: Spot[] = [];
          const t0 = performance.now();
          const sample = () => {
            const c = document.querySelector<HTMLElement>(
              '[data-slot=sidebar-container][data-probe=sidebar]',
            )!;
            const inner = c.querySelector(':scope > [data-slot=sidebar-inner]')!;
            const head = document.querySelector('[data-testid=sidebar-head]')!;
            out.push({
              t: Number(document.timeline.currentTime),
              surface:
                c.getBoundingClientRect().left +
                (parseFloat(getComputedStyle(c, '::before').left) || 0),
              inner: inner.getBoundingClientRect().left,
              head: head.getBoundingClientRect().left,
            });
            if (out.length === 3) ready();
            const moving = [c, head].some((el) =>
              el.getAnimations({ subtree: true }).some((a) => a.playState === 'running'),
            );
            const end = w.__spotsEnd;
            return (
              (end !== undefined && performance.now() > end && !moving) ||
              performance.now() > t0 + 10_000
            );
          };
          // (Sampled in a ResizeObserver: after the frame's animation callbacks and layout, right
          // before it's painted)
          const tick = document.createElement('div');
          tick.style.cssText = 'position:fixed;top:0;left:0;height:1px;width:1px;visibility:hidden';
          document.body.append(tick);
          let stop = false;
          const ro = new ResizeObserver(() => {
            if (stop || !sample()) return;
            stop = true;
            ro.disconnect();
            tick.remove();
            done(out);
          });
          ro.observe(tick);
          let wide = false;
          const frame = () => {
            if (stop) return;
            wide = !wide;
            tick.style.width = wide ? '2px' : '1px';
            requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        });
      }),
  );
  await start();
  return page.evaluate(() => {
    const w = window as { __spots?: Promise<Spot[]>; __spotsEnd?: number };
    w.__spotsEnd = performance.now() + 500;
    return w.__spots!;
  });
}

/** The island, its lists and its head didn't move in any frame */
function still(out: Spot[]) {
  const first = out[0]!;
  expect(first.head).toBeLessThan(24);
  for (const s of out) {
    const at = JSON.stringify({ s, first });
    expect(Math.abs(s.surface - first.surface), at).toBeLessThan(1);
    expect(Math.abs(s.inner - first.inner), at).toBeLessThan(1);
    expect(Math.abs(s.head - first.head), at).toBeLessThan(1);
  }
}

// (Light only: where the island sits doesn't depend on the theme.)
for (const scheme of ['light'] as const)
  test(
    `${scheme}: the sidebar island stays put on a resize and List → Board`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        viewport: { width: 2400, height: 900 },
        colorScheme: scheme,
      });
      const a = await ctx.newPage();
      await setUp(a, `e2e-island-instant-${scheme}-${Date.now()}`, async (s) => {
        await s.list('Board', {
          layout: 'board',
          sections: ['Todo'],
          tasks: [{ title: 'A card', section: 'Todo' }],
        });
        s.open(await s.list('Long', { tasks: [{ title: 'A task' }] }));
      });
      await expect(a.locator('html')).toHaveAttribute('data-islands', '');
      await expect(tasks(a).first()).toBeVisible();
      await expect(a.locator('html')).toHaveAttribute('data-islands-centred', '');
      await a.waitForTimeout(500);

      // A window made narrower
      still(await spots(a, () => a.setViewportSize({ width: 1500, height: 900 })));

      // Wide again, then a board: it keeps the full layout, the island where it was
      await a.setViewportSize({ width: 2400, height: 900 });
      await a.waitForTimeout(500);
      still(await spots(a, () => a.getByRole('link', { name: 'Board', exact: true }).click()));
      await expect(a.getByTestId('board')).toBeVisible();
      await ctx.close();
    },
  );

// A start changes no tool and moves nothing: its first page is there as it stays, the button at
// its end too (zQK6zDIE).
test('a start shows its first page without a glide', async ({ browser }) => {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 700 },
    reducedMotion: 'no-preference',
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-start-still-${Date.now()}`, async (s) => {
    s.open(
      await s.list('Long', {
        tasks: Array.from({ length: 60 }, (_, i) => ({ title: `Task ${i}` })),
      }),
    );
  });
  await expect(tasks(a).first()).toBeVisible();
  await a.addInitScript(() => {
    const ran: string[] = ((window as { __ran?: string[] }).__ran = []);
    addEventListener(
      'transitionrun',
      (e) => {
        const el = e.target as HTMLElement;
        if (el.closest('main, [data-list-pane]')) ran.push(`${e.propertyName} ${el.className}`);
      },
      true,
    );
  });
  await a.reload();
  await expect(tasks(a).first()).toBeVisible();
  await expect(a.locator('[data-islands-to-bottom]')).toBeVisible();
  await a.waitForTimeout(500);
  expect(await a.evaluate(() => (window as { __ran?: string[] }).__ran)).toEqual([]);
  await ctx.close();
});
