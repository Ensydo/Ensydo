import { expect, type Locator, type Page } from '@playwright/test';
import {
  emailOf,
  inNewList,
  mailTo,
  ownAddress,
  settingsTab,
  setUp,
  test,
  serverCli,
} from './helpers';

// In-app feedback (ouzTWmji): someone without an account sends feedback, offline first (it waits
// in the outbox), the server's admin answers it in Admin › Feedback and marks it
// fixed, and the sender sees the reply in Settings › Feedback, with a dot until read.

/** The server's admin command line, on the e2e database (as admin.spec does). */
const cli = (...args: string[]) => serverCli([...args]);

/** Desktop: the account menu at the top of the sidebar */
const accountMenu = (page: Page) => page.getByTestId('sidebar-account').click();

/** A shown picture's own size and a hash of its pixels (the page's CSP doesn't fetch blob: URLs) */
const pixels = (img: Locator) =>
  img.evaluate(async (el: HTMLImageElement) => {
    await el.decode();
    const canvas = new OffscreenCanvas(el.naturalWidth, el.naturalHeight);
    const g = canvas.getContext('2d')!;
    g.drawImage(el, 0, 0);
    const { data } = g.getImageData(0, 0, canvas.width, canvas.height);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    return { size: `${el.naturalWidth}x${el.naturalHeight}`, hash: [...hash].join() };
  });

// @feature:feedback.offline-queue @feature:feedback.send @feature:feedback.thread @feature:admin.feedback
test('feedback sent offline waits, goes once online, and the admin’s reply reaches the sender', async ({
  browser,
}) => {
  test.slow();
  const text = `The board puts tasks back ${Date.now()}`;
  const email = `sender-${Date.now()}@example.test`;

  // The admin first: a new thread emails them a link (only a link).
  const adminName = `e2e-feedback-admin-${Date.now()}`;
  const ctxA = await browser.newContext(ownAddress());
  const admin = await ctxA.newPage();
  await setUp(admin, adminName);
  cli('set-role', emailOf(adminName), 'admin');
  // A list of their own for Make a task to put it in (37bfmTlK: they choose, not the server).
  await inNewList(admin, 'Triage');

  // The sender, in local mode: no account anywhere.
  const ctxS = await browser.newContext();
  const sender = await ctxS.newPage();
  await sender.goto('/');
  await sender.getByRole('button', { name: 'Get started' }).click();
  await expect(sender.getByTestId('list')).toHaveText([/Inbox/]);

  // Settings › Feedback and the sheet are their own chunks: without a service worker (blocked in
  // e2e) they load only with a network, so both open once online first.
  await accountMenu(sender);
  await sender.getByTestId('open-settings').click();
  await settingsTab(sender, 'Feedback');
  await expect(sender.getByTestId('help-feedback')).toBeVisible();
  await sender.keyboard.press('Escape');
  await expect(sender.getByRole('dialog')).toHaveCount(0);
  // Then offline: the sheet says it sends later, and it waits.
  await accountMenu(sender);
  await sender.getByTestId('menu-feedback').click();
  const sheet = sender.getByTestId('feedback-sheet');
  await expect(sheet.getByTestId('feedback-offline')).toBeHidden();
  await ctxS.setOffline(true);
  await expect(sheet.getByTestId('feedback-where')).toHaveText(
    'Local mode sends only this, when you tap Send, and then checks for our reply.',
  );
  await expect(sheet.getByTestId('feedback-reply-line')).toHaveText('We reply here in the app.');
  await expect(sheet.getByTestId('feedback-offline')).toBeVisible();
  // Device info is on, and shows what goes along before anything is sent.
  await expect(sheet.getByRole('switch', { name: 'Include device info' })).toBeChecked();
  await sheet.getByTestId('feedback-see-sent').click();
  await expect(sheet.getByTestId('feedback-details')).toContainText('Local (no account)');
  await sheet.getByTestId('feedback-text').fill(text);
  await sheet.getByTestId('feedback-email').fill(email);
  await sheet.getByTestId('feedback-submit').click();
  await expect(sheet.getByTestId('feedback-sent')).toContainText(
    'Saved. It sends when you’re online.',
  );
  await expect(sheet).toBeHidden();

  await accountMenu(sender);
  await sender.getByTestId('open-settings').click();
  await settingsTab(sender, 'Feedback');
  const row = sender.getByTestId('feedback-thread-row').filter({ hasText: text });
  await expect(row.getByTestId('feedback-status')).toHaveText('Waiting to send');

  // Online again: it goes by itself.
  await ctxS.setOffline(false);
  await expect(row.getByTestId('feedback-status')).toHaveText('Sent');
  await sender.keyboard.press('Escape');
  await expect(sender.getByRole('dialog')).toHaveCount(0);

  // The admin: one email with a link, then the thread in Admin › Feedback.
  const notice = await mailTo(emailOf(adminName), 'Admin › Feedback');
  expect(notice).toContain('/settings/feedback');
  expect(notice).not.toContain(text);
  await admin.reload();
  await accountMenu(admin);
  await admin.getByTestId('open-admin').click();
  await settingsTab(admin, 'Feedback');
  const item = admin.getByTestId('inbox-row').filter({ hasText: text });
  await item.click();
  const thread = admin.getByTestId('admin-item');
  await expect(thread.getByTestId('admin-sender-message')).toContainText(text);
  await expect(thread.getByTestId('admin-email')).toContainText(email);
  await thread.getByTestId('admin-reply').click();
  await thread.getByTestId('admin-reply-text').fill('Thanks, found it: fixed in 1.15.');
  await thread.getByTestId('admin-send').click();
  await expect(thread.getByTestId('admin-team-message')).toContainText('fixed in 1.15');
  await thread.getByTestId('admin-fix-version').fill('1.15');
  await thread.getByTestId('admin-mark-fixed').click();
  await expect(thread.getByTestId('inbox-status')).toHaveText('Fixed in 1.15');
  // Make a task goes where the admin picks (here a list of their own), and shows there.
  await thread.getByTestId('admin-task-where').click();
  await admin.getByTestId('move-target').filter({ hasText: 'Triage' }).click();
  await expect(thread.getByTestId('admin-task-where')).toHaveText(/Triage/);
  await thread.getByRole('button', { name: 'Make', exact: true }).click();
  await admin.keyboard.press('Escape');
  await expect(admin.getByRole('dialog')).toHaveCount(0);
  await expect(admin.getByTestId('task').filter({ hasText: text })).toBeVisible();
  // The typed address gets the reply too.
  expect(await mailTo(email, 'fixed in 1.15')).toContain('Settings › Feedback');

  // The sender: a dot on the avatar and on the menu's Your feedback, then the reply.
  await sender.reload();
  await expect(sender.getByTestId('avatar-dot')).toBeVisible();
  await accountMenu(sender);
  const menuItem = sender.getByTestId('menu-feedback');
  await expect(menuItem).toHaveText(/Your feedback/);
  await expect(menuItem.getByTestId('menu-dot')).toBeVisible();
  await menuItem.click();
  const replied = sender.getByTestId('feedback-thread-row').filter({ hasText: text });
  await expect(replied.getByTestId('feedback-status')).toHaveText('Fixed in 1.15');
  await expect(replied.getByTestId('feedback-unread')).toBeVisible();
  await replied.click();
  await expect(sender.getByTestId('feedback-team-message')).toContainText(
    'Thanks, found it: fixed in 1.15.',
  );
  await sender.keyboard.press('Escape');
  await expect(sender.getByTestId('avatar-dot')).toBeHidden();

  // Send feedback leads to what was sent before (2FHBXDiQ).
  await sender.keyboard.press('Escape');
  await expect(sender.getByRole('dialog')).toHaveCount(0);
  await accountMenu(sender);
  await sender.getByTestId('menu-feedback').click();
  await sender.getByTestId('feedback-sheet').getByTestId('feedback-previous').click();
  await expect(sender.getByTestId('feedback-thread-row').filter({ hasText: text })).toBeVisible();

  await ctxA.close();
  await ctxS.close();
});

// @feature:feedback.send @feature:admin.feedback
test('a picture picked with Add screenshot reaches the admin with the feedback', async ({
  browser,
}) => {
  const text = `Look at this picture ${Date.now()}`;
  const adminName = `e2e-feedback-picture-${Date.now()}`;
  const ctxA = await browser.newContext(ownAddress());
  const admin = await ctxA.newPage();
  await setUp(admin, adminName);
  cli('set-role', emailOf(adminName), 'admin');

  const ctxS = await browser.newContext(ownAddress());
  const sender = await ctxS.newPage();
  await sender.goto('/');
  await sender.getByRole('button', { name: 'Get started' }).click();
  await expect(sender.getByTestId('list')).toHaveText([/Inbox/]);
  await accountMenu(sender);
  await sender.getByTestId('menu-feedback').click();
  const sheet = sender.getByTestId('feedback-sheet');
  await sheet.getByTestId('feedback-text').fill(text);
  const chooser = sender.waitForEvent('filechooser');
  await sheet.getByTestId('feedback-add-screenshot').click();
  await (await chooser).setFiles('static/icons/icon-192.png');
  const attached = await pixels(sheet.getByTestId('feedback-screenshot'));
  expect(attached.size).toBe('192x192');
  await sheet.getByTestId('feedback-submit').click();
  await expect(sheet).toBeHidden();

  // Stored on the server and shown to the admin: the same picture, pixel for pixel.
  await admin.reload();
  await accountMenu(admin);
  await admin.getByTestId('open-admin').click();
  await settingsTab(admin, 'Feedback');
  await admin.getByTestId('inbox-row').filter({ hasText: text }).click();
  const thread = admin.getByTestId('admin-item');
  await expect(thread.getByTestId('admin-sender-message')).toContainText(text);
  expect(await pixels(thread.getByTestId('admin-screenshot'))).toEqual(attached);

  await ctxA.close();
  await ctxS.close();
});
