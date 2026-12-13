import { expect, type Page } from '@playwright/test';
import { setUp, tasks, test } from './helpers';

/**
 * A task open in place on a desktop, enlarged, is the side panel and looks exactly as the task panel
 * does (the same pixels, the list beside it included). Light and dark, full Chromium (pixels).
 * (Its surface colours are chosen values, O9icEPVO: the visual gate's screenshots show them.)
 */

test.use({ channel: 'chromium' });

const many = Array.from({ length: 30 }, (_, i) => ({
  title: `Task ${i + 1}`,
  section: i > 3 ? 'Later' : undefined,
}));

/**
 * Two screenshots compared in the page (no `fetch` of data URLs: CSP): their sizes, and how many
 * pixels right of `fromX` differ by more than `tolerance` in any channel, and where. (Only the
 * counts come back: a 1280 × 800 image as a JSON array is 4 M numbers, and serialising two of
 * them took longer than the test's timeout on a busy runner, khtW57P5.)
 */
const compare = (page: Page, one: Buffer, two: Buffer, fromX: number, tolerance: number) =>
  page.evaluate(
    async ([b1, b2, fromX, tolerance]) => {
      const decode = async (b64: string) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const c = new OffscreenCanvas(img.width, img.height);
        const ctx = c.getContext('2d')!;
        ctx.drawImage(img, 0, 0);
        return {
          w: img.width,
          h: img.height,
          d: ctx.getImageData(0, 0, img.width, img.height).data,
        };
      };
      const x = await decode(b1);
      const y = await decode(b2);
      const where = { left: x.w, top: x.h, right: 0, bottom: 0 };
      let differ = 0;
      if (x.w === y.w && x.h === y.h)
        for (let i = 0; i < x.d.length; i += 4) {
          const p = i / 4;
          const px = p % x.w;
          if (px < fromX) continue;
          const most = Math.max(
            Math.abs(x.d[i]! - y.d[i]!),
            Math.abs(x.d[i + 1]! - y.d[i + 1]!),
            Math.abs(x.d[i + 2]! - y.d[i + 2]!),
          );
          if (most <= tolerance) continue;
          differ++;
          const py = Math.floor(p / x.w);
          where.left = Math.min(where.left, px);
          where.top = Math.min(where.top, py);
          where.right = Math.max(where.right, px);
          where.bottom = Math.max(where.bottom, py);
        }
      return { sizes: [x.w, x.h, y.w, y.h], differ, where };
    },
    [one.toString('base64'), two.toString('base64'), fromX, tolerance] as const,
  );

/** Until no finite animation runs */
const still = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter(
              (a) =>
                a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity,
            ).length,
      ),
    )
    .toBe(0);

for (const theme of ['light', 'dark'] as const) {
  test(
    `desktop, ${theme}: a task open in place, enlarged, is the task panel, pixel for pixel`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        colorScheme: theme,
      });
      // (The e2e helpers open tasks in the panel unless told otherwise)
      await ctx.addInitScript(() => {
        if (!sessionStorage.getItem('panel'))
          localStorage.setItem('ensydo:task-details', '"inline"');
      });
      const a = await ctx.newPage();
      await setUp(a, `e2e-inline-plain-d-${theme}-${Date.now()}`, async (s) => {
        s.open(await s.list('Long', { sections: ['Later'], tasks: many }));
      });
      await expect(a.locator('html')).toHaveAttribute('data-islands', '');
      await tasks(a).filter({ hasText: 'Task 3' }).first().click();
      const card = a.getByTestId('inline-detail');
      await expect(card).toBeVisible();
      await still(a);

      // Enlarged: the task panel apart (the redesign's G2, 1Gbh2nbZ)
      await card.getByRole('button', { name: 'Open in side panel' }).click();
      await expect(card).toBeHidden();
      await expect(a.getByTestId('detail-panel')).toBeVisible();
      // (The pointer off anything it lights: between the sidebar and the list)
      await a.mouse.move(290, 600);
      await a.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await still(a);
      const enlarged = await a.screenshot({ caret: 'hide', animations: 'disabled' });

      // The task panel itself, the same task, the list as it was
      await a.keyboard.press('Escape');
      await expect(a.getByTestId('detail-panel')).toBeHidden();
      await a.evaluate(() => {
        sessionStorage.setItem('panel', '1');
        localStorage.setItem('ensydo:task-details', '"panel"');
      });
      await a.reload();
      await tasks(a).filter({ hasText: 'Task 3' }).first().click();
      await expect(a.getByTestId('detail-panel')).toBeVisible();
      await a.mouse.move(290, 600);
      await a.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await still(a);
      const real = await a.screenshot({ caret: 'hide', animations: 'disabled' });

      // (The list and the panel: the sidebar's sync badge comes and goes on its own)
      const { sizes, differ, where } = await compare(a, enlarged, real, 290, 8);
      expect(sizes.slice(0, 2)).toEqual(sizes.slice(2));
      expect(
        differ,
        `pixels unlike the task panel's, in ${JSON.stringify(where)}`,
      ).toBeLessThanOrEqual(50);
      await ctx.close();
    },
  );
}
