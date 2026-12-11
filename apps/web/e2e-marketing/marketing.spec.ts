/**
 * The marketing site's screenshots (`pnpm marketing:shots`): each scene signs up its own user,
 * seeds the demo data (demo.ts) on a fixed day, opens one screen and photographs it in the light
 * and the dark theme, in English (`<scene>.<theme>.png`) and in German (`<scene>.de.<theme>.png`,
 * the app in German with the demo's German words, text.ts). The site frames and crops them; the pictures stay
 * plain, full-screen and sharp (phones at 3×, desktop at 2×).
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { clippedEdges, settled, tasks } from '../e2e/helpers';
import { go, scene, setTheme, shoot, VIEWPORT } from './scene';
import { LANGS, TEXT, type Lang } from './text';

const OUT = resolve(process.env.MARKETING_DIR ?? '../site/src/assets/shots');
const DESKTOP = VIEWPORT.desktop;

async function snap(page: Page, name: string, lang: Lang) {
  await page.evaluate(() => document.fonts.ready);
  await settled(page);
  expect(await clippedEdges(page), 'borders cut off').toEqual([]);
  mkdirSync(OUT, { recursive: true });
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme);
    await shoot(page, join(OUT, `${name}${lang === 'en' ? '' : `.${lang}`}.${theme}.png`));
  }
}

for (const lang of LANGS) {
  const t = TEXT[lang];
  test.describe(lang, () => {
    // The site's hero: the work board that plans the app, and Today on a phone; no move.
    test('the hero board on the desktop', async ({ browser }) => {
      const { page, d } = await scene(browser, 'desktop', lang, {}, { move: false });
      await go(page, d.app);
      await expect(tasks(page).filter({ hasText: t.app.logo })).toBeVisible();
      await snap(page, 'hero-desktop', lang);
    });

    test('the hero today on a phone', async ({ browser }) => {
      const { page } = await scene(browser, 'phone', lang, {}, { move: false });
      await go(page, '/today');
      await expect(tasks(page).filter({ hasText: t.app.logo })).toBeVisible();
      await snap(page, 'hero-phone', lang);
    });

    test('today on a phone', async ({ browser }) => {
      // Not the hero's Today again: the everyday lists, the move among them.
      const { page } = await scene(browser, 'phone', lang, {}, { app: false });
      await go(page, '/today');
      await expect(tasks(page).filter({ hasText: t.move.internet })).toBeVisible();
      await snap(page, 'today-phone', lang);
    });

    test('a task open on the desktop', async ({ browser }) => {
      const { page, d } = await scene(browser, 'desktop', lang, {
        'ensydo:task-details': '"panel"',
      });
      await go(page, d.move);
      await tasks(page).filter({ hasText: t.move.kitchen }).getByTestId('task-title').click();
      await expect(page.getByTestId('task-detail')).toBeVisible();
      // Off the list, so its hover row ("Add a task" under the section) doesn't show.
      await page.mouse.move(DESKTOP.width / 2, DESKTOP.height - 8);
      await snap(page, 'task-desktop', lang);
    });

    test('a board on the desktop', async ({ browser }) => {
      const { page, d } = await scene(browser, 'desktop', lang);
      await go(page, d.work);
      await expect(tasks(page).filter({ hasText: t.work.onboarding })).toBeVisible();
      await snap(page, 'board-desktop', lang);
    });

    test('the calendar on the desktop', async ({ browser }) => {
      // The week (the site says "a week in the calendar"), not the Month the calendar opens on
      // since 5abf2cf8: November 2026 takes six Monday-first weeks in German, too short a row
      // for Thursday's Teamplanung, which went under "n more".
      const { page } = await scene(browser, 'desktop', lang, {
        'ensydo:calendar-range': '"week"',
      });
      await go(page, '/calendar');
      await expect(page.getByText(t.week.planning).first()).toBeVisible();
      await snap(page, 'calendar-desktop', lang);
    });

    // The guide's sharing page: the move's list about to be shared (no members in the demo).
    test('sharing a list on the desktop', async ({ browser }) => {
      const { page, d } = await scene(browser, 'desktop', lang);
      await go(page, d.move);
      // messages/<lang>.json list_menu, share_list
      const ui = lang === 'de' ? ['Listenmenü', 'Teilen…'] : ['List menu', 'Share…'];
      await page.getByRole('main').getByRole('button', { name: ui[0] }).click();
      await page.getByRole('menuitem', { name: ui[1] }).click();
      await expect(page.getByTestId('share-dialog')).toBeVisible();
      await expect(page.getByTestId('member')).toHaveCount(1);
      await expect(page.getByTestId('share-confirm-first')).toHaveCount(0);
      // The demo account's address is a random test one: a plain one in the picture.
      await page
        .getByTestId('share-dialog')
        .getByText(/@example\.test$/)
        .evaluate(
          (el, who) => (el.textContent = `${who}@example.com`),
          lang === 'de' ? 'mara.schmidt' : 'mara.silva',
        );
      await page.mouse.move(DESKTOP.width / 2, DESKTOP.height - 8);
      await snap(page, 'share-desktop', lang);
    });

    test('habits on a phone', async ({ browser }) => {
      const { page } = await scene(browser, 'phone', lang);
      await go(page, '/routines');
      await expect(page.getByText(t.habits.read).first()).toBeVisible();
      await snap(page, 'habits-phone', lang);
    });
  });
}
