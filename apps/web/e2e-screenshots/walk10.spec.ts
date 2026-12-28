// Scratch: the sidebar's, headings', filter editor's and view options' states, for the look comparison
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { setUp, openNavMenu, openViewSheet, tasks, shiftClock } from '../e2e/helpers';
import { atRest, lookOf, sameChance, sameUserIds } from './look';
const OUT = process.env.SCREENSHOTS_DIR!;
const phone = process.env.LOOK_CHECK === 'phone';
let n = 0;
async function shot(page: Page, name: string, both = false) {
  await atRest(page);
  await page.evaluate(() => {
    for (const a of document.getAnimations())
      if (a.effect?.getComputedTiming().iterations !== Infinity) a.finish();
  });
  for (const theme of both ? ['light', 'dark'] : ['light']) {
    await page.evaluate(
      (t) => document.documentElement.classList.toggle('dark', t === 'dark'),
      theme,
    );
    await atRest(page);
    const f = join(
      OUT,
      `${String(++n).padStart(3, '0')}-${name.replace(/\W+/g, '-').slice(0, 60)}.${theme}.png`,
    );
    mkdirSync(dirname(f), { recursive: true });
    await page.screenshot({ path: f });
    writeFileSync(`${f}.look.gz`, await lookOf(page));
  }
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
}
test('walk10', async ({ browser }) => {
  test.setTimeout(25 * 60_000);
  rmSync(OUT, { recursive: true, force: true });
  const ctx = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    hasTouch: phone,
    isMobile: phone,
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'Europe/Berlin',
  });
  await ctx.addInitScript(() => {
    localStorage.setItem('ensydo:tips', 'false');
    localStorage.setItem(
      'ensydo:started',
      JSON.stringify({ done: { guide: '2026-10-31T00:00:00.000Z' }, skipped: {}, hidden: null }),
    );
    document.addEventListener('DOMContentLoaded', () => {
      const s = document.createElement('style');
      s.textContent = '*{caret-color:transparent!important}[data-feedback]{display:none!important}';
      document.head.append(s);
    });
  });
  await shiftClock(ctx);
  await sameChance(ctx);
  sameUserIds();
  const a = await ctx.newPage();
  await setUp(a, 'walk', async (seed) => {
    const list = await seed.list('Errands', {
      sections: ['First', 'Second'],
      tasks: [
        { title: 'Loose #work' },
        { title: 'Buy stamps', section: 'First' },
        { title: 'Call Bob', section: 'Second' },
      ],
    });
    await seed.list('A list whose name is much too long for the sidebar', {
      tasks: [{ title: 'x' }],
    });
    seed.open(list);
  });
  const failed: string[] = [];
  const press = (l: import('@playwright/test').Locator) =>
    phone ? l.tap({ timeout: 4000 }) : l.click({ timeout: 4000 });
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      failed.push(`${name}: ${(e as Error).message.split('\n').slice(0, 3).join(' ')}`);
      await shot(a, `failed-${name}`);
    }
  };
  /** Hovers and focuses each, and presses it when `reopen` can bring the place back */
  const each = async (
    name: string,
    all: import('@playwright/test').Locator,
    reopen?: () => Promise<unknown>,
    max = 40,
  ) => {
    const count = Math.min(await all.count(), max);
    for (let i = 0; i < count; i++)
      await step(`${name}-${i}`, async () => {
        const b = all.nth(i);
        if (!(await b.count())) return;
        if (!phone) {
          await b.hover({ timeout: 2000 });
          await shot(a, `${name}-${i}-hover`, i < 4);
        }
        await b.evaluate((e) => (e as HTMLElement).focus({ focusVisible: true } as FocusOptions));
        await shot(a, `${name}-${i}-focus`);
        if (!reopen) return;
        await press(b);
        await a.mouse.move(700, 790);
        await shot(a, `${name}-${i}-pressed`, i % 3 === 0);
        await reopen();
      });
  };
  await expect(tasks(a)).toHaveCount(3);
  await shot(a, 'list', true);
  // Section headings
  await each('toggle', a.locator('[data-section-toggle]'), async () => {}, 4);
  await each('toggle-back', a.locator('[data-section-toggle]'), async () => {}, 4);
  if (!phone) await each('section-add', a.getByTestId('section-add'));
  await each('section-menu', a.getByRole('button', { name: 'Section menu' }), async () => {
    await a.keyboard.press('Escape');
    await a.waitForTimeout(300);
  });
  await step('rename', async () => {
    await press(a.getByRole('button', { name: 'Section menu' }).first());
    await press(a.getByText('Rename', { exact: false }).last());
    await expect(a.getByLabel('Section name')).toBeVisible();
    await shot(a, 'rename', true);
    await a.keyboard.press('Escape');
  });
  // View options
  const view = async () => {
    if (phone) return openViewSheet(a);
    const menu = a.getByTestId('view-options-menu');
    if (!(await menu.isVisible())) await a.getByTestId('view-options').click();
    await expect(menu).toBeVisible();
    return menu;
  };
  await step('view', async () => {
    const box = await view();
    await shot(a, 'view', true);
    if (await a.getByTestId('view-more').count()) await press(a.getByTestId('view-more'));
    await shot(a, 'view-more', true);
    await each('view', box.locator('button:visible'), async () => {
      if (await a.locator('[data-slot=select-content]').count()) await a.keyboard.press('Escape');
      await a.waitForTimeout(200);
      await view();
    });
    await shot(a, 'view-changed', true);
    await each('view-again', box.locator('button:visible'));
    // Sorted by something: its direction beside it
    await press(box.locator('[data-slot=select-trigger]').first());
    await press(a.locator('[data-slot=select-item]').nth(1));
    await shot(a, 'view-sorted', true);
    await each('view-sorted', box.getByTestId('view-order'), async () => {}, 2);
    await each('defaults', box.getByTestId('view-defaults').locator('button'));
    for (let i = 0; i < 3; i++) await a.keyboard.press('Escape');
    await a.waitForTimeout(400);
  });
  await step('board', async () => {
    const box = await view();
    await press(box.getByRole('radio', { name: /Board/ }));
    await view();
    if (!(await a.getByRole('group', { name: /Cards show|show/i }).count()))
      await press(a.getByTestId('view-more'));
    await shot(a, 'board-view', true);
    await each('board-view', box.locator('[aria-pressed]:visible'), async () => {});
    await press(box.getByRole('radio', { name: /List/ }).first());
    for (let i = 0; i < 3; i++) await a.keyboard.press('Escape');
    await a.waitForTimeout(400);
  });
  // The filter editor, from the sidebar's New (phones: Browse's)
  const browse = async () => {
    if (phone) await openNavMenu(a, 'places');
  };
  const editor = a.getByRole('dialog').filter({ has: a.getByTestId('filter-name') });
  await step('filter', async () => {
    await browse();
    const fresh = a.locator(
      '[data-testid=sidebar-new]:visible, [data-testid^=new-][aria-haspopup]:visible',
    );
    await shot(a, 'before-new', true);
    await fresh.first().hover();
    await shot(a, 'new-hover', true);
    await press(fresh.first());
    await shot(a, 'new-open', true);
    await press(a.getByTestId('new-filter').last());
    await expect(editor).toBeVisible();
    await shot(a, 'filter-editor', true);
    await a.getByTestId('filter-name').fill('Urgent work');
    await shot(a, 'filter-named', true);
    await each(
      'filter',
      editor.locator('button:not([type=submit]):visible'),
      async () => {
        if (!(await a.getByTestId('filter-name').isVisible())) await a.keyboard.press('Escape');
        await a.waitForTimeout(200);
      },
      12,
    );
    await press(a.getByTestId('filter-save'));
    await a.waitForTimeout(500);
    await shot(a, 'filter-saved', true);
  });
  // An area
  await step('area', async () => {
    await browse();
    await press(
      a
        .locator('[data-testid=sidebar-new]:visible, [data-testid^=new-][aria-haspopup]:visible')
        .first(),
    );
    await press(a.getByTestId('new-area').last());
    await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill('House');
    await shot(a, 'area-editor', true);
    await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
    await a.waitForTimeout(500);
    await browse();
    await shot(a, 'sidebar', true);
  });
  const column = phone
    ? a.getByTestId('nav-menu-places')
    : a.locator('[data-slot=sidebar], [data-sidebar=sidebar]').last();
  await step('sidebar', async () => {
    await each('fold', column.getByTestId('fold-area'), async () => {}, 3);
    await each('unfold', column.getByTestId('fold-area'), async () => {}, 3);
    await each('filters', column.locator('[data-testid=filters-fold], [data-testid=filters-new]'));
    await each('fold-filters', column.getByTestId('filters-fold'), async () => {}, 1);
    await each('unfold-filters', column.getByTestId('filters-fold'), async () => {}, 1);
    await each('rows', column.locator('a:visible, button:visible'), undefined, 50);
  });
  await shot(a, 'end', true);
  writeFileSync(join(OUT, 'failed.txt'), failed.join('\n'));
  console.log(n, 'shots', failed);
});
