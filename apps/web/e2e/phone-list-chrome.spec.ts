import { expect, type Page } from '@playwright/test';
import { test, settled, setUp, tasks } from './helpers';

// A phone's list and the chrome over it: the room under the last task past the nav pill, Undo's
// Undo card included (pi19zwsK), and a scrollbar while the list scrolls (YfRgQ4nY).

const TITLES = Array.from({ length: 30 }, (_, i) => `Errand ${i + 1}`);

async function phone(browser: import('@playwright/test').Browser, user: string) {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const a = await ctx.newPage();
  await setUp(a, `${user}-${Date.now()}`, async (s) =>
    s.open(await s.list('Errands', { tasks: TITLES.map((title) => ({ title })) })),
  );
  await expect(tasks(a)).toHaveCount(TITLES.length);
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  return { ctx, a };
}

/** The view's scroller */
const list = (a: Page) => a.locator('[data-list-pane] [data-glass-scroller]');

test(
  'phone: with Undo on its card above the bar, the last task scrolls up clear of the pill, with room to spare (pi19zwsK)',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await phone(browser, 'e2e-nav-room');
    const card = a.locator('nav [data-testid=undo-dock]');
    // Ticked: Undo on its card above the bar. (A finger on it holds its time.)
    await tasks(a).filter({ hasText: 'Errand 1' }).first().getByRole('checkbox').tap();
    await expect(card.getByTestId('undo')).toBeVisible();
    await card.dispatchEvent('pointerdown', { pointerType: 'touch' });

    // The list at its end: its last task wholly above the card, and more room than that.
    await list(a).evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
    const last = tasks(a).last();
    await expect(last).toContainText('Errand 30');
    await expect
      .poll(async () => {
        await list(a).evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
        const [row, top] = [(await last.boundingBox())!, (await card.boundingBox())!];
        // How far above the card's top the last row ends, in rows
        return (top.y - (row.y + row.height)) / row.height;
      })
      .toBeGreaterThanOrEqual(0.5);
    await ctx.close();
  },
);

test(
  'phone: at the list’s end the last task comes out from under + floating above the bar (eL4NR16K)',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await phone(browser, 'e2e-nav-room-plus');
    const last = tasks(a).last();
    await expect(last).toContainText('Errand 30');
    await expect
      .poll(async () => {
        await list(a).evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
        const [row, plus] = [
          (await last.boundingBox())!,
          (await a.getByTestId('fab-add').boundingBox())!,
        ];
        return row.y + row.height <= plus.y;
      })
      .toBe(true);
    await ctx.close();
  },
);

test(
  'phone: Undo’s card leaving doesn’t pull the list down while it’s at its end (pi19zwsK)',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await phone(browser, 'e2e-nav-room-keep');
    const card = a.locator('nav [data-testid=undo-dock]');
    await tasks(a).filter({ hasText: 'Errand 1' }).first().getByRole('checkbox').tap();
    await expect(card.getByTestId('undo')).toBeVisible();
    const last = tasks(a).last();
    // At the end, with the room for the card in.
    await expect
      .poll(async () => {
        await list(a).evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
        const [row, top] = [(await last.boundingBox())!, (await card.boundingBox())!];
        return row.y + row.height <= top.y;
      })
      .toBe(true);
    const at = (await last.boundingBox())!.y;
    // Undo times out and its card goes: the rows stay where they are.
    await expect(card).toHaveCount(0, { timeout: 15_000 });
    // (The glass measures the page again in the frame after the card went: its ResizeObserver note.)
    await a.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    await settled(a);
    expect(Math.abs((await last.boundingBox())!.y - at)).toBeLessThan(1);
    await ctx.close();
  },
);

test(
  'phone: a scrollbar shows while the list scrolls, between the header and the pill, and goes once it rests (YfRgQ4nY)',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await phone(browser, 'e2e-scroll-bar');
    const bar = a.getByTestId('scroll-indicator');
    const thumb = a.getByTestId('scroll-indicator-thumb');
    const opacity = () => bar.evaluate((el) => Number(getComputedStyle(el).opacity));
    // At rest: none.
    await expect.poll(opacity).toBe(0);

    // Scrolled down a way: the thumb shows at the screen's right edge, between the header and the
    // nav pill.
    const box = (await list(a).boundingBox())!;
    await list(a).evaluate((el) => el.scrollBy({ top: 300, behavior: 'instant' }));
    await expect.poll(opacity).toBe(1);
    const head = (await a.locator('[data-list-pane] > [data-page-top]').boundingBox())!;
    const nav = (await a.getByTestId('nav-bar').boundingBox())!;
    const track = (await bar.boundingBox())!;
    expect(track.y).toBeGreaterThanOrEqual(head.y + head.height);
    expect(track.y + track.height).toBeLessThanOrEqual(nav.y);
    expect(track.x + track.width).toBeGreaterThan(box.x + box.width - 12);
    // It follows the scroll: further down the list, further down the track.
    const at = async () => {
      const t = (await thumb.boundingBox())!;
      return t.y - track.y;
    };
    const before = await at();
    await list(a).evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
    await expect.poll(at).toBeGreaterThan(before);
    await expect
      .poll(async () => {
        const t = (await thumb.boundingBox())!;
        return Math.abs(t.y + t.height - (track.y + track.height));
      })
      .toBeLessThan(2);

    // At rest again: it fades out.
    await expect.poll(opacity, { timeout: 5_000 }).toBe(0);
    await ctx.close();
  },
);
