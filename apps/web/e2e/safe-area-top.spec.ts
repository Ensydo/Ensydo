import { expect, type Browser } from '@playwright/test';
import { setUp, settled, swipeFull, test, touchAgain } from './helpers';

/**
 * A phone's status bar: from WebView 140 Capacitor 8 lays the page under it and hands its height
 * to CSS as env(safe-area-inset-top) (the emulator's WebView 133 shrank the window instead, so it
 * never showed). CDP's safe-area override gives the page that inset here. A task's card pulled up
 * to full screen kept its grip 9 px below the screen's top, under the status bar (j1wrMMzn: the task sheet's top handle should stop below the phone status bar).
 */

const STATUS = 24;

async function phone(browser: Browser, name: string) {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2.625,
    viewport: { width: 412, height: 915 },
  });
  const a = await ctx.newPage();
  await (
    await ctx.newCDPSession(a)
  ).send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { top: STATUS } } as never);
  await setUp(a, `e2e-safe-top-${name}-${Date.now()}`, async (s) => {
    s.open(await s.list('Home', { tasks: ['Call the plumber'] }));
  });
  await touchAgain(a);
  return a;
}

/** What's drawn there: its box's top */
const topOf = (l: import('@playwright/test').Locator) =>
  l.evaluate((el) => el.getBoundingClientRect().top);

test(
  'phones: a task pulled up to full screen keeps its grip below the status bar',
  { tag: '@visual' },
  async ({ browser }) => {
    const a = await phone(browser, 'card');
    // (Tasks open in place, the app's default; the e2e defaults open them in a sheet)
    await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
    await a.reload();
    await a.getByTestId('task-title').filter({ hasText: 'Call the plumber' }).tap();
    const card = a.getByTestId('inline-detail');
    await expect(card).toBeVisible();
    await swipeFull(a, card);
    await settled(a);
    const grip = card.locator('[data-float-grab] > span');
    expect(await topOf(grip), 'the grip is below the status bar').toBeGreaterThanOrEqual(STATUS);
    // ...and above the task's title
    expect(await topOf(grip)).toBeLessThan(await topOf(card.getByLabel('Title')));
  },
);

test(
  'phones: the task sheet pulled all the way up stops below the status bar, its handle in sight',
  { tag: '@visual' },
  async ({ browser }) => {
    const a = await phone(browser, 'sheet');
    await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"sheet"'));
    await a.reload();
    await a.getByTestId('task-title').filter({ hasText: 'Call the plumber' }).tap();
    const sheet = a.getByTestId('task-sheet');
    await expect(sheet).toBeVisible();
    // All the way up (as a drag up does)
    if (await sheet.evaluate((el) => el.hasAttribute('data-half'))) {
      await sheet.evaluate((el) => el.dispatchEvent(new Event('sheetexpand')));
      await expect(sheet).not.toHaveAttribute('data-half');
    }
    await settled(a);
    const { top, handle } = await sheet.evaluate((el) => ({
      top: el.getBoundingClientRect().top,
      handle: el.querySelector('[aria-hidden=true]')!.getBoundingClientRect().top,
    }));
    expect(top, 'the sheet starts below the status bar').toBeGreaterThanOrEqual(STATUS - 0.5);
    expect(handle, 'its handle is below the status bar').toBeGreaterThanOrEqual(STATUS - 0.5);
  },
);
