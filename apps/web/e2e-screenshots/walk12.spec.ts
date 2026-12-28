// Scratch: checklist, search, undo and colour states, for the look comparison
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { setUp, tasks, shiftClock, touchAgain } from '../e2e/helpers';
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
test('walk12', async ({ browser }) => {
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
      s.textContent =
        '*{caret-color:transparent!important}html:not([data-undo]) [data-feedback]{display:none!important}';
      document.head.append(s);
    });
  });
  await shiftClock(ctx);
  await sameChance(ctx);
  sameUserIds();
  const a = await ctx.newPage();
  await setUp(a, 'walk12', async (seed) => {
    const list = await seed.list('Errands', {
      sections: ['First', 'Second'],
      tasks: [
        { title: 'Buy stamps', tags: ['work'], section: 'First' },
        { title: 'Call Bob', body: 'about the stamps', section: 'Second' },
        ...Array.from({ length: 30 }, (_, i) => ({ title: `Row ${i}`, section: 'Second' })),
      ],
    });
    await seed.list('Elsewhere', { tasks: ['Parcel'] });
    await seed.tasks(seed.inbox, [{ title: 'Water the plants', tags: ['home'] }]);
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
  /** What's there now, its clocks stopped a second in (the time left to undo) */
  const now = async (name: string) => {
    await a.evaluate(() => {
      document.documentElement.dataset.undo = '';
      for (const x of document.getAnimations()) {
        x.pause();
        if (x.effect?.getComputedTiming().duration) x.currentTime = 1000;
      }
    });
    for (const theme of ['light', 'dark']) {
      await a.evaluate(
        (t) => document.documentElement.classList.toggle('dark', t === 'dark'),
        theme,
      );
      const f = join(OUT, `${String(++n).padStart(3, '0')}-${name}.${theme}.png`);
      mkdirSync(dirname(f), { recursive: true });
      await a.screenshot({ path: f });
      writeFileSync(`${f}.look.gz`, await lookOf(a));
    }
    await a.evaluate(() => {
      document.documentElement.classList.remove('dark');
      delete document.documentElement.dataset.undo;
      for (const x of document.getAnimations()) x.play();
    });
  };
  const row = (t: string) => tasks(a).filter({ hasText: t }).getByTestId('task-title');
  await expect(row('Buy stamps')).toBeVisible();
  if (phone) await touchAgain(a);
  await shot(a, 'list', true);

  // The title's section, scrolled to the second
  await step('section', async () => {
    await row('Row 29').scrollIntoViewIfNeeded();
    const s = a.getByTestId(phone ? 'island-section' : 'header-section').first();
    await expect(s).toBeVisible({ timeout: 4000 });
    await each('section', s, async () => {
      await a.keyboard.press('Escape');
      await a.waitForTimeout(300);
    });
    await row('Buy stamps').scrollIntoViewIfNeeded();
  });
  // Add rows
  await each('add', a.locator('[data-testid^=add-row]:visible'), undefined, 8);

  // The checklist
  await step('checklist', async () => {
    await press(row('Buy stamps'));
    await press(a.getByTestId('checklist-toggle').first());
    const add = a.getByTestId('checklist-add').first();
    await expect(add).toBeFocused();
    await shot(a, 'checklist-new', true);
    for (const t of [
      'Milk',
      'Bread',
      'A line that is so long it has to wrap onto another one, twice even, on a phone',
      'Eggs',
    ]) {
      await add.fill(t);
      await add.press('Enter');
    }
    const items = a.getByTestId('checklist-item');
    await expect(items).toHaveCount(4);
    await shot(a, 'checklist', true);
    if (!phone) {
      await items.nth(1).hover();
      await shot(a, 'checklist-hover', true);
      await each('checklist-delete', items.nth(1).getByTestId('checklist-delete'));
      await each('checklist-grip', items.nth(1).locator('[data-grip]'));
    }
    await each('checklist-line', items.locator('textarea'));
    await each('checklist-tick', items.getByRole('checkbox'), undefined, 1);
    await press(items.first().getByRole('checkbox'));
    await expect(a.getByTestId('checklist-done')).toBeVisible();
    await a.waitForTimeout(800);
    await each('checklist-done', a.getByTestId('checklist-done'), async () => {}, 1);
    await each('checklist-done-back', a.getByTestId('checklist-done'), async () => {}, 1);
    await shot(a, 'checklist-after', true);
  });
  await step('close', async () => {
    await a.keyboard.press('Escape');
    await a.keyboard.press('Escape');
    await a.waitForTimeout(500);
    await shot(a, 'closed');
  });

  // Search
  if (phone) {
    const go = a.getByTestId('fab-go');
    await step('float', async () => {
      await go.tap();
      await expect(a.getByTestId('nav-menu-go').getByTestId('nav-search')).toBeVisible();
      await shot(a, 'go', true);
      await go.tap();
      const input = a.getByTestId('fs-input');
      await expect(input).toBeFocused();
      await shot(a, 'float', true);
      await each(
        'float-button',
        a.getByTestId('fs-float').locator('button:visible'),
        undefined,
        12,
      );
      await input.fill('stamps');
      await expect(a.getByTestId('fs-result').first()).toBeVisible();
      await a.waitForTimeout(600);
      await shot(a, 'float-found', true);
      await each('float-found', a.getByTestId('fs-float').locator('button:visible'), undefined, 12);
      await input.fill('');
      await a.getByTestId('fs-filter-button').tap();
      await shot(a, 'float-kinds', true);
      await a.getByTestId('fs-filter-kind').first().tap();
      await shot(a, 'float-options', true);
      const option = a.getByTestId('fs-option').first();
      if (await option.count()) await option.tap();
      await shot(a, 'float-chip', true);
      await each('float-chip', a.getByTestId('fs-float').locator('button:visible'), undefined, 6);
      await input.fill('stamps');
      await a.waitForTimeout(600);
      await a.getByTestId('fs-result').first().tap();
      await a.waitForTimeout(600);
      await shot(a, 'float-opened');
      await a.keyboard.press('Escape');
      await a.waitForTimeout(500);
    });
    await step('recents', async () => {
      await go.tap();
      await shot(a, 'recents', true);
      await each('recent', a.getByTestId('nav-menu-go').locator('button:visible'), undefined, 12);
      await a.keyboard.press('Escape');
      await a.waitForTimeout(500);
    });
  } else {
    await step('dialog', async () => {
      await a.getByTestId('sidebar-search').click();
      const d = a.getByTestId('search-dialog');
      const input = d.getByTestId('search-input');
      await expect(input).toBeVisible();
      await shot(a, 'dialog', true);
      await each('dialog-button', d.locator('button:visible'), undefined, 12);
      await input.fill('stamps');
      await expect(d.getByTestId('search-task').first()).toBeVisible();
      await a.waitForTimeout(600);
      await shot(a, 'dialog-found', true);
      await input.fill('#work ');
      await a.waitForTimeout(400);
      await shot(a, 'dialog-tag', true);
      await each('dialog-chip', d.getByTestId('search-filter-chip').locator('button'));
      await d.getByTestId('search-filter-button').click();
      await shot(a, 'dialog-kinds', true);
      await each('dialog-kind', d.locator('button:visible'), undefined, 8);
      await d.getByTestId('search-keys-tips').click();
      await shot(a, 'dialog-tips', true);
      await a.keyboard.press('Escape');
      await a.keyboard.press('Escape');
      await a.waitForTimeout(400);
    });
  }

  // Undo: done, deleted, moved
  await step('undo-done', async () => {
    await press(tasks(a).filter({ hasText: 'Call Bob' }).getByRole('checkbox'));
    await expect(a.getByTestId('undo').first()).toBeAttached();
    await a.waitForTimeout(400);
    await now('undo-done');
    if (!phone) {
      await a.evaluate(() => (document.documentElement.dataset.undo = ''));
      for (const id of ['undo', 'feedback-action', 'undo-show'])
        if (await a.getByTestId(id).count()) {
          await a.getByTestId(id).first().hover();
          await now(`undo-hover-${id}`);
          await a.evaluate(() => (document.documentElement.dataset.undo = ''));
        }
    }
    await a.evaluate(() => (document.documentElement.dataset.undo = ''));
    await press(a.getByTestId('undo').first());
    await a.waitForTimeout(500);
    await shot(a, 'undone');
  });
  await step('undo-moved', async () => {
    await press(row('Buy stamps'));
    await press(a.getByTestId('detail-place').first());
    await press(a.getByTestId('move-target').filter({ hasText: 'Elsewhere' }).first());
    await a.waitForTimeout(400);
    if (phone) {
      await a.keyboard.press('Escape');
      await a.waitForTimeout(600);
    }
    await now('undo-moved');
    await a.evaluate(() => (document.documentElement.dataset.undo = ''));
    if (!phone) {
      await a.getByTestId('undo-show').first().hover();
      await now('undo-moved-hover');
      await a.evaluate(() => (document.documentElement.dataset.undo = ''));
    }
    await press(a.getByTestId('undo-show').first());
    await a.waitForTimeout(600);
    await shot(a, 'followed', true);
    await a.keyboard.press('Escape');
    await a.waitForTimeout(400);
  });

  // The tag's page: its colour
  await step('tag', async () => {
    const { origin } = new URL(a.url());
    await a.goto(`${origin}/tag/work`);
    const icon = a.getByTestId('tag-colour');
    await expect(icon).toBeVisible();
    await shot(a, 'tag', true);
    await each('tag-icon', icon);
    await press(icon);
    const c = a.getByTestId('color-swatches').first();
    await expect(c).toBeVisible();
    await shot(a, 'colours', true);
    await each('swatch', c.getByRole('button'), undefined, 14);
    await each('swatch-radio', c.getByRole('radio'), undefined, 14);
    await press(c.getByTestId('color-custom'));
    await shot(a, 'colour-custom', true);
    await each('thumb', c.getByRole('slider'));
    await a.keyboard.press('ArrowRight');
    await a.keyboard.press('ArrowRight');
    await shot(a, 'colour-moved', true);
  });
  await shot(a, 'end', true);
  writeFileSync(join(OUT, 'failed.txt'), failed.join('\n'));
  console.log(n, 'shots', failed);
});
