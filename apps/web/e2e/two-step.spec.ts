import { createHmac } from 'node:crypto';
import { expect, type Locator, type Page } from '@playwright/test';
import {
  PASSWORD,
  account,
  clippedEdges,
  emailOf,
  haveAccount,
  ownAddress,
  setUp,
  settingsTab,
  signedInLongAgo,
  test,
  touchAgain,
} from './helpers';

/*
 * Settings › Privacy & security › Two-factor authentication (RIDkUjjh): the setup in its own
 * dialog, one thing per step (scan or type the key, the first code, the backup codes), then Manage.
 */

/** What an authenticator app shows for `key` (RFC 6238: SHA-1, 6 digits, 30 seconds) */
function codeFor(key: string) {
  const bits = [...key.replace(/\s/g, '')]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const secret = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', secret).update(step).digest();
  const n = mac.readUInt32BE(mac[19]! & 15) & 0x7fffffff;
  return String(n % 1_000_000).padStart(6, '0');
}
/** Six digits that surely aren't `key`'s code now or around now */
const wrongFor = (key: string) => (codeFor(key).startsWith('0') ? '999999' : '000000');

const view = (dialog: Locator, name: string) => expect(dialog).toHaveAttribute('data-view', name);
const savedCodes = (dialog: Locator) =>
  dialog.getByTestId('two-step-codes').getByRole('listitem').allTextContents();

async function security(page: Page) {
  await account(page, 'Settings');
  await settingsTab(page, 'Privacy & security');
  await expect(page.getByTestId('two-step-start')).toBeVisible();
}

// @feature:account.two-step @feature:account.reauth @feature:account.login-two-step
test('two-factor authentication is set up step by step, gets new backup codes and is turned off', async ({
  browser,
}) => {
  test.slow(); // two devices
  const ctx = await browser.newContext(ownAddress());
  const page = await ctx.newPage();
  const user = `e2e-two-step-${Date.now()}`;
  await setUp(page, user);
  // Signed in a while ago: the server asks who it is, as a step of the same dialog.
  signedInLongAgo(emailOf(user));
  await security(page);
  const row = page.getByTestId('two-step');
  const dialog = page.getByTestId('two-step-dialog');
  await page.getByTestId('two-step-start').click();
  await view(dialog, 'confirm');
  await expect(page.getByTestId('reauth')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row.getByRole('alert')).toHaveText(
    "Nothing was changed: confirm it's you to go on.",
  );
  await page.getByTestId('two-step-start').click();
  await expect(dialog.getByPlaceholder('Password')).toBeFocused();
  await dialog.getByPlaceholder('Password').fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Confirm' }).click();

  // Step 1: the QR code, or the key to type.
  await view(dialog, 'scan');
  await expect(dialog.getByText('Step 1 of 3')).toBeVisible();
  await expect(dialog.getByTestId('two-step-qr')).toBeVisible();
  await dialog.getByTestId('two-step-type').click();
  const key = (await dialog.getByTestId('two-step-key').textContent())!;
  await expect(dialog.getByTestId('two-step-open-app')).toHaveAttribute('href', /^otpauth:/);
  await dialog.getByTestId('two-step-next').click();

  // Step 2: a wrong code says so and empties the field; the right one turns it on. The
  // sixth digit sends it.
  await expect(dialog.getByText('Step 2 of 3')).toBeVisible();
  const code = dialog.getByTestId('two-step-code');
  await code.fill(wrongFor(key));
  await expect(dialog.getByRole('alert')).toContainText("That code doesn't match.");
  await expect(code).toHaveValue('');
  await expect(code).toBeFocused();
  // Asked who it is only now: the code goes through once that's answered.
  signedInLongAgo(emailOf(user));
  await code.fill(codeFor(key));
  await view(dialog, 'confirm');
  await expect(dialog.getByPlaceholder('Password')).toBeFocused();
  await dialog.getByPlaceholder('Password').fill(PASSWORD);
  await page.keyboard.press('Enter');

  // Step 3: the codes, shown only now: nothing but Done closes it, and only with the box ticked.
  await expect(dialog.getByText('Step 3 of 3')).toBeVisible();
  const first = await savedCodes(dialog);
  expect(new Set(first).size).toBe(10);
  await page.keyboard.press('Escape');
  await page.mouse.click(4, 4);
  await dialog.getByTestId('two-step-codes-done').click();
  await expect(dialog.getByRole('alert')).toHaveText('Tick the box first.');
  await dialog.getByTestId('two-step-kept').click();
  await dialog.getByTestId('two-step-codes-done').click();
  await expect(dialog).toHaveCount(0);
  await expect(row.getByTestId('two-step-state')).toContainText('On');
  await expect(page.getByTestId('two-step-manage')).toBeFocused();

  // New backup codes: only the last view, without steps, and other codes.
  await page.getByTestId('two-step-manage').click();
  await row.getByRole('button', { name: 'New backup codes' }).click();
  await view(dialog, 'codes');
  await expect(dialog.getByText(/Step \d of 3/)).toHaveCount(0);
  const second = await savedCodes(dialog);
  expect(second.filter((c) => first.includes(c))).toEqual([]);
  await dialog.getByTestId('two-step-kept').click();
  await dialog.getByTestId('two-step-codes-done').click();
  await expect(dialog).toHaveCount(0);

  // They work: another browser logs in with one.
  const other = await browser.newContext(ownAddress());
  const b = await other.newPage();
  await b.goto('/');
  await haveAccount(b);
  await b.getByLabel('Email').fill(emailOf(user));
  await b.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await b.getByTestId('login-submit').click();
  await b.getByRole('button', { name: 'Lost your phone? Use a backup code' }).click();
  await b.getByLabel('Backup code').fill(second[0]!);
  await b.keyboard.press('Enter');
  await expect(b.getByRole('main').first()).toBeVisible({ timeout: 15_000 });
  await expect(b.getByTestId('auth-card')).toHaveCount(0);
  await other.close();

  // Off again.
  await page.getByTestId('two-step-manage').click();
  await row.getByRole('button', { name: 'Turn off' }).click();
  await row.getByRole('button', { name: 'Turn off' }).click();
  await expect(row.getByTestId('two-step-state')).toContainText('Off');
  await ctx.close();
});

// @feature:account.two-step
test('phone: two-factor setup fills the screen; Back goes a step back, but not away from the codes', async ({
  browser,
}) => {
  const size = { width: 360, height: 640 };
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true, ...ownAddress() });
  const page = await ctx.newPage();
  await setUp(page, `e2e-two-step-phone-${Date.now()}`);
  await page.setViewportSize(size);
  await touchAgain(page);
  await page.getByTestId('fab-places').tap();
  await page.getByTestId('browse-settings').tap();
  await page.getByRole('tab', { name: 'Privacy & security' }).tap();
  await page.getByTestId('two-step-start').tap();
  const dialog = page.getByTestId('two-step-dialog');
  await view(dialog, 'scan');
  // Nobody can scan the screen they hold: the app on this phone first.
  await expect(dialog.getByTestId('two-step-open-app')).toBeVisible();
  const fits = async () => {
    const box = (await dialog.boundingBox())!;
    expect([box.x, box.y, box.width, box.height].map(Math.round)).toEqual([0, 0, 360, 640]);
    expect(await dialog.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
    expect(await clippedEdges(page, '[data-testid=two-step-dialog]')).toEqual([]);
  };
  await fits();
  await dialog.getByTestId('two-step-type').tap();
  await view(dialog, 'type');
  const key = (await dialog.getByTestId('two-step-key').textContent())!;
  await fits();
  await page.goBack();
  await view(dialog, 'scan');
  await dialog.getByTestId('two-step-next').tap();
  await view(dialog, 'code');
  await fits();
  await page.goBack();
  await view(dialog, 'scan');
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('two-step-start')).toBeVisible();

  await page.getByTestId('two-step-start').tap();
  await dialog.getByTestId('two-step-type').tap();
  // (Every start makes a new key.)
  await expect(dialog.getByTestId('two-step-key')).not.toHaveText(key);
  const now = (await dialog.getByTestId('two-step-key').textContent())!;
  await dialog.getByTestId('two-step-next').tap();
  await dialog.getByTestId('two-step-code').fill(codeFor(now));
  await view(dialog, 'codes');
  await fits();
  await page.goBack();
  await view(dialog, 'codes');
  // Settings under it goes, as a notification or a turned phone has it: the codes stay.
  const codes = await savedCodes(dialog);
  await page.setViewportSize({ width: 740, height: 360 });
  await expect.poll(() => savedCodes(dialog)).toEqual(codes);
  await page.setViewportSize(size);
  await expect.poll(() => savedCodes(dialog)).toEqual(codes);
  await fits();
  await dialog.getByTestId('two-step-kept').tap();
  await dialog.getByTestId('two-step-codes-done').tap();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('two-step-state')).toContainText('On');
  await ctx.close();
});
