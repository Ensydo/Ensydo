import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, localDay } from './helpers';

// On a phone nothing in a list is wider than the screen, so it doesn't scroll sideways, not even a
// little (fZLke2dH: the sticky headings' shade reached 1rem past them, and every list with a
// heading scrolled 8 px sideways on Android).

test(
  'phone: the main list screens and the page do not scroll sideways, light and dark',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 412, height: 915 },
      hasTouch: true,
      isMobile: true,
    });
    const a = await ctx.newPage();
    const day = (n: number) => ({ date: localDay(n), time: null });
    let project = '';
    await setUp(a, `e2e-phone-width-${Date.now()}`, async (s) => {
      const list = await s.list('Garden', {
        sections: ['Trip'],
        tasks: [
          { title: 'Packing list', pinnedAt: new Date().toISOString(), start: day(0) },
          { title: 'Noise (drilling)', start: { date: localDay(-5), time: '07:23' } },
          { title: 'Unpack the parcel and try the trousers on', start: day(-3), priority: 1 },
          { title: 'Answer Mum', start: day(0) },
          { title: 'Later', start: day(3) },
          { title: 'Book flights', section: 'Trip', start: day(1) },
        ],
      });
      await s.tasks(s.inbox, [{ title: 'Inbox overdue', start: day(-1) }, 'Plain']);
      project = list.path;
      s.open(list);
    });
    await expect(tasks(a).first()).toBeVisible();

    /** What scrolls sideways: the page, or a scroller in <main> not meant to (a chip row is) */
    const sideways = () =>
      a.evaluate(() => {
        const found: string[] = [];
        const root = document.documentElement;
        if (root.scrollWidth > root.clientWidth)
          found.push(`page ${root.scrollWidth}/${root.clientWidth}`);
        for (const el of document.querySelectorAll('main *')) {
          const style = getComputedStyle(el);
          if (!['auto', 'scroll'].includes(style.overflowY)) continue;
          if (el.className.toString().includes('overflow-x-auto')) continue;
          if (el.scrollWidth > el.clientWidth)
            found.push(
              `${el.className.toString().slice(0, 60)}: ${el.scrollWidth}/${el.clientWidth}`,
            );
        }
        return found;
      });

    for (const scheme of ['light', 'dark'] as const) {
      await a.emulateMedia({ colorScheme: scheme });
      for (const path of [project, '/today', '/upcoming', '/']) {
        await a.goto(path);
        await expect(tasks(a).first()).toBeVisible();
        await expect(a.locator('main [data-sticky-heading]').first()).toBeVisible();
        expect(await sideways(), `${scheme} ${path}`).toEqual([]);
      }
    }

    // With a task open in place, beside a heading's ends is as light as the heading: nothing shades
    // the page (O9icEPVO; before, the headings' shade had to reach 1rem past them, and a patch of
    // the page's colour under the chevron, with a mouse, was drawn over it, EO5ZT4iq).
    await a.evaluate(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
    await a.goto(project);
    await tasks(a).filter({ hasText: 'Book flights' }).getByTestId('task-title').click();
    // (2c: the list stepped back, once it's there.)
    await expect(a.getByTestId('inline-detail')).toBeVisible();
    await expect
      .poll(() => a.locator('[data-list-pane] > main').evaluate((el) => el.getAnimations().length))
      .toBe(0);
    const heading = (await a
      .getByTestId('pinned-group')
      .locator('[data-sticky-heading]')
      .boundingBox())!;
    const y = heading.y + heading.height / 2;
    // (The patch under the chevron is there with a mouse only: one that moved, as on a phone with a
    // mouse plugged in.)
    await a.mouse.move(200, 400);
    await a.mouse.move(210, 410);
    await expect(a.locator('html')).toHaveAttribute('data-pointer', 'mouse');
    await expect(async () => {
      const inside = await brightness(a, { x: heading.x + heading.width - 30, y });
      const beside = await brightness(a, { x: heading.x + heading.width + 4, y });
      expect(Math.abs(beside - inside), `beside ${beside}, heading ${inside}`).toBeLessThanOrEqual(
        2,
      );
      // (Not in the soft edge of the glass under the header at the screen's edge, ~12 px: with the
      // list zoomed out the heading started there; it doesn't now.)
      const left = await brightness(a, { x: Math.max(heading.x - 4, 16), y });
      expect(Math.abs(left - inside), `left of it ${left}, heading ${inside}`).toBeLessThanOrEqual(
        2,
      );
    }).toPass();
    expect(await sideways()).toEqual([]);
    await ctx.close();
  },
);

/** Brightness (0–255) of one CSS pixel on the screen, decoded on a blank page (the app's CSP) */
async function brightness(page: Page, { x, y }: { x: number; y: number }) {
  const png = await page.screenshot({
    clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 },
    scale: 'css',
  });
  const decoder = await page.context().newPage();
  try {
    return await decoder.evaluate(
      async (bytes) => {
        const img = await createImageBitmap(
          new Blob([new Uint8Array(bytes)], { type: 'image/png' }),
        );
        const ctx = new OffscreenCanvas(1, 1).getContext('2d')!;
        ctx.drawImage(img, 0, 0);
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
        return Math.round(r! * 0.299 + g! * 0.587 + b! * 0.114);
      },
      [...png],
    );
  } finally {
    await decoder.close();
  }
}
