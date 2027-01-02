import { expect, type Browser, type Page } from '@playwright/test';
import type { Seeder } from './seed';
import {
  deleteFromDetail,
  emailOf,
  entriesLanded,
  layers,
  localDay,
  openAccount,
  openNavMenu,
  phoneTool,
  phoneView,
  serverCli,
  setUp,
  settingsTab,
  tasks,
  test,
  touchAgain,
} from './helpers';

/**
 * Back (the browser's, Android's in the app) closes what's on top and only that, for the layers no
 * other spec goes Back from: search, the jump menu, the menu of a held +, a question, the pages
 * under Settings and Admin. (The task's card, sheets, the bar's cards,
 * viewers, the selection, Settings and the calendar: phone, inline-back, file-viewer, settings and
 * calendar-back.spec.ts; the sync flow and the login: local.spec.ts.)
 */
async function phone(browser: Browser, name: string, seed?: (s: Seeder) => Promise<void>) {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  const user = `e2e-back-${name}-${Date.now()}`;
  await setUp(a, user, seed);
  await a.setViewportSize({ width: 390, height: 800 });
  await touchAgain(a);
  // A page to go back to, were a layer not to take Back.
  await phoneView(a, 'Today');
  return { ctx, a, user };
}

const heading = (a: Page) => a.getByRole('heading', { level: 1 });

// @feature:search.open-shortcut @feature:views.jump-menu @feature:tasks.add-hold-menu @feature:tasks.wont-do
test('phone: Back closes search, the jump menu, the held + menu and a question, each alone; then the page before', async ({
  browser,
}) => {
  const today = { date: localDay(0), time: null };
  const { ctx, a } = await phone(browser, 'layers', async (s) => {
    // (Long enough, with sections, for the jump menu.)
    const sections = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'];
    await s.list('Launch', {
      sections,
      tasks: [
        { title: 'Water plants', start: today, repeat: { freq: 'daily', interval: 1 } },
        ...sections.flatMap((section) =>
          [1, 2, 3].map((n) => ({ title: `${section} ${n}`, section })),
        ),
      ],
    });
  });
  await phoneView(a, 'Launch');
  const stays = async () => {
    await expect.poll(() => layers(a)).toBe(0);
    await expect(heading(a)).toHaveText('Launch');
  };

  await test.step('search', async () => {
    await openNavMenu(a, 'go');
    await a.getByTestId('fab-go').tap();
    await expect(a.getByTestId('fs-input')).toBeFocused();
    await expect.poll(() => layers(a)).toBe(1);
    await a.goBack();
    await expect(a.getByTestId('fs-float')).toBeHidden();
    await expect(a.getByTestId('nav-bar')).toBeVisible();
    await stays();
  });

  await test.step('search pulled down from the list', async () => {
    const cdp = await ctx.newCDPSession(a);
    // (The finger's own time: on a page that's busy it would be a hold, not a pull; 0eO9TSnX)
    let at = Date.now() / 1000;
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: y === undefined ? [] : [{ x: 195, y }],
        timestamp: (at += 0.016),
      });
    await send('touchStart', 300);
    for (let i = 1; i <= 15; i++) await send('touchMove', 300 + i * 16);
    await send('touchEnd');
    await expect(a.getByTestId('fs-float')).toBeVisible();
    await expect.poll(() => layers(a)).toBe(1);
    await a.goBack();
    await expect(a.getByTestId('fs-float')).toBeHidden();
    await stays();
  });

  await test.step('the jump menu', async () => {
    await a.getByTestId('jump-menu-button').tap();
    await expect(a.getByTestId('jump-menu')).toBeVisible();
    await a.goBack();
    await expect(a.getByTestId('jump-menu')).toHaveCount(0);
    await stays();
  });

  await test.step('the menu of a held +', async () => {
    const cdp = await ctx.newCDPSession(a);
    const box = (await a.getByTestId('fab-add').boundingBox())!;
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    await expect(a.getByTestId('hold-menu')).toBeVisible();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => layers(a)).toBe(1);
    await a.goBack();
    await expect(a.getByTestId('hold-menu')).toHaveCount(0);
    await expect(a.getByTestId('new-task-card')).toHaveCount(0);
    await stays();
  });

  await test.step('a question over the task’s sheet: the question, then the sheet', async () => {
    await tasks(a).filter({ hasText: 'Water plants' }).getByTestId('task-title').tap();
    const sheet = a.getByTestId('task-sheet');
    await expect(sheet).toBeVisible();
    await sheet.getByTestId('detail-more').tap();
    await a.getByTestId('more-expand').waitFor();
    if (!(await a.getByTestId('wontdo').isVisible())) await a.getByTestId('more-expand').tap();
    await a.getByTestId('wontdo').tap();
    const dialog = a.getByTestId('wontdo-dialog');
    await expect(dialog).toBeVisible();
    await expect.poll(() => layers(a)).toBe(1);
    await a.goBack();
    await expect(dialog).toHaveCount(0);
    await expect(sheet).toBeVisible();
    await a.goBack();
    await expect(sheet).toHaveCount(0);
    // (Not answered: the task is as it was.)
    await expect(tasks(a).filter({ hasText: 'Water plants' })).toBeVisible();
    await stays();
  });

  await a.goBack();
  await expect(heading(a)).toHaveText('Today');
  await ctx.close();
});

// @feature:settings.licenses @feature:groups.manage @feature:admin.people
test('phone: Back goes from the licenses to About, from a group to Groups, and from a person to People', async ({
  browser,
}) => {
  const { ctx, a, user } = await phone(browser, 'pages');
  serverCli(['set-role', emailOf(user), 'admin']);
  await a.reload();

  const settings = a.getByTestId('settings-sheet');
  await phoneTool(a, 'settings');
  await settingsTab(a, 'About');
  await a.getByTestId('about-licenses-open').tap();
  await expect(a.getByTestId('about-licenses-page')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('about-licenses-page')).toHaveCount(0);
  await expect(a.getByTestId('about-app')).toBeVisible();
  await a.goBack();
  await expect(settings.getByTestId('settings-title')).toHaveText('Settings');

  await settingsTab(a, 'Groups');
  await a.getByTestId('new-group-name').fill('Family');
  await a.getByTestId('new-group-name').press('Enter');
  await a.getByTestId('group-row').tap();
  await expect(a.getByTestId('group-invite-email')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('group-invite-email')).toHaveCount(0);
  await expect(a.getByTestId('group-row')).toBeVisible();
  await a.goBack();
  await expect(settings.getByTestId('settings-title')).toHaveText('Settings');
  await a.goBack();
  await expect(settings).toHaveCount(0);

  await openAccount(a);
  await a.getByTestId('account-sheet').getByTestId('open-admin').tap();
  await settingsTab(a, 'People');
  await a.getByTestId('server-account').filter({ hasText: user }).first().tap();
  await expect(a.getByTestId('server-person')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('server-person')).toHaveCount(0);
  await expect(a.getByTestId('server-account').first()).toBeVisible();
  await ctx.close();
});

// (wfgdxuBA) Forward comes to the entry of a sheet closed before. The next page never got its
// address there: a reload brought the page before back.
// @feature:views.jump-menu
test('phone: after Forward to where a sheet was open, the page chosen next has its address, and a reload stays on it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-back-forward-${Date.now()}`);
  await phoneView(a, 'Today');
  await a.getByTestId('fab-add').tap();
  // Open as long as a person has it open: closed within ~0.3 s, the address did follow.
  await a.waitForTimeout(600);
  await expect.poll(() => layers(a)).toBe(1);
  await a.goBack();
  await expect.poll(() => layers(a)).toBe(0);
  await expect(a.getByLabel('Title', { exact: true })).toHaveCount(0);
  await a.goForward();
  await expect.poll(() => layers(a)).toBe(1);

  await phoneView(a, 'Upcoming');
  await expect(heading(a)).toHaveText('Upcoming');
  await expect(a).toHaveURL(/\/upcoming$/);
  await a.reload();
  await expect(heading(a)).toHaveText('Upcoming');
  await ctx.close();
});

// (AGvzrtMO) A menu and the task under it closed in the same moment, as on a busy phone: the app's
// one Back left the menu's entry, the task's stayed: a reload opened it again.
// @feature:tasks.open-details
test('phone: a menu and its task closed at once leave the list, on a reload and for Back too', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'at-once', async (s) => {
    await s.list('Work', { tasks: ['Prepare roadmap', 'Reply to Maya'] });
  });
  await a.evaluate(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await touchAgain(a);
  await phoneView(a, 'Work');
  // (The address follows the list's first frame: read at once, it's still Today's, AGvzrtMO.)
  await expect(a).toHaveURL(/\/l\/[^/]+$/);
  const list = new URL(a.url()).pathname;
  const card = a.getByTestId('inline-detail');
  await tasks(a).filter({ hasText: 'Prepare roadmap' }).getByTestId('task-title').tap();
  await expect(card).toHaveAttribute('data-state', 'card');
  await card.getByTestId('detail-more').tap();
  await expect(a.getByTestId('more-sheet')).toBeVisible();
  await expect.poll(() => layers(a)).toBe(1);

  // Both before a timer runs: the menu's entry is left in one.
  await a.evaluate(async () => {
    const escape = () =>
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    escape();
    await Promise.resolve();
    escape();
  });
  await expect(a.getByTestId('more-sheet')).toHaveCount(0);
  await expect(card).toHaveCount(0);
  await expect.poll(() => new URL(a.url()).pathname).toBe(list);
  await a.reload();
  await expect(heading(a)).toHaveText('Work');
  await expect(tasks(a)).toHaveCount(2);
  await expect(a.getByTestId('task-detail')).toHaveCount(0);
  await a.goBack();
  await expect(heading(a)).toHaveText('Today');
  await ctx.close();
});

// (r9nipAjU) Forward comes to the entry of a sheet closed before, on top of the task's: closing the
// task left only that one. Its address stayed, a reload opened it again, and Back did nothing.
// @feature:tasks.open-details
test("phone: after Forward to where a task's sheet was open, closing the task leaves its address, for a reload and Back too", async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'forward-task', async (s) => {
    await s.list('Work', { tasks: ['Prepare roadmap', 'Reply to Maya'] });
  });
  await phoneView(a, 'Work');
  // (The address follows the list's first frame: read at once, it's still Today's, AGvzrtMO.)
  await expect(a).toHaveURL(/\/l\/[^/]+$/);
  const list = new URL(a.url()).pathname;
  const detail = a.getByTestId('task-detail').filter({ visible: true });
  const title = tasks(a).filter({ hasText: 'Prepare roadmap' }).getByTestId('task-title');

  /** Opens the task, its When and closes that again, then goes Forward to where it was open */
  const openAndForward = async () => {
    await title.tap();
    await expect(detail).toHaveCount(1);
    await entriesLanded(a);
    await detail.getByRole('button', { name: /^When\b/ }).tap();
    await expect(a.getByTestId('due-editor')).toBeVisible();
    await expect.poll(() => layers(a)).toBe(1);
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('due-editor')).toHaveCount(0);
    await expect.poll(() => layers(a)).toBe(0);
    await entriesLanded(a);
    await a.goForward();
    await expect.poll(() => layers(a)).toBe(1);
  };
  const left = async () => {
    await expect(detail).toHaveCount(0);
    await expect.poll(() => new URL(a.url()).pathname).toBe(list);
    await entriesLanded(a);
    await a.reload();
    await expect(heading(a)).toHaveText('Work');
    await expect(a.getByTestId('task-detail')).toHaveCount(0);
  };

  await test.step('closed', async () => {
    await openAndForward();
    await a.keyboard.press('Escape');
    await left();
    await expect(tasks(a)).toHaveCount(2);
  });

  await test.step('deleted', async () => {
    await openAndForward();
    await deleteFromDetail(detail);
    await left();
    await expect(tasks(a)).toHaveCount(1);
  });

  // Both tasks' entries are gone: one Back is the page before.
  await a.goBack();
  await expect(heading(a)).toHaveText('Today');
  await ctx.close();
});
