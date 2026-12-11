/**
 * The Android app's screens for Google Play (`pnpm play:shots`; apps/android/store/pictures.md):
 * the demo account (demo.ts) on a Pixel-sized phone (412×915 at 3×), English and German, plain
 * and full screen. apps/android/store/pictures.ts puts them in frames with their captions.
 *
 * Writes `<scene>.<lang>.png` into $PLAY_DIR (default: ../android/store/pictures/screens).
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { clippedEdges, phoneTool, settled, swipeFull, tasks } from '../e2e/helpers';
import { go, scene, setTheme, shoot } from './scene';
import { LANGS, TEXT, type Lang } from './text';

const OUT = resolve(process.env.PLAY_DIR ?? '../android/store/pictures/screens');

/** What's typed in quick add: a title with a date and a tag the app picks out as you type. */
const QUICK_ADD: Record<Lang, string> = {
  en: 'Call Anna tomorrow 9am #family',
  de: 'Anna anrufen morgen 9 Uhr #familie',
};

async function snap(page: Page, name: string, lang: Lang, theme: 'light' | 'dark' = 'light') {
  await page.evaluate(() => document.fonts.ready);
  await setTheme(page, theme);
  await settled(page);
  expect(await clippedEdges(page), 'borders cut off').toEqual([]);
  mkdirSync(OUT, { recursive: true });
  await shoot(page, join(OUT, `${name}.${lang}.png`));
}

for (const lang of LANGS) {
  const t = TEXT[lang];
  test.describe(lang, () => {
    test('today', async ({ browser }) => {
      const { page } = await scene(browser, 'android', lang, {}, { app: false });
      await go(page, '/today');
      await expect(tasks(page).filter({ hasText: t.move.internet })).toBeVisible();
      await snap(page, 'today', lang);
    });

    test('quick add', async ({ browser }) => {
      // The sheet (the other setting) shows the whole field over the list, not a card in it.
      const { page } = await scene(
        browser,
        'android',
        lang,
        { 'ensydo:phone-details': '"sheet"' },
        { app: false },
      );
      await go(page, '/today');
      await expect(tasks(page).first()).toBeVisible();
      await page.getByTestId('fab-add').tap();
      const add = page.getByTestId('new-task-sheet');
      await expect(add).toBeVisible();
      await add.getByRole('textbox').first().fill(QUICK_ADD[lang]);
      await expect(add.getByTestId('field-marks').locator('mark').first()).toBeVisible();
      await snap(page, 'quick-add', lang);
    });

    test('calendar', async ({ browser }) => {
      const { page } = await scene(browser, 'android', lang);
      await phoneTool(page, 'calendar');
      await expect(page.getByText(t.week.planning).first()).toBeVisible();
      await snap(page, 'calendar', lang);
    });

    test('a task open', async ({ browser }) => {
      const { page, d } = await scene(browser, 'android', lang);
      await go(page, d.move);
      await tasks(page).filter({ hasText: t.move.kitchen }).getByTestId('task-title').tap();
      const card = page.getByTestId('inline-detail');
      await expect(card).toBeVisible();
      await swipeFull(page, card);
      // (The checklist's lines are fields: their text is in the tick's name.)
      await expect(
        card.getByRole('button', { name: new RegExp(t.move.kitchenList[0]!) }),
      ).toBeVisible();
      await snap(page, 'task', lang);
    });

    test('habits', async ({ browser }) => {
      const { page } = await scene(browser, 'android', lang);
      await phoneTool(page, 'habits');
      await expect(page.getByText(t.habits.read).first()).toBeVisible();
      await snap(page, 'habits', lang);
    });

    test('a list, dark', async ({ browser }) => {
      // A full list with sections, in the dark theme: the encryption picture.
      const { page, d } = await scene(browser, 'android', lang, {}, { app: false });
      await go(page, d.move);
      await expect(tasks(page).filter({ hasText: t.move.kitchen })).toBeVisible();
      await snap(page, 'list-dark', lang, 'dark');
    });
  });
}
