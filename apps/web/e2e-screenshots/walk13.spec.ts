// Scratch: checklist, search, undo and colour states, for the look comparison
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { setUp, tasks, shiftClock, touchAgain, phoneTool } from '../e2e/helpers';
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
test('walk13', async ({ browser }) => {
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
  await setUp(a, 'walk13', async (seed) => {
    const list = await seed.list('Errands', {
      tasks: [
        { title: 'Plain one' },
        {
          title: 'Full one',
          body: 'words',
          tags: ['work', 'home'],
          priority: 1,
          pinnedAt: '2026-01-01T00:00:00.000Z',
          deadline: { date: '2026-01-02', time: null },
        },
      ],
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
  const row = (t: string) => tasks(a).filter({ hasText: t }).getByTestId('task-title');
  await expect(row('Plain one')).toBeVisible();
  if (phone) await touchAgain(a);
  await shot(a, 'list', true);
  const esc = async () => {
    await a.keyboard.press('Escape');
    await a.waitForTimeout(300);
  };
  const foot = a.locator('[data-quick-actions] > button');
  for (const t of ['Plain one', 'Full one'])
    await step(`task ${t}`, async () => {
      await press(row(t));
      await expect(foot.first()).toBeVisible({ timeout: 5000 });
      await shot(a, `task-${t}`, true);
      await each(`foot-${t}`, foot);
      await each(`chips-${t}`, a.locator('[data-testid=detail-chips] button'));
      await each(`place-${t}`, a.getByTestId('detail-place'));
      for (const id of ['detail-more', 'checklist-toggle'])
        await step(`${id} ${t}`, async () => {
          const b = a.getByTestId(id);
          if (!(await b.count())) return;
          await press(b);
          await shot(a, `${id}-${t}`, true);
          if (id === 'detail-more') await esc();
          else await press(b);
        });
      await esc();
      await esc();
    });
  // The account menu, or the phone's ways there
  await step('account', async () => {
    if (phone) return;
    const acc = a.getByTestId('sidebar-account');
    await each('account', acc);
    await press(acc);
    await shot(a, 'account-menu', true);
    await each('account-item', a.locator('[role=menu] [role=menuitem]'));
    await press(a.getByTestId('menu-help-more'));
    await shot(a, 'account-sub', true);
    await esc();
    await esc();
  });
  await step('feedback', async () => {
    await a.keyboard.press('Escape');
    if (phone) {
      await phoneTool(a, 'settings');
      await press(a.locator('#settings-tab-yourfeedback'));
      await press(a.getByTestId('help-feedback-write'));
    } else {
      await press(a.getByTestId('sidebar-account'));
      await press(a.getByTestId('menu-feedback'));
    }
    const form = a.getByTestId('feedback-form');
    await expect(form).toBeVisible({ timeout: 4000 });
    await shot(a, 'feedback', true);
    await press(form.getByTestId('feedback-take-screenshot'));
    await expect(a.getByTestId('feedback-redact-done')).toBeVisible({ timeout: 30_000 });
    await a.waitForTimeout(500);
    await press(a.getByTestId('feedback-redact-done'));
    await expect(a.getByTestId('feedback-screenshot')).toBeVisible({ timeout: 8000 });
    await shot(a, 'feedback-shot', true);
    await press(a.getByTestId('feedback-see-sent'));
    await shot(a, 'feedback-sent', true);
    await each('feedback', form.locator('button'));
    await a.reload();
    await expect(row('Plain one').or(a.getByTestId('settings-sheet')).first()).toBeVisible();
    if (phone) await touchAgain(a);
  });
  // Settings
  await step('settings', async () => {
    if (phone) {
      if (!(await a.getByTestId('settings-sheet').count())) await phoneTool(a, 'settings');
    } else {
      await press(a.getByTestId('sidebar-account'));
      await press(a.getByTestId('open-settings'));
    }
    const tabs = a.getByRole('tab');
    await expect(tabs.first()).toBeVisible({ timeout: 5000 });
    await shot(a, 'settings', true);
    await each('settings-tab', tabs, undefined, 30);
    await each('settings-close', a.getByTestId('settings-close'));
    if (!phone) {
      await press(tabs.nth(3));
      await shot(a, 'settings-picked', true);
    }
    await esc();
    await esc();
  });
  if (!phone)
    await step('sidebar folded', async () => {
      await a.keyboard.press('Control+Backslash');
      await expect(a.locator('[data-state=collapsed] [data-probe=sidebar]')).toHaveCount(1);
      await a.mouse.move(700, 400);
      await a.waitForTimeout(800);
      await shot(a, 'folded', true);
    });
  writeFileSync(join(OUT, 'failed.txt'), failed.join('\n'));
  console.log(failed.join('\n'));
  await ctx.close();
});
