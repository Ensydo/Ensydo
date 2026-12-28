import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks } from './helpers';
import type { SeededList } from './seed';

// A task menu still fading out after one of its items (HIcb4dmy, oLmJmFYd). Its submenus were
// Svelte outros, which pause what's in them: a submenu of a submenu (More › Move to section) kept
// its bits-ui Escape layer, so the next Escape went to it and the open task stayed open, and the
// next right-click menu, opened before they had gone, took them up again with their items still
// acting on the task before (Move to section moved that one). Under load the fade outlasts the
// next clicks: subtask-sections went red in four releases that way. Here the app's animations
// run 20 times slower (Settings › Animation speed) and the submenus' fade is held, so the menu is
// still fading out each time.

async function seed(a: Page) {
  let list!: SeededList;
  await a.context().addInitScript(() => localStorage.setItem('ensydo:animation-speed', '"0.05"'));
  await setUp(
    a,
    `e2e-menu-leaving-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    async (s) => {
      list = await s.list('Projects', {
        sections: ['Todo', 'Doing', 'Review'],
        tasks: [
          { title: 'Alpha', section: 'Todo' },
          { title: 'Beta', section: 'Todo' },
        ],
      });
      s.open(list);
    },
  );
  return list;
}

const titlesIn = (a: Page, list: SeededList, section: string) =>
  a
    .locator(`main [data-add-group][data-section-id="${list.sections[section]}"]`)
    .getByTestId('task-title');
const row = (a: Page, title: string) => tasks(a).filter({ hasText: title }).first();

/**
 * Right-click → More → Move to section → `section`; `force`: without waiting for the menu to stand
 * still. Then its submenus' fade is held where it is, so they're still leaving whatever the box's
 * load (a slow step after this one would otherwise find them gone).
 */
async function moveToSection(a: Page, title: string, section: string, force = false) {
  await row(a, title).getByTestId('task-title').click({ button: 'right' });
  await a.getByTestId('more-expand').click({ force });
  await a.getByRole('menuitem', { name: 'Move to section' }).click({ force });
  // Its submenus have begun to show: one closed before its first frame has nothing to fade from and
  // is gone at once.
  await a.waitForFunction(() => {
    const subs = [...document.querySelectorAll('[data-slot=dropdown-menu-sub-content]')];
    return subs.length > 1 && subs.every((sub) => Number(getComputedStyle(sub).opacity) > 0);
  });
  // (Held from the click on, in the page: held only once the click had returned, a stalled runner
  // found one gone already. The menu around them too: they go with it.)
  await a.evaluate(() => {
    const onclick = () => {
      const menus = [
        ...document.querySelectorAll(
          '[data-slot=dropdown-menu-content], [data-slot=dropdown-menu-sub-content]',
        ),
      ];
      const hold = () => {
        for (const menu of menus) for (const an of menu.getAnimations()) an.pause();
        if (menus.some((menu) => menu.isConnected)) requestAnimationFrame(hold);
      };
      hold();
    };
    addEventListener('click', onclick, { capture: true, once: true });
  });
  await a.getByRole('menuitem', { name: section, exact: true }).click({ force });
}

/** Right now (no retries: a wait would only see them gone): its submenus are still on the page */
async function stillLeaving(a: Page) {
  expect(await a.locator('[data-slot=dropdown-menu-sub-content]').count()).toBe(2);
}

test('a task menu opened while the last one still fades out acts on its own task', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  const list = await seed(a);
  await moveToSection(a, 'Alpha', 'Doing');
  await expect(titlesIn(a, list, 'Doing')).toHaveText(['Alpha']);
  await stillLeaving(a);

  // At once (the menu coming in still moves): Beta goes, Alpha stays where it is.
  await moveToSection(a, 'Beta', 'Review', true);
  await expect(titlesIn(a, list, 'Review')).toHaveText(['Beta']);
  await expect(titlesIn(a, list, 'Doing')).toHaveText(['Alpha']);
  await expect(titlesIn(a, list, 'Todo')).toHaveCount(0);
  await ctx.close();
});

test('Escape right after More › Move to section closes the task opened meanwhile', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  const list = await seed(a);
  await moveToSection(a, 'Alpha', 'Doing');
  await expect(titlesIn(a, list, 'Doing')).toHaveText(['Alpha']);
  await row(a, 'Beta').getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await expect(detail).toHaveCount(1);
  await stillLeaving(a);
  await a.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await ctx.close();
});
