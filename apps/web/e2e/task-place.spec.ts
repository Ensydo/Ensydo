import { expect, type Browser, type Page } from '@playwright/test';
import { localDay, phoneView, settled, setUp, tasks, test } from './helpers';

/**
 * Where an open task is (fIfRS3I6): at the start of its bottom row, its list's icon and name with
 * its section under it; a tap opens Move to. Opened away from its list, Move to leads to it
 * ("Show in <list> →"). What scrolls in the card runs on under that row, its scrollbar ending
 * above it.
 */

const NOTE = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of the notes`).join('\n\n');

const seed = (name: string) => async (a: Page) =>
  setUp(a, `e2e-task-place-${name}-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Projects', {
        sections: ['Doing', 'Review'],
        tasks: [
          {
            title: 'Write the notes',
            section: 'Doing',
            start: { date: localDay(0), time: null },
          },
          { title: 'Read the long notes', section: 'Doing', body: NOTE },
        ],
      }),
    ),
  );

async function phone(browser: Browser) {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await seed('phone')(a);
  return { ctx, a };
}

// @feature:tasks.move
test('phone: the place in the bottom row moves the task, and from Today leads to its list', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser);
  const row = tasks(a).filter({ hasText: 'Write the notes' });
  const card = a.getByTestId('inline-detail');
  const open = async () => {
    await row.getByTestId('task-title').tap();
    await expect(card.getByLabel('Title')).toHaveValue('Write the notes');
  };
  await open();
  const place = card.getByTestId('detail-place');
  await expect(place).toHaveText(/Projects\s*Doing/);
  // At the start of the bottom row, level with its ✓, below what's set on the task.
  const [p, save, chips] = await Promise.all([
    place.boundingBox(),
    card.getByTestId('detail-save').boundingBox(),
    card.getByTestId('detail-chips').boundingBox(),
  ]);
  expect(p!.x + p!.width).toBeLessThan(save!.x);
  expect(Math.abs(p!.y + p!.height / 2 - (save!.y + save!.height / 2))).toBeLessThan(4);
  expect(chips!.y + chips!.height).toBeLessThanOrEqual(p!.y + 1);

  // A tap: Move to, its own list's sections first.
  await place.tap();
  const sheet = a.getByTestId('place-sheet');
  await expect(sheet).toBeVisible();
  // Here, in its own list: nothing to show it in.
  await expect(sheet.getByTestId('detail-locate')).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Review', exact: true }).tap();
  await expect(sheet).toHaveCount(0);
  // (Moved, its card may close as it goes: then it's opened again where it went.)
  await expect(async () => {
    if (!(await card.isVisible())) await open();
    await expect(card.getByTestId('detail-place')).toHaveText(/Projects\s*Review/, {
      timeout: 1000,
    });
  }).toPass();

  await a.goBack();
  await expect(card).toHaveCount(0);

  // Away from its list (Today): the same place, and Move to leads to its list.
  await phoneView(a, 'Today');
  await open();
  await expect(card.getByTestId('detail-place')).toHaveText(/Projects\s*Review/);
  await card.getByTestId('detail-place').tap();
  await sheet.getByTestId('detail-locate').filter({ hasText: 'Show in Projects' }).tap();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Projects');
  await expect(card.getByLabel('Title')).toHaveValue('Write the notes');
  await ctx.close();
});

test('phone: what scrolls in the card has its scrollbar end above the bottom row', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser);
  const card = a.getByTestId('inline-detail');
  await tasks(a).filter({ hasText: 'Read the long notes' }).getByTestId('task-title').tap();
  await expect(card.getByLabel('Title')).toHaveValue('Read the long notes');
  await settled(a);
  const scroller = card.getByTestId('inline-scroll');
  expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight + 100)).toBe(true);
  // What scrolls runs on under the bottom row: its box reaches below the band's top…
  const band = (await card.locator('[data-place-band]').boundingBox())!;
  const box = (await scroller.boundingBox())!;
  expect(box.y + box.height).toBeGreaterThan(band.y + 1);
  // …but its scrollbar, shown as it scrolls, ends above it.
  await scroller.evaluate((el) => el.scrollBy(0, 200));
  const bar = a.getByTestId('touch-scrollbar');
  await expect.poll(() => bar.evaluate((el) => Number(getComputedStyle(el).opacity))).toBe(1);
  const track = (await bar.boundingBox())!;
  expect(track.height).toBeGreaterThan(40);
  expect(track.y + track.height).toBeLessThanOrEqual(band.y + 1);
  await ctx.close();
});

// @feature:tasks.move
test('desktop: the place opens Move to, and from Today leads to its list', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await seed('desk')(a);
  const row = tasks(a).filter({ hasText: 'Write the notes' });
  // (Opened in the side panel or in place, as the window has it: the same place either way.)
  const card = a.getByTestId('task-detail').filter({ visible: true });
  await row.getByTestId('task-title').click();
  await expect(card.getByLabel('Title')).toHaveValue('Write the notes');
  const place = card.getByTestId('detail-place');
  await expect(place).toHaveText(/Projects\s*Doing/);
  await place.click();
  const menu = a.getByTestId('move-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByTestId('detail-locate')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);

  await a
    .getByRole('link', { name: /^Today/ })
    .first()
    .click();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Today');
  await row.getByTestId('task-title').click();
  await card.getByTestId('detail-place').click();
  await menu.getByTestId('detail-locate').filter({ hasText: 'Show in Projects' }).click();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Projects');
  await expect(card.getByLabel('Title')).toHaveValue('Write the notes');
  await ctx.close();
});
