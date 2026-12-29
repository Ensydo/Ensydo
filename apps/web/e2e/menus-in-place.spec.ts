import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import {
  NOT_WARM,
  allLists,
  headerMore,
  setUp,
  sidewaysScrollers,
  tasks,
  test,
  touchAgain,
} from './helpers';

// Phones (Xt2CW60h): a menu opened from a button opens under that button, not as a bottom sheet;
// its pages and submenus take its place. Each menu opens one way: what's done to a task stays a
// sheet, and what opens from a sheet opens over it, the sheet staying.

async function phone(browser: Browser) {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const a = await ctx.newPage();
  await setUp(
    a,
    `e2e-menus-in-place-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) =>
      s.open(
        await s.list('Project', {
          tasks: [
            { title: 'Loose end', tags: ['errand'] },
            { title: 'Other end', tags: ['home'] },
          ],
        }),
      ),
  );
  await touchAgain(a);
  return { ctx, a };
}

const box = async (l: Locator) => (await l.boundingBox())!;

/** `menu` sits just under `button`, lined up with one of its sides, all of it in sight */
async function under(page: Page, menu: Locator, button: Locator) {
  const m = await box(menu);
  const b = await box(button);
  const vw = page.viewportSize()!.width;
  expect(m.y).toBeGreaterThanOrEqual(b.y + b.height);
  expect(m.y).toBeLessThan(b.y + b.height + 24);
  const left = Math.abs(m.x - Math.max(12, b.x)) <= 1;
  const right = Math.abs(m.x + m.width - Math.min(vw - 12, b.x + b.width)) <= 1;
  expect(left || right).toBe(true);
  await expect(menu).toBeInViewport({ ratio: 1 });
}

test("phone menus in place: a button's under it, a task's ⋯ a sheet with Tags over it", async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser);
  await test.step('a phone menu opens under its button, its pages in its place; a tap beside only closes it', async () => {
    const more = headerMore(a);
    await more.tap();
    const menu = a.getByTestId('list-sheet');
    await expect(menu).toHaveAttribute('data-in-place', '');
    await under(a, menu, more);
    // Narrower than the screen: a menu, not a sheet
    expect((await box(menu)).width).toBeLessThan(a.viewportSize()!.width - 60);

    // Copy & export turns the menu to its page, with a back row, where it was
    await a.getByTestId('list-sheet-copies').tap();
    await expect(a.getByTestId('list-sheet-back')).toBeVisible();
    await expect(menu.getByTestId('list-sheet-duplicate')).toBeVisible();
    await under(a, menu, more);
    await a.getByTestId('list-sheet-back').tap();
    await expect(a.getByTestId('list-sheet-copies')).toBeVisible();

    // A tap on a row beside it closes it, and doesn't open the row
    // (At its place: Playwright won't tap what's covered, and the menu's shade covers the row)
    const row = await box(tasks(a).filter({ hasText: 'Other end' }).getByTestId('task-title'));
    await a.touchscreen.tap(row.x + 10, row.y + row.height / 2);
    await expect(menu).toHaveCount(0);
    await expect(a.locator(`[data-testid="task-detail"]${NOT_WARM}`)).toHaveCount(0);

    // A filter chip's the same: under the chip, Back closes it
    const chip = a.getByTestId('tags-filter');
    await chip.tap();
    const tags = a.getByTestId('tags-filter-sheet');
    await expect(tags).toHaveAttribute('data-in-place', '');
    await under(a, tags, chip);
    await a.goBack();
    await expect(tags).toHaveCount(0);
  });

  await test.step("a task's ⋯ is a sheet, and its Tags opens over it: closing Tags is back at ⋯", async () => {
    await tasks(a).filter({ hasText: 'Loose end' }).getByTestId('task-title').tap();
    const detail = a.locator(`[data-testid="task-detail"]${NOT_WARM}`);
    await detail.getByTestId('detail-more').tap();
    const more = a.getByTestId('more-sheet');
    await expect(more).toBeVisible();
    await expect(more).not.toHaveAttribute('data-in-place', '');
    // It doesn't scroll sideways (J4Z80KOe: its hairline above More was wider than the sheet).
    expect(await sidewaysScrollers(more)).toEqual([]);
    await a.getByTestId('more-tags').tap();
    const tags = a.getByTestId('tag-sheet');
    await expect(tags).toBeVisible();
    await expect(more).toBeVisible();
    await a.goBack();
    await expect(tags).toHaveCount(0);
    await expect(more).toBeVisible();
  });
  await ctx.close();
});

// Its button isn't the header's last: lined up with it, the menu hung over the screen's left edge.
test('View opens with all of it on a narrow phone (AGvzrtMO)', async ({ browser }) => {
  const { ctx, a } = await phone(browser);
  await a.setViewportSize({ width: 360, height: 800 });
  await a.getByTestId('view-options').tap();
  const view = a.getByTestId('view-sheet');
  await expect(view).toHaveAttribute('data-in-place', '');
  await expect(view).toBeInViewport({ ratio: 1 });
  await ctx.close();
});

// New is a row of Browse's card, which closes as New opens: the row then stands below the screen,
// and a menu that measured again (the browser's bar coming in) went there with it (AGvzrtMO).
test("Browse's New stays in sight once Browse has closed under it", async ({ browser }) => {
  const { ctx, a } = await phone(browser);
  const lists = await allLists(a);
  await lists.getByTestId('sidebar-new').tap();
  const menu = a.getByTestId('new-sheet');
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect(a.getByTestId('nav-menu-places')).toHaveCount(0);

  await a.setViewportSize({ width: 390, height: 790 });
  // Measured again after the resize, not just not moved yet
  await a.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await expect(menu).toBeInViewport({ ratio: 1 });
  await menu.getByTestId('new-list').tap();
  await expect(a.getByTestId('list-editor')).toBeVisible();
  await ctx.close();
});

test(
  'Share opens with all of it in sight, not half open',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await phone(browser);
    await headerMore(a).tap();
    await a.getByTestId('list-sheet-share').tap();
    const share = a.getByTestId('share-dialog');
    await expect(share).toBeVisible();
    // Once it has slid in, its last row is in sight
    await expect(share.locator('[data-sheet-scroll] > *').last()).toBeInViewport({ ratio: 1 });
    await ctx.close();
  },
);
