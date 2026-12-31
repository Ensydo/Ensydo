import { expect, type Browser, type Page } from '@playwright/test';
import {
  emailOf,
  test,
  account,
  clippedEdges,
  newList,
  openNavMenu,
  setUp,
  settingsTab,
  syncNow,
  tasks,
  addTask,
  withServiceWorker,
} from './helpers';

/*
 * Invitations to shared lists show on top of every main view until they're answered (vC9O7W9Q),
 * and the first one asks a person without a name for one (ddtwhtV0).
 */

async function device(browser: Browser, name: string, phone = false) {
  const ctx = await browser.newContext(
    phone ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } } : {},
  );
  const page = await ctx.newPage();
  await setUp(page, name);
  return { ctx, page };
}

/** Ann makes a list with a task and shares it with `email`; `named`: the dialog asks for no name. */
async function shareList(ann: Page, list: string, email: string, named = true) {
  await newList(ann);
  await ann.getByRole('dialog').getByLabel('Name', { exact: true }).fill(list);
  await ann.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await expect(ann.getByRole('heading', { level: 1 })).toHaveText(list);
  await addTask(ann, 'Pack bags');
  await syncNow(ann);
  await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await ann.getByRole('menuitem', { name: 'Share…' }).click();
  await ann.getByLabel('Email of the person to share with').fill(email);
  await ann.getByTestId('share-dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(ann.getByTestId('invited')).toContainText(email);
  const prompt = ann.getByTestId('share-dialog').getByTestId('name-prompt');
  if (named) await expect(prompt).toHaveCount(0);
  else {
    // Shared for the first time without a name: asked for one right there.
    const who = email.split('@')[0]!;
    await expect(prompt.getByText(`Add your name so ${who} knows it's you`)).toBeVisible();
    await expect(prompt.getByTestId('name-encrypted')).toContainText('End-to-end encrypted');
    await prompt.getByRole('textbox').fill('Annie');
    await prompt.getByRole('button', { name: 'Save' }).click();
    await expect(prompt).toHaveCount(0);
  }
  await ann.keyboard.press('Escape');
}

/** `page` shows `name` among the open list's members (Share…), after syncing both devices. */
async function seesMember(page: Page, other: Page, name: string) {
  const dialog = page.getByTestId('share-dialog');
  await expect(async () => {
    await syncNow(other);
    await syncNow(page);
    await page.getByRole('main').getByRole('button', { name: 'List menu' }).click();
    await page.getByRole('menuitem', { name: 'Share…' }).click();
    try {
      await expect(dialog.getByTestId('member').filter({ hasText: name })).toBeVisible({
        timeout: 2000,
      });
    } finally {
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    }
  }).toPass({ timeout: 30_000 });
}

/** Takes away the name the login gave (Settings › Profile). */
async function clearName(page: Page) {
  await account(page, 'Settings');
  await settingsTab(page, 'Profile');
  await page.locator('#profile-name').fill('');
  await page.locator('#profile-name').press('Enter');
  await page.keyboard.press('Escape');
}

// @feature:share.invitation-notices
test('a push for a new invitation shows a notification that names nobody', async ({ browser }) => {
  const ctx = await browser.newContext(withServiceWorker);
  const page = await ctx.newPage();
  await setUp(page, `e2e-inv-push-${Date.now()}`);
  const origin = new URL(page.url()).origin;
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  const sw = ctx.serviceWorkers()[0]!;
  // Headless Chromium can't grant service workers the permission: record what would be shown.
  await sw.evaluate(() => {
    const scope = self as unknown as {
      registration: { showNotification: unknown };
      shown: unknown[];
    };
    scope.shown = [];
    scope.registration.showNotification = async (title: string, o: NotificationOptions) => {
      scope.shown.push([title, o.body]);
    };
  });
  const cdp = await ctx.newCDPSession(page);
  const registration = new Promise<string>((resolve) =>
    cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => {
      const r = e.registrations.find((r) => !r.isDeleted);
      if (r) resolve(r.registrationId);
    }),
  );
  await cdp.send('ServiceWorker.enable');
  const push = {
    origin,
    registrationId: await registration,
    data: JSON.stringify({ type: 'invitation' }),
  };
  const shown = () => sw.evaluate(() => (self as unknown as { shown: unknown[] }).shown);

  // Ensydo is in view: its banner tells it. Then no tab has it open.
  // (It tells the open tabs to sync, then looks whether one is in view.)
  await page.evaluate(() => {
    const w = window as unknown as { pushed: Promise<void> };
    w.pushed = new Promise((resolve) =>
      navigator.serviceWorker.addEventListener('message', (e) => {
        if ((e.data as { type?: string }).type === 'sync') resolve();
      }),
    );
  });
  await cdp.send('ServiceWorker.deliverPushMessage', push);
  await page.evaluate(() => (window as unknown as { pushed: Promise<void> }).pushed);
  await page.goto('about:blank');
  expect(await shown()).toEqual([]);
  await cdp.send('ServiceWorker.deliverPushMessage', push);
  await expect.poll(shown).toEqual([['New invitation', "Open Ensydo to see who it's from."]]);
  await ctx.close();
});

// @feature:share.invitations @feature:share.name-prompt @feature:share.invite
test('an invitation: a banner arrives live, asks a nameless person for a name, Accept opens the list', async ({
  browser,
}) => {
  test.slow(); // two users
  const stamp = Date.now();
  const [annName, bobName] = [`e2e-inv-ann-${stamp}`, `e2e-inv-bob-${stamp}`];
  const { ctx: ctxA, page: ann } = await device(browser, annName);
  const { ctx: ctxB, page: bob } = await device(browser, bobName);

  // Neither has a name (their logins' are gone from their profiles).
  await clearName(ann);
  await clearName(bob);

  // Bob is in his Today view when Ann shares: the banner comes without a reload or a tap.
  await bob.getByTestId('view').filter({ hasText: 'Today' }).click();
  await shareList(ann, 'Weekend trip', emailOf(bobName), false);
  const banner = bob.getByTestId('invitation-banner');
  await expect(banner.getByTestId('invitation-banner-text')).toHaveText(
    `${annName} shared “Weekend trip” with you`,
    { timeout: 15_000 },
  );
  // No way to dismiss it without an answer.
  await expect(banner.getByRole('button')).toHaveText(['Decline', 'Accept', 'Save']);
  // It stays on the other views too.
  await bob.getByTestId('list').filter({ hasText: 'Inbox' }).click();
  await expect(banner).toBeVisible();

  // He has no name: the banner asks for one, and says it's encrypted.
  const prompt = banner.getByTestId('name-prompt');
  await expect(prompt.getByText(`Add your name so ${annName} knows it's you`)).toBeVisible();
  await expect(prompt.getByTestId('name-encrypted')).toContainText('End-to-end encrypted');
  await prompt.getByRole('textbox').fill('Bobby');
  await prompt.getByRole('button', { name: 'Save' }).click();
  await expect(prompt).toHaveCount(0);

  // Accept: he's in the list, and the banner is gone.
  await banner.getByRole('button', { name: 'Accept' }).click();
  await expect(bob.getByRole('heading', { level: 1 })).toHaveText('Weekend trip');
  await expect(tasks(bob).filter({ hasText: 'Pack bags' })).toBeVisible();
  await expect(banner).toHaveCount(0);

  // Each sees the other by the name they gave, in the list's members, once the profiles went
  // round (a sync or two).
  await seesMember(ann, bob, 'Bobby');
  await seesMember(bob, ann, 'Annie');

  for (const ctx of [ctxA, ctxB]) await ctx.close();
});

// @feature:share.invitations
test('several invitations on a phone: one line, a sheet with all, both in Browse', async ({
  browser,
}) => {
  test.slow(); // two users
  const stamp = Date.now();
  const [annName, bobName] = [`e2e-inv2-ann-${stamp}`, `e2e-inv2-bob-${stamp}`];
  const { ctx: ctxA, page: ann } = await device(browser, annName);
  const { ctx: ctxB, page: bob } = await device(browser, bobName, true);

  await shareList(ann, 'Garden', emailOf(bobName));
  await shareList(ann, 'Books', emailOf(bobName));
  await syncNow(bob);
  const banner = bob.getByTestId('invitation-banner');
  await expect(banner.getByTestId('invitation-banner-text')).toHaveText(
    '2 invitations to shared lists',
  );
  // The bar's Browse lists them too, above the lists.
  const places = await openNavMenu(bob, 'places');
  await expect(places.getByTestId('invitation')).toHaveCount(2);
  await bob.keyboard.press('Escape');
  await expect(places).toHaveCount(0);
  // He has a name (his login's): nothing asks for one.
  await expect(bob.getByTestId('name-prompt')).toHaveCount(0);
  expect(await clippedEdges(bob, '[data-testid=invitation-banner]')).toEqual([]);

  // Show: both, each with its answer. Accepting one opens it; the other is the banner now.
  await banner.getByTestId('invitation-banner-show').click();
  const sheet = bob.getByTestId('invitations-sheet');
  await expect(sheet.getByTestId('invitation')).toHaveCount(2);
  await sheet
    .getByTestId('invitation')
    .filter({ hasText: 'Garden' })
    .getByRole('button', { name: 'Accept' })
    .click();
  await expect(sheet).toHaveCount(0);
  await expect(bob.getByRole('heading', { level: 1 })).toHaveText('Garden');
  await expect(banner.getByTestId('invitation-banner-text')).toHaveText(
    `${annName} shared “Books” with you`,
  );

  // Decline: no banner, none left in Browse.
  await banner.getByRole('button', { name: 'Decline' }).click();
  await expect(banner).toHaveCount(0);
  await expect((await openNavMenu(bob, 'places')).getByTestId('invitation')).toHaveCount(0);

  for (const ctx of [ctxA, ctxB]) await ctx.close();
});
