// Scratch: every state of the When sheet, for the look comparison
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { setUp, inNewList, addTask, tasks, shiftClock } from '../e2e/helpers';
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
test('walk', async ({ browser }) => {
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
  await setUp(a, 'walk');
  await inNewList(a, 'Errands');
  await addTask(a, 'Buy stamps');
  await tasks(a).first().getByTestId('task-title').click();
  const press = (l: import('@playwright/test').Locator) =>
    phone ? l.tap({ timeout: 4000 }) : l.click({ timeout: 4000 });
  const editor = a.getByTestId('due-editor');
  // The trigger's name changes once a date is set: found by what it opens
  const detail = a
    .locator('[data-testid=task-detail]:visible, [data-testid=inline-detail]:visible')
    .first();
  const open = async () => {
    if (await editor.count()) return;
    const t = detail
      .getByRole('button', { name: /^When/ })
      .or(
        detail.locator(
          'button:has([data-testid=when-start]), button:has([data-testid=when-deadline])',
        ),
      )
      .first();
    await press(t);
    await expect(editor.first()).toBeVisible();
  };
  const close = async () => {
    for (let i = 0; i < 4 && (await editor.count()); i++) {
      await a.keyboard.press('Escape');
      await a.waitForTimeout(250);
    }
    await expect(editor).toHaveCount(0);
  };
  const failed: string[] = [];
  const panels = [null, 'time', 'duration', 'reminder', 'repeat', 'deadline'];
  for (const round of ['empty', 'set'])
    for (const panel of panels) {
      const enter = async () => {
        await open();
        if (!panel) return true;
        const row = a.locator(`[data-testid=due-editor] [data-row=${panel}]`);
        const found = (await row.count()) ? row.first() : null;
        if (!found || !(await found.isEnabled())) return false;
        await press(found);
        return true;
      };
      await close();
      if (!(await enter())) {
        failed.push(`${round}/${panel}: no such row`);
        continue;
      }
      await shot(a, `${round}-${panel ?? 'main'}`, true);
      const box = editor.last();
      const buttons = box.locator(
        'button:not([data-row]):not([data-bits-day]):visible, [data-bits-day]:visible',
      );
      const count = Math.min(await buttons.count(), 75);
      let days = 0;
      for (let i = 0; i < count; i++) {
        if (!(await editor.count())) await enter();
        const b = buttons.nth(i);
        if (!(await b.count())) continue;
        const day = await b.evaluate((e) => e.hasAttribute('data-bits-day'));
        if (day && ++days % 9 !== 1) continue;
        const name = `${round}-${panel ?? 'main'}-${i}`;
        if (!phone) {
          await b.hover({ timeout: 2000 }).catch(() => {});
          await shot(a, `${name}-hover`);
        }
        await b
          .evaluate((e) => (e as HTMLElement).focus({ focusVisible: true } as FocusOptions))
          .catch(() => {});
        await shot(a, `${name}-focus`);
        await press(b).catch((e: Error) => failed.push(`${name}: ${e.message.split('\n')[0]}`));
        await a.mouse.move(2, 2);
        await shot(a, `${name}-pressed`, i % 3 === 0);
      }
    }
  await close();
  await shot(a, 'end', true);
  writeFileSync(join(OUT, 'failed.txt'), failed.join('\n'));
  console.log(n, 'shots', failed);
});
