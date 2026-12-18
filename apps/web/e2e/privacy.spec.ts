import { expect } from '@playwright/test';
import { test, account, haveAccount, setUp, settingsTab } from './helpers';

// @feature:account.privacy-note @feature:settings.privacy-security
test('privacy note: from the login screen, at sign-up and in Settings › Privacy', async ({
  page,
}) => {
  // No page of its own (ySnjDHzo: Ensydo's policy is https://ensydo.com/privacy, apps/site).
  // The e2e server names no operator and collects nothing.
  await page.goto('/');
  await haveAccount(page);
  await page.getByTestId('login-privacy').click();
  const dialog = page.getByTestId('privacy-dialog');
  await expect(dialog.getByRole('heading', { name: 'The server sees' })).toBeVisible();
  await expect(dialog.getByTestId('privacy-telemetry')).toHaveText('This server collects none.');
  // The e2e server takes usage statistics (dev/e2e-server.sh), so the note says so, apart from
  // diagnostics (pYYOGHqD).
  await expect(dialog).toContainText('Anonymous usage statistics only if you say yes on a device');
  await expect(dialog).toContainText('Questions and requests go to whoever runs this server.');
  await expect(dialog.getByRole('heading', { name: 'Deleting your account' })).toBeVisible();
  // What the browser extension handles.
  await expect(dialog.getByTestId('privacy-extension')).toContainText(
    'reads a page only when you save it',
  );
  await expect(dialog.getByRole('heading', { name: 'Only you can read' })).toBeVisible();
  // It opens at the top, not scrolled down to the first link it would focus.
  await expect.poll(() => dialog.evaluate((el) => el.scrollTop)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  // Sign-up shows the short version.
  await expect(page.getByTestId('privacy-short')).toBeHidden();
  await page.getByTestId('tab-signup').click();
  await expect(page.getByTestId('privacy-short')).toContainText(
    "this server can't read your tasks",
  );
  await page.getByTestId('privacy-short').getByRole('button', { name: 'Privacy' }).click();
  await expect(dialog.getByRole('heading', { name: 'Calendar links' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Settings › Privacy & security, signed in: links to the full story (the website) and opens
  // this server's own notice, the dialog above, not a copy of them.
  await setUp(page, `e2e-privacy-${Date.now()}`);
  await account(page, 'Settings');
  await settingsTab(page, 'Privacy');
  await expect(page.getByTestId('privacy-encryption')).toContainText('ensydo.com/docs/encryption');
  await page.getByTestId('privacy-server').click();
  await expect(dialog.getByRole('heading', { name: 'Only you can read' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
