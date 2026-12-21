import { expect, type APIRequestContext, type Browser } from '@playwright/test';
import {
  generateKey,
  generateRecoveryKey,
  keyBlob,
  unwrapWithRecoveryKey,
  wrapMasterKey,
  wrapWithRecoveryKey,
  type KeyBlob,
} from '@ensydo/kernel';
import { login, PASSPHRASE, PASSWORD, signedInOnly, syncStatus, test } from './helpers';

/**
 * The app has no separate passphrase any more (6QRGoe1R): the login password unlocks. A key blob
 * that a passphrase of its own still wraps (accounts from single sign-on; none are left) can't
 * lock its account out: the password leads to the recovery key, which puts the data under the
 * password from then on.
 */

const stored = async (req: APIRequestContext) =>
  (await (await req.get('/api/keys')).json()) as { blob: KeyBlob; rev: number };

/** An account whose key blob a separate passphrase wraps, as single sign-on's were. */
const passphraseAccount = async (browser: Browser) => {
  const name = `e2e-pblob-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const page = await (await browser.newContext()).newPage();
  await signedInOnly(page, name);
  const req = page.context().request;
  const mk = await generateKey();
  const recoveryKey = await generateRecoveryKey();
  const blob = keyBlob(
    await wrapMasterKey(mk, PASSPHRASE),
    await wrapWithRecoveryKey(mk, recoveryKey),
  );
  expect((await req.put('/api/keys', { data: { blob, rev: 0 } })).ok()).toBe(true);
  return { name, req, mk, recoveryKey, blob };
};

const NOTE = 'Your data is still locked with a passphrase from before.';

// @feature:account.unlock-recovery-key
test('a key blob under a separate passphrase: the password asks for the recovery key once, then it unlocks', async ({
  browser,
}) => {
  test.slow(); // Argon2id in the browser three times
  const { name, req, mk, recoveryKey, blob } = await passphraseAccount(browser);

  // A new device: the unlock screen asks for the password, not a passphrase.
  const b = await (await browser.newContext()).newPage();
  await signedInOnly(b, name);
  await expect(b.getByLabel('Passphrase', { exact: true })).toHaveCount(0);
  await b.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await b.getByRole('button', { name: 'Unlock', exact: true }).click();
  // The password doesn't open that blob: the recovery key, once, and nothing else to type.
  await expect(
    b.getByText('Your data is still locked with a passphrase from before.'),
  ).toBeVisible();
  await expect(b.getByLabel('Password', { exact: true })).toHaveCount(0);
  await b.getByLabel('Recovery key', { exact: true }).fill(recoveryKey);
  await b.getByRole('button', { name: 'Unlock and save' }).click();
  await expect(syncStatus(b)).toHaveAttribute('data-state', 'synced', { timeout: 20_000 });

  // The password's login slot took the passphrase's place; the same master key, the recovery
  // slot as it was.
  const after = await stored(req);
  expect(after.blob.passphrase).toMatchObject({ login: true });
  expect(after.blob.recovery).toEqual(blob.recovery);
  expect(await unwrapWithRecoveryKey(after.blob, recoveryKey)).toEqual(mk);

  // The next device unlocks with the password alone.
  const c = await (await browser.newContext()).newPage();
  await signedInOnly(c, name);
  await c.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await c.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(syncStatus(c)).toHaveAttribute('data-state', 'synced', { timeout: 20_000 });
  expect((await stored(req)).rev).toBe(after.rev);
});

// @feature:account.unlock-recovery-key
test('a key blob under a separate passphrase, logging in on the login screen: the recovery key once, not "password was reset"', async ({
  browser,
}) => {
  test.slow();
  const { name, req, mk, recoveryKey } = await passphraseAccount(browser);
  const b = await (await browser.newContext()).newPage();
  await login(b, name);
  // The login's keys are at hand: only the recovery key is asked.
  await expect(b.getByText(NOTE)).toBeVisible();
  await expect(b.getByText('Your password was reset.')).toHaveCount(0);
  await expect(b.getByLabel('Password', { exact: true })).toHaveCount(0);
  await b.getByLabel('Recovery key', { exact: true }).fill(recoveryKey);
  await b.getByRole('button', { name: 'Unlock and save' }).click();
  await expect(syncStatus(b)).toHaveAttribute('data-state', 'synced', { timeout: 20_000 });
  const after = await stored(req);
  expect(after.blob.passphrase).toMatchObject({ login: true });
  expect(await unwrapWithRecoveryKey(after.blob, recoveryKey)).toEqual(mk);
});
