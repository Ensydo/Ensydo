// Scratch: rows, bubbles, sidebar choices, for the look comparison
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { createHabit } from '@ensydo/kernel';
import { setUp, tasks, localDay, shiftClock, touchAgain, phoneTool } from '../e2e/helpers';
import { atRest, lookOf, sameChance, sameUserIds } from './look';
const OUT = process.env.SCREENSHOTS_DIR!;
const phone = process.env.LOOK_CHECK === 'phone';
let n = 0;
let ids = false;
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
test('walk14', async ({ browser }) => {
  test.setTimeout(25 * 60_000);
  rmSync(OUT, { recursive: true, force: true });
  const failed: string[] = [];
  const open = async (
    name: string,
    started: object,
    seedIt?: NonNullable<Parameters<typeof setUp>[2]>,
  ) => {
    const ctx = await browser.newContext({
      viewport: phone ? { width: 390, height: 844 } : { width: 1400, height: 900 },
      hasTouch: phone,
      isMobile: phone,
      reducedMotion: 'reduce',
      locale: 'en-US',
      timezoneId: 'Europe/Berlin',
    });
    await ctx.addInitScript((st) => {
      if (!sessionStorage.getItem('w')) {
        sessionStorage.setItem('w', '1');
        localStorage.setItem('ensydo:tips', 'false');
        localStorage.setItem('ensydo:started', JSON.stringify(st));
      }
      document.addEventListener('DOMContentLoaded', () => {
        const s = document.createElement('style');
        s.textContent = '*{caret-color:transparent!important}';
        document.head.append(s);
      });
    }, started);
    await shiftClock(ctx);
    await sameChance(ctx);
    if (!ids) sameUserIds();
    ids = true;
    const a = await ctx.newPage();
    await setUp(a, name, seedIt);
    if (phone) await touchAgain(a);
    return { a, ctx };
  };
  const press = (l: Locator) => (phone ? l.tap({ timeout: 4000 }) : l.click({ timeout: 4000 }));
  const step = async (a: Page, name: string, fn: () => Promise<unknown>) => {
    try {
      const over = new Promise((_, no) => setTimeout(() => no(new Error('over 90 s')), 90_000));
      await Promise.race([fn(), over]);
    } catch (e) {
      failed.push(`${name}: ${(e as Error).message.split('\n').slice(0, 3).join(' ')}`);
      await shot(a, `failed-${name}`);
    }
  };
  const each = async (a: Page, name: string, all: Locator, max = 12) => {
    const count = Math.min(await all.count(), max);
    if (!count) failed.push(`${name}: none`);
    for (let i = 0; i < count; i++)
      await step(a, `${name}-${i}`, async () => {
        const b = all.nth(i);
        if (!(await b.count())) return;
        if (!phone) {
          await b.hover({ timeout: 2000 });
          await shot(a, `${name}-${i}-hover`, i < 3);
        }
        await b.evaluate((e) => (e as HTMLElement).focus({ focusVisible: true } as FocusOptions));
        await shot(a, `${name}-${i}-focus`, i < 3);
      });
  };
  const GUIDED = { done: { guide: '2026-10-31T00:00:00.000Z' }, skipped: {}, hidden: null };

  // The guide: the empty list, its examples, the bubble
  {
    const { a, ctx } = await open('walk14a', { done: {}, skipped: {}, hidden: null });
    await step(a, 'guide', async () => {
      await expect(a.getByTestId('empty-guide')).toBeVisible({ timeout: 8000 });
      await shot(a, 'empty-guide', true);
      await each(a, 'example', a.getByTestId('guide-example'));
      await press(a.getByTestId('guide-example').first());
      await expect(a.getByTestId('guide')).toBeVisible({ timeout: 8000 });
      await shot(a, 'bubble', true);
      await each(a, 'bubble-buttons', a.getByTestId('guide').locator('button'));
      await each(a, 'try', a.getByTestId('guide-try'));
      const go = a.getByTestId('guide-go');
      if (await go.count()) await press(go);
      await a.keyboard.press('Enter');
      await a.waitForTimeout(800);
      await shot(a, 'bubble-next', true);
      const quiet = a.getByTestId('guide-quiet');
      if (await quiet.count()) await press(quiet);
      await a.waitForTimeout(800);
      await shot(a, 'started', true);
      const fold = a.getByTestId('start-fold');
      if (await fold.count()) {
        await each(a, 'start-fold', fold);
        await press(fold);
      }
      await each(a, 'start-toggle', a.getByTestId('start-toggle'));
      await press(a.getByTestId('start-toggle'));
      await shot(a, 'start-open', true);
    });
    await ctx.close();
  }
  const { a, ctx } = await open(
    'walk14',
    { ...GUIDED, hidden: '2026-10-31T00:00:00.000Z' },
    async (s) => {
      const home = await s.list('Home', {
        tasks: [
          { title: 'Mop', tags: ['work', 'home'] },
          { title: 'Shop' },
          { title: 'Recipe', kind: 'note' },
          { title: 'Reminded', start: { date: localDay(-1), time: '09:00' }, reminders: [0] },
        ],
      });
      await s.list('Errands', { tasks: [{ title: 'Post' }] });
      await createHabit(
        s.engine,
        { name: 'Water the plants', order: 'a0', startDate: localDay(-3) },
        home.id,
      );
      await createHabit(s.engine, { name: 'Stretch', order: 'a1', startDate: localDay(-3) }, null);
      s.open(home.path);
    },
  );
  await expect(tasks(a).filter({ hasText: 'Mop' })).toBeVisible();
  const esc = async () => {
    await a.keyboard.press('Escape');
    await a.waitForTimeout(300);
  };
  await step(a, 'kinds', async () => {
    await press(a.getByTestId('kind-filter'));
    await expect(a.getByTestId('kind-filter-row').first()).toBeVisible();
    await shot(a, 'kinds', true);
    await each(a, 'kind-buttons', a.locator('[data-testid=kind-filter-row] button'));
    await press(a.getByTestId('kind-filter-focus').first());
    await shot(a, 'kind-focused', true);
    await press(a.getByTestId('kind-filter-focus').first());
    await press(a.getByTestId('kind-filter-eye').first());
    await shot(a, 'kind-hidden', true);
    await press(a.getByTestId('kind-filter-eye').first());
    await esc();
  });
  await step(a, 'batch', async () => {
    const first = tasks(a).filter({ hasText: 'Mop' });
    if (phone) {
      await first.getByTestId('task-title').click({ button: 'right' });
      await press(a.getByRole('menuitem', { name: 'Select' }).first());
    } else {
      await first.getByTestId('task-title').click({ modifiers: ['Control'] });
      await tasks(a)
        .filter({ hasText: 'Shop' })
        .getByTestId('task-title')
        .click({ modifiers: ['Control'] });
    }
    await expect(a.getByTestId('batch-clear')).toBeVisible({ timeout: 4000 });
    await shot(a, 'batch', true);
    await each(a, 'batch-clear', a.getByTestId('batch-clear'));
    await press(a.getByTestId('batch-clear'));
  });
  const tool = async (id: 'habits' | 'calendar' | 'updates') => {
    if (phone) await phoneTool(a, id);
    else if (id === 'updates') await a.getByTestId('sidebar-updates').click();
    else await a.getByTestId(`tool-${id}`).click();
  };
  await step(a, 'calendar', async () => {
    await tool('calendar');
    if (!phone) {
      const col = a.getByTestId('calendar-sidebar');
      await expect(col.getByTestId('show-status')).toBeVisible({ timeout: 6000 });
      await shot(a, 'cal-rows', true);
      await each(a, 'cal-layer', col.locator('[data-testid=calendar-layer] button'));
      await press(col.getByTestId('calendar-layer').first().getByRole('switch'));
      await each(a, 'cal-status', col.locator('[data-testid=show-status] button'));
      await shot(a, 'cal-hidden', true);
      await press(col.getByTestId('show-all'));
      await press(a.getByTestId('calendar-plan'));
      await expect(a.getByTestId('calendar-tray')).toBeVisible();
      await press(a.getByTestId('tray-filters'));
      await expect(a.getByTestId('tray-filter-list').first()).toBeVisible();
      await shot(a, 'tray-filter', true);
      await each(a, 'tray-filter-list', a.getByTestId('tray-filter-list'), 3);
      await each(a, 'tray-tag', a.locator('button[aria-pressed]').filter({ hasText: /^#/ }));
      await press(a.getByTestId('tray-filter-list').nth(1));
      await press(a.locator('button[aria-pressed]').filter({ hasText: /^#/ }).first());
      await shot(a, 'tray-filter-on', true);
      await esc();
      await each(a, 'tray-chip', a.locator('[data-testid=tray-chips] button'));
      await shot(a, 'tray-chips', true);
    } else {
      await a.waitForTimeout(500);
      await shot(a, 'cal', true);
    }
  });
  await step(a, 'habits', async () => {
    await tool('habits');
    await a.waitForTimeout(500);
    await shot(a, 'habits', true);
    if (!phone) {
      const solo = a.locator('[data-show-solo]');
      await each(a, 'solo', solo, 3);
      if (await solo.count()) {
        await solo.first().click();
        await a.mouse.move(700, 880);
        await shot(a, 'solo-on', true);
        await solo.first().hover();
        await shot(a, 'solo-on-hover', true);
        await solo.first().click();
      }
      await each(a, 'fold', a.locator('[data-show-fold]'), 3);
    }
    await press(a.getByTestId('habit').filter({ hasText: 'Stretch' }).first());
    await press(a.getByTestId('habit-detail').getByTestId('habit-share'));
    const sheet = a.getByTestId('habit-move');
    await expect(sheet).toBeVisible();
    await shot(a, 'share', true);
    await each(a, 'someone', sheet.getByTestId('habit-share-someone-new'));
    await press(sheet.getByTestId('habit-share-someone-new'));
    await sheet.locator('input[type=email]').fill('person@example.com');
    await a.keyboard.press('Enter');
    await a.waitForTimeout(300);
    await shot(a, 'share-person', true);
    await each(a, 'person', sheet.getByTestId('habit-share-person'));
    await press(sheet.getByTestId('habit-share-person').first());
    await shot(a, 'share-person-toggled', true);
    await press(sheet.getByTestId('habit-share-way-list'));
    await each(a, 'place', sheet.getByTestId('habit-move-place'));
    await press(sheet.getByTestId('habit-move-place'));
    await shot(a, 'place-open', true);
    await esc();
    await esc();
    await esc();
  });
  await step(a, 'updates', async () => {
    await a.reload();
    await a.waitForTimeout(1000);
    if (phone) await touchAgain(a);
    await tool('updates');
    await press(a.getByTestId('updates-tab-updates'));
    await a.waitForTimeout(500);
    await shot(a, 'for-you', true);
    await each(a, 'reminder', a.getByTestId('reminder-open'));
    if (phone) {
      const o = a.getByTestId('reminder-open').first();
      const box = (await o.boundingBox({ timeout: 3000 }))!;
      const x = box.x + box.width / 2;
      const touch = (type: string, cx: number) =>
        o.dispatchEvent(type, {
          pointerType: 'touch',
          pointerId: 7,
          isPrimary: true,
          clientX: cx,
          clientY: box.y + box.height / 2,
          bubbles: true,
        });
      await touch('pointerdown', x);
      for (let i = 1; i <= 6; i++) await touch('pointermove', x - (160 * i) / 6);
      await touch('pointerup', x - 160);
      await a.waitForTimeout(600);
      await shot(a, 'swiped', true);
      await each(a, 'swipe', a.locator('[data-testid=reminder-swipe-actions] button'));
    }
    await press(a.getByTestId('updates-tab-activity'));
    await a.waitForTimeout(500);
    await shot(a, 'activity', true);
    await each(a, 'activity-list', a.getByTestId('history-list-name'), 3);
    if (await a.getByTestId('feed-card-more').count())
      await each(a, 'activity-more', a.getByTestId('feed-card-more'), 2);
  });
  await step(a, 'import', async () => {
    await esc();
    if (phone) {
      await phoneTool(a, 'settings');
      await press(a.locator('#settings-tab-import'));
    } else {
      await press(a.getByTestId('sidebar-account'));
      await press(a.getByTestId('open-settings'));
      await press(a.locator('#settings-tab-import'));
    }
    await a.waitForTimeout(400);
    await shot(a, 'import');
    await press(a.locator('[data-testid=import-source-pasted]').first());
    await a.getByTestId('import-pasted-text').fill('- one\n- two');
    await shot(a, 'pasted', true);
    await each(a, 'pasted', a.getByTestId('import-pasted-text'));
  });
  await step(a, 'emoji', async () => {
    await a.reload();
    await a.waitForTimeout(1000);
    if (phone) return;
    await a.getByTestId('tool-tasks').click();
    await a.getByTestId('list').filter({ hasText: 'Home' }).first().click({ button: 'right' });
    await a.getByRole('menuitem', { name: 'Edit' }).click();
    const d = a.getByRole('dialog');
    await d.getByRole('button', { name: /icon/i }).first().click();
    await a.getByRole('tab', { name: 'Emoji' }).click();
    await expect(a.getByTestId('emoji-search')).toBeVisible();
    await a.waitForTimeout(800);
    await shot(a, 'emoji', true);
    await each(a, 'skin', a.getByRole('button', { name: 'Skin tone' }));
    await a.getByRole('button', { name: 'Skin tone' }).click();
    await shot(a, 'skins', true);
  });
  writeFileSync(join(OUT, 'failed.txt'), failed.join('\n'));
  console.log(failed.join('\n'));
  await ctx.close();
});
