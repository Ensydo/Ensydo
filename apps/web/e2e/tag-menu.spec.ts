import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import { fromMore, holdToSelect, landed, setUp, tasks, test, touchAgain } from './helpers';
import type { Seeder } from './seed';

/**
 * The tag menu, everywhere it opens (NN9A03kT): it shows which tags are on (and on how many of
 * the selected tasks), each tag's colour, and stays open for more than one pick. Desktop: the
 * card's Tags dialog, a row's tag popover, the selection bar's Tag; phone: the card's tag sheet,
 * the selection bar's tag sheet.
 */

const seed = async (s: Seeder) =>
  s.open(
    await s.list('Project', {
      tasks: [
        { title: 'Plan trip', tags: ['travel'] },
        { title: 'Buy milk', tags: ['home', 'errand'] },
        { title: 'Fix bike', tags: ['home'] },
      ],
    }),
  );

const user = (name: string) =>
  `e2e-tagmenu-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

async function desktop(browser: Browser, name: string) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  const u = user(name);
  await setUp(a, u, seed);
  await expect(tasks(a)).toHaveCount(3);
  return { ctx, a };
}

async function phone(browser: Browser, name: string) {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const a = await ctx.newPage();
  const u = user(name);
  await setUp(a, u, seed);
  await expect(tasks(a)).toHaveCount(3);
  await touchAgain(a);
  return { ctx, a };
}

/** SHOTS=<dir>: a screenshot of the menu once it has settled */
const shot = async (a: Page, name: string) => {
  if (!process.env.SHOTS) return;
  await a.waitForTimeout(500);
  await a.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

const row = (a: Page, title: string) => tasks(a).filter({ hasText: title });
/** A tag's row in the menu */
const option = (menu: Locator, tag: string) =>
  menu.getByTestId('tag-option').filter({ has: menu.page().getByText(tag, { exact: true }) });
const tint = (classes: string | null) => classes?.match(/tint-h-\d+/)?.[0] ?? null;

/**
 * Every row of the menu has its tag's colour, as a dot in its icon's place (also the highlighted
 * row, whose own icons go grey). (Rows show one grey tag icon: the colours are the menu's and the
 * card's.)
 */
async function coloured(menu: Locator, tags: string[]) {
  const ground = (l: Locator) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
  for (const tag of tags) {
    const o = option(menu, tag);
    const dot = o.getByTestId('tag-dot');
    expect(tint(await dot.getAttribute('class')), tag).not.toBeNull();
    expect(await ground(dot), tag).not.toBe('rgba(0, 0, 0, 0)');
  }
}

/** Desktop menus mark a row `data-applied` all/some/none; phone sheets `data-pick="in"` */
async function expectOn(menu: Locator, tag: string, on: boolean) {
  const o = option(menu, tag);
  if ((await o.getAttribute('data-applied')) !== null)
    await expect(o).toHaveAttribute('data-applied', on ? 'all' : 'none');
  else if (on) await expect(o).toHaveAttribute('data-pick', 'in');
  else await expect(o).not.toHaveAttribute('data-pick', 'in');
}

/** A row's tag icon (one for all its tags) */
const tagsOf = (a: Page, title: string) => row(a, title).getByTestId('task-tags');
/** The tags a row's icon names (its label), none without one */
const tagNames = async (a: Page, title: string) => {
  const icon = tagsOf(a, title);
  if (!(await icon.count())) return [];
  return ((await icon.getAttribute('aria-label')) ?? '').replace(/^Tags: /, '').split(', ');
};

// @feature:tags.add
test("desktop: the card's tag menu ticks its tags, in their colours, and stays open", async ({
  browser,
}) => {
  const { ctx, a } = await desktop(browser, 'card');
  await row(a, 'Fix bike').getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await fromMore(a, 'more-tags');
  const menu = a.getByTestId('tag-dialog');
  await expect(menu).toBeVisible();
  // Its own tag first and ticked, then the others in use.
  await expect(menu.getByTestId('tag-option')).toHaveText(['home', 'errand', 'travel']);
  await expectOn(menu, 'home', true);
  await expectOn(menu, 'travel', false);
  await coloured(menu, ['home', 'travel', 'errand']);
  await shot(a, 'card');

  // A pick switches it on and the menu stays; picking again switches it off; nothing moves.
  await option(menu, 'travel').click();
  await expect(menu).toBeVisible();
  await expectOn(menu, 'travel', true);
  await expect(detail.getByTestId('tag')).toHaveText(['home', 'travel']);
  await option(menu, 'home').click();
  await expect(menu).toBeVisible();
  await expectOn(menu, 'home', false);
  await expect(detail.getByTestId('tag')).toHaveText(['travel']);
  await expect(menu.getByTestId('tag-option')).toHaveText(['home', 'errand', 'travel']);

  // A new one, typed, then another pick: still open.
  await menu.getByPlaceholder('Tag').fill('bike');
  await a.keyboard.press('Enter');
  await expect(detail.getByTestId('tag')).toHaveText(['travel', 'bike']);
  await expectOn(menu, 'bike', true);
  await option(menu, 'errand').click();
  await expect(detail.getByTestId('tag')).toHaveText(['travel', 'bike', 'errand']);
  await a.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(detail).toBeVisible();
  await ctx.close();
});

// @feature:tags.add
test("desktop: a row's tag menu ticks its tags and stays open", async ({ browser }) => {
  const { ctx, a } = await desktop(browser, 'row');
  await tagsOf(a, 'Buy milk').click();
  const menu = a.getByTestId('tag-popover');
  await expect(menu).toBeVisible();
  await expect(menu.getByTestId('tag-option')).toHaveText(['home', 'errand', 'travel']);
  await expectOn(menu, 'home', true);
  await expectOn(menu, 'errand', true);
  await expectOn(menu, 'travel', false);
  await coloured(menu, ['home', 'errand', 'travel']);
  await shot(a, 'row');

  // (Taking off the tag it opened at: it stays where it was, also once it's placed again.)
  await option(menu, 'home').click();
  await expect(menu).toBeVisible();
  await expect.poll(() => tagNames(a, 'Buy milk')).toEqual(['errand']);
  const before = (await menu.boundingBox())!;
  await a.setViewportSize({ width: 1279, height: 800 });
  await a.evaluate(() => {
    window.dispatchEvent(new Event('resize'));
    for (const el of document.querySelectorAll('[data-glass-scroller]'))
      el.dispatchEvent(new Event('scroll'));
  });
  await a.waitForTimeout(300);
  await expect.poll(async () => (await menu.boundingBox())?.y).toBeCloseTo(before.y, 0);
  await option(menu, 'travel').click();
  await expect(menu).toBeVisible();
  await expect.poll(() => tagNames(a, 'Buy milk')).toEqual(['errand', 'travel']);
  await expectOn(menu, 'home', false);
  await expectOn(menu, 'travel', true);
  await expect(menu.getByTestId('tag-option')).toHaveText(['home', 'errand', 'travel']);
  await a.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(a.getByTestId('task-detail')).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.batch-actions @feature:tags.add
test("desktop: the selection bar's tag menu says on how many, adds to all and takes off all", async ({
  browser,
}) => {
  const { ctx, a } = await desktop(browser, 'bar');
  for (const t of ['Plan trip', 'Buy milk', 'Fix bike'])
    await row(a, t)
      .getByTestId('task-title')
      .click({ modifiers: ['ControlOrMeta'] });
  const bar = a.getByTestId('batch-bar');
  await expect(bar.getByTestId('batch-count')).toHaveText('3');
  await bar.getByRole('button', { name: 'Add tag' }).click();
  const menu = a.getByTestId('tag-popover');
  await expect(menu).toBeVisible();
  // On some of them: how many, and no tick.
  await expect(option(menu, 'home')).toHaveAttribute('data-applied', 'some');
  await expect(option(menu, 'home').getByTestId('tag-count')).toHaveText('2/3');
  await expect(option(menu, 'travel').getByTestId('tag-count')).toHaveText('1/3');
  await expect(option(menu, 'errand').getByTestId('tag-count')).toHaveText('1/3');
  await coloured(menu, ['home', 'travel', 'errand']);
  await shot(a, 'bar');

  // Picking one on some puts it on all; the menu stays; again takes it off all.
  await option(menu, 'home').click();
  await expect(menu).toBeVisible();
  await expect(option(menu, 'home')).toHaveAttribute('data-applied', 'all');
  for (const t of ['Plan trip', 'Buy milk', 'Fix bike'])
    await expect.poll(() => tagNames(a, t)).toContain('home');
  await option(menu, 'travel').click();
  await expect(option(menu, 'travel')).toHaveAttribute('data-applied', 'all');
  await option(menu, 'home').click();
  await expect(option(menu, 'home')).toHaveAttribute('data-applied', 'none');
  for (const t of ['Plan trip', 'Buy milk', 'Fix bike']) {
    await expect.poll(() => tagNames(a, t)).not.toContain('home');
    await expect.poll(() => tagNames(a, t)).toContain('travel');
  }
  await expect.poll(() => tagNames(a, 'Buy milk')).toContain('errand');
  await expect(bar.getByTestId('batch-count')).toHaveText('3');
  await ctx.close();
});

// @feature:tags.add
test("phone: the card's tag sheet ticks its tags, in their colours, and stays open", async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'pcard');
  await row(a, 'Fix bike').getByTestId('task-title').tap();
  const detail = a.getByTestId('task-detail');
  await detail.getByTestId('detail-tags').tap();
  const sheet = a.getByTestId('tag-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('tag-option')).toHaveText(['home', 'errand', 'travel']);
  await expectOn(sheet, 'home', true);
  await expectOn(sheet, 'travel', false);
  await coloured(sheet, ['home', 'travel', 'errand']);
  await shot(a, 'phone-card');

  await option(sheet, 'travel').tap();
  await expect(sheet).toBeVisible();
  await expectOn(sheet, 'travel', true);
  await option(sheet, 'home').tap();
  await expect(sheet).toBeVisible();
  await expectOn(sheet, 'home', false);
  await expect(sheet.getByTestId('tag-option')).toHaveText(['home', 'errand', 'travel']);
  await expect.poll(() => tagNames(a, 'Fix bike')).toEqual(['travel']);
  // Each tap is saved and the sheet stays; Done only closes it (9Y3J7A58).
  await sheet.getByRole('button', { name: 'Done' }).tap();
  await expect(sheet).toHaveCount(0);
  await expect(detail).toBeVisible();
  await expect.poll(() => tagNames(a, 'Fix bike')).toEqual(['travel']);
  await ctx.close();
});

// @feature:tags.add
test("phone: the card's chips are one per tag, each with its colour, and open the tag sheet", async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'pchips');
  await row(a, 'Buy milk').getByTestId('task-title').tap();
  const chips = a.getByTestId('task-detail').getByTestId('detail-tags');
  await expect(chips).toHaveText(['home', 'errand']);
  for (const i of [0, 1])
    expect(tint(await chips.nth(i).getByTestId('tag-dot').getAttribute('class'))).not.toBeNull();
  await chips.nth(1).tap();
  await expect(a.getByTestId('tag-sheet')).toBeVisible();
  await ctx.close();
});

// @feature:tasks.batch-actions @feature:tags.add
test("phone: the selection bar's tag sheet says on how many, adds to all and takes off all", async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'pbar');
  const cdp = await ctx.newCDPSession(a);
  await holdToSelect(a, row(a, 'Buy milk').getByTestId('task-title'));
  // A short press on another row while picking adds it.
  const box = (await row(a, 'Plan trip').getByTestId('task-title').boundingBox())!;
  const point = [{ x: box.x + 20, y: box.y + box.height / 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point });
  await a.waitForTimeout(50);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const bar = a.getByTestId('batch-bar');
  await expect(bar.getByTestId('batch-count')).toHaveText('2');
  await landed(a);

  await bar.getByTestId('batch-tags').tap();
  const sheet = a.getByTestId('tag-sheet');
  await expect(sheet).toBeVisible();
  await expect(option(sheet, 'home').getByTestId('menu-trail')).toHaveText('1/2');
  await expect(option(sheet, 'travel').getByTestId('menu-trail')).toHaveText('1/2');
  await coloured(sheet, ['home', 'travel', 'errand']);
  await shot(a, 'phone-bar');

  await option(sheet, 'home').tap();
  await expect(sheet).toBeVisible();
  await expectOn(sheet, 'home', true);
  await expect(option(sheet, 'home').getByTestId('menu-trail')).toHaveCount(0);
  for (const t of ['Plan trip', 'Buy milk'])
    await expect.poll(() => tagNames(a, t)).toContain('home');
  await option(sheet, 'home').tap();
  await expectOn(sheet, 'home', false);
  for (const t of ['Plan trip', 'Buy milk'])
    await expect.poll(() => tagNames(a, t)).not.toContain('home');
  // The one not picked keeps its own.
  await expect.poll(() => tagNames(a, 'Fix bike')).toContain('home');
  await expect(bar.getByTestId('batch-count')).toHaveText('2');
  await ctx.close();
});
