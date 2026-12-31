import { expect, type Page } from '@playwright/test';
import { setUp, tasks, test } from './helpers';

/**
 * Working without a mouse and with a screen reader (bOl5nuCD, L22w05x9). Only keys here, no clicks.
 */
const row = (page: Page, title: string) => tasks(page).filter({ hasText: title });

const newPage = async (browser: import('@playwright/test').Browser) =>
  (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();

// @feature:search.search
test('search says how many it found, and which result the arrows are on', async ({ browser }) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-searchsay-${Date.now()}`, async (s) => {
    const l = await s.list('House', { tasks: ['Paint wall', 'Paint door'] });
    s.open(l);
  });
  await a.keyboard.press('Control+k');
  const field = a.getByTestId('search-input');
  await expect(field).toBeFocused();
  await a.keyboard.type('Paint');
  await expect(a.getByTestId('search-status')).toHaveText(/^Results: [2-9]$/);
  const active = () =>
    field.evaluate((el) => {
      const list = document.getElementById(el.getAttribute('aria-controls') ?? '');
      if (list?.getAttribute('role') !== 'listbox') return null;
      const option = document.getElementById(el.getAttribute('aria-activedescendant') ?? '');
      return list?.contains(option) ? option!.textContent : null;
    });
  await expect.poll(active).toContain('Paint');
  const first = await active();
  await a.keyboard.press('ArrowDown');
  await expect.poll(active).not.toBe(first);
  await a.keyboard.type('zzqq');
  await expect(a.getByTestId('search-status')).toHaveText('No tasks found.');
});

// @feature:tasks.due-date
test('a set date and a menu item that is on say so', async ({ browser }) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-saysvalue-${Date.now()}`, async (s) => {
    s.open(await s.list('House', { tasks: ['Paint wall'] }));
  });
  await row(a, 'Paint wall').getByTestId('task-title').press('Enter');
  const detail = a.getByTestId('task-detail');
  const when = detail.getByRole('button', { name: /^When\b/ });
  await when.press('Enter');
  await a.getByTestId('pick-tomorrow').press('Enter');
  await expect(when).toHaveAccessibleName(/^When: Tomorrow/);

  const checklist = a.getByRole('menuitem', { name: /^Checklist/ });
  await detail.getByTestId('detail-more').press('Enter');
  await expect(checklist).toHaveAccessibleName(/^Checklist(?! ?On)/);
  await checklist.press('Enter');
  await detail.getByTestId('detail-more').press('Enter');
  await expect(checklist).toHaveAccessibleName(/^Checklist ?On/);
});

test('tabs and choices are one Tab stop each, the arrows go through them, Space chooses', async ({
  browser,
}) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-choices-${Date.now()}`, async (s) => {
    s.open(await s.list('House', { tasks: ['Paint wall'] }));
  });
  await a.goto('/settings');
  const appearance = a.getByRole('tab', { name: 'Appearance' });
  // (The first Tab loads what makes a group one stop: from then on Tab leaves the group at once,
  // to the next one of Settings.)
  await expect(async () => {
    await appearance.focus();
    await a.keyboard.press('Tab');
    await expect(a.getByRole('tab', { name: 'Calendars' })).toBeFocused({ timeout: 200 });
  }).toPass();
  await appearance.focus();
  await a.keyboard.press('ArrowDown');
  await expect(a.getByRole('tab', { name: 'Notifications' })).toBeFocused();
  await a.keyboard.press('ArrowUp');
  await expect(appearance).toBeFocused();
  // Only looked at so far: Space opens it.
  await expect(appearance).toHaveAttribute('aria-selected', 'false');
  await a.keyboard.press('Space');
  await expect(appearance).toHaveAttribute('aria-selected', 'true');

  // Out of the tabs at once, and through a group of choices: only its chosen one is stopped at.
  const at = () =>
    a.evaluate(() => {
      const el = document.activeElement!;
      return el.matches('[role=radio]') ? el.getAttribute('aria-checked') : 'other';
    });
  await a.keyboard.press('Tab');
  await expect(appearance).not.toBeFocused();
  const stops: (string | null)[] = [];
  for (let i = 0; i < 12; i++) {
    stops.push(await at());
    await a.keyboard.press('Tab');
  }
  expect(stops).toContain('true');
  expect(stops).not.toContain('false');
});
