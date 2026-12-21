import { expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import {
  deriveLoginKeys,
  generateKey,
  generateRecoveryKey,
  keyBlob,
  unwrapWithLoginKey,
  wrapWithLoginKey,
  wrapWithRecoveryKey,
  type KdfParams,
  type KeyBlob,
} from '@ensydo/kernel';
import { apiSignUp, haveAccount, ownAddress, syncStatus, test } from './helpers';

/**
 * Password accounts get their own Argon2id parameters (VlX9EYBc step 2). An
 * account as every app made it before (64 MiB) moves to 256 MiB at its next login from this
 * build: the server takes the new authKey's hash and the login slot wrapped again in one request,
 * and keeps nothing of the old keys. An app from before then gets the normal "wrong password";
 * this build logs in everywhere. Against a server without the parameters route (404), it logs in
 * with 64 MiB as before.
 */

const MiB = 1024 * 1024;
const BEFORE: KdfParams = { alg: 'argon2id13', opslimit: 3, memlimit: 64 * MiB };
/** core's DEFAULT_KDF (spelled out: a change of it shouldn't pass here unnoticed) */
const NOW: KdfParams = { alg: 'argon2id13', opslimit: 3, memlimit: 256 * MiB };
const PASSWORD = 'a password from before';

/** An account as apps made it before this change: 64 MiB keys, a login slot that doesn't say its kdf. */
async function accountFromBefore(browser: Browser) {
  const email = `e2e-kdf-pw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.test`;
  const req = (await browser.newContext(ownAddress())).request;
  const keys = await deriveLoginKeys(email, PASSWORD, BEFORE);
  expect((await apiSignUp(req, '', { email, password: keys.authKey })).ok()).toBe(true);
  const masterKey = await generateKey();
  const blob = keyBlob(
    await wrapWithLoginKey(masterKey, keys.wrapKey, BEFORE),
    await wrapWithRecoveryKey(masterKey, await generateRecoveryKey()),
  );
  expect(blob.passphrase).not.toHaveProperty('kdf');
  expect((await req.put('/api/keys', { data: { blob, rev: 0 } })).ok()).toBe(true);
  await req.post('/api/auth/logout');
  return { email, masterKey, blob, oldAuthKey: keys.authKey };
}

/**
 * What a device of this build does after its login (Account.strengthenLogin), from Node: logs in
 * with the 64 MiB keys and moves the account to 256 MiB, hash and login slot together.
 */
async function moveElsewhere(
  browser: Browser,
  { email, masterKey }: { email: string; masterKey: Uint8Array },
) {
  const req = (await browser.newContext(ownAddress())).request;
  const weak = await deriveLoginKeys(email, PASSWORD, BEFORE);
  expect(
    (await req.post('/api/auth/password/login', { data: { email, password: weak.authKey } })).ok(),
  ).toBe(true);
  const { blob, rev } = await stored(req);
  const now = await deriveLoginKeys(email, PASSWORD, NOW);
  const moved = await req.post('/api/auth/password/strengthen', {
    data: {
      current: weak.authKey,
      password: now.authKey,
      kdf: NOW,
      keys: {
        blob: { ...blob, passphrase: await wrapWithLoginKey(masterKey, now.wrapKey, NOW) },
        rev,
      },
    },
  });
  expect(moved.status()).toBe(204);
}

const paramsOf = async (req: APIRequestContext, email: string) =>
  (await req.post('/api/auth/password/params', { data: { email } })).json() as Promise<unknown>;
const stored = async (req: APIRequestContext) =>
  (await (await req.get('/api/keys')).json()) as { blob: KeyBlob; rev: number };

/** The login form, as a person on a new device (this build). */
async function logIn(page: Page, email: string) {
  await page.goto('/');
  await haveAccount(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(syncStatus(page)).toHaveAttribute('data-state', 'synced', { timeout: 30_000 });
}

// @feature:account.login
test('a password account from before moves to 256 MiB at its next login; older apps get "wrong password"', async ({
  browser,
}) => {
  test.slow(); // Argon2id at 64 and 256 MiB in the browser, twice
  const { email, masterKey, blob, oldAuthKey } = await accountFromBefore(browser);
  const anyone = (await browser.newContext(ownAddress())).request;
  expect(await paramsOf(anyone, email)).toEqual({ kdf: BEFORE, labels: 2 });

  const a = await (await browser.newContext(ownAddress())).newPage();
  await logIn(a, email);
  // After the start, in the background: the hash and the login slot together.
  await expect
    .poll(() => paramsOf(anyone, email), { timeout: 30_000 })
    .toEqual({ kdf: NOW, labels: 2 });
  const after = await stored(a.request);
  expect(after.blob.passphrase).toMatchObject({ login: true, kdf: NOW, labels: 2 });
  // The same master key behind the same password, now with the 256 MiB keys only.
  const now = await deriveLoginKeys(email, PASSWORD, NOW);
  expect(await unwrapWithLoginKey(after.blob, now.wrapKey)).toEqual(masterKey);
  const weak = await deriveLoginKeys(email, PASSWORD, BEFORE);
  await expect(unwrapWithLoginKey(after.blob, weak.wrapKey)).rejects.toThrow();
  expect(after.blob.recovery).toEqual(blob.recovery);
  // The device that moved it stays signed in (the same password).
  expect((await a.request.get('/api/me')).status()).toBe(200);

  // An app from before derives the 64 MiB authKey: the normal wrong-password answer (2B).
  const old = await (
    await browser.newContext(ownAddress())
  ).request.post('/api/auth/password/login', { data: { email, password: oldAuthKey } });
  expect(old.status()).toBe(401);
  expect(await old.json()).toEqual({ error: 'invalid_credentials' });

  // This build on another device logs in (one Argon2id run, 256 MiB) and moves nothing again.
  const b = await (await browser.newContext(ownAddress())).newPage();
  await logIn(b, email);
  expect((await stored(b.request)).rev).toBe(after.rev);
});

// @feature:account.login
test('against a server without login parameters (404) the app logs in with 64 MiB, as before', async ({
  browser,
}) => {
  const { email, blob } = await accountFromBefore(browser);
  const page = await (await browser.newContext(ownAddress())).newPage();
  let asked = 0;
  await page.route('**/api/auth/password/params', (route) => {
    asked++;
    return route.fulfill({ status: 404, json: { error: 'not_found' } });
  });
  await logIn(page, email);
  expect(asked).toBeGreaterThan(0);
  // Nothing moved: the account is as the older server left it.
  expect(await stored(page.request)).toEqual({ blob, rev: 1 });
  expect(await paramsOf(page.context().request, email)).toEqual({ kdf: BEFORE, labels: 2 });
});

// @feature:account.login
test('a device that logs in while another moves the account opens it with the new parameters', async ({
  browser,
}) => {
  test.slow(); // Argon2id at 64 and 256 MiB, in Node and in the browser
  const account = await accountFromBefore(browser);
  const page = await (await browser.newContext(ownAddress())).newPage();
  // The login is checked against the 64 MiB hash; before the app asks for the key blob, another
  // device moves the account (auth.spec's admin-reset run hit this between two devices).
  await page.route('**/api/auth/password/login', async (route) => {
    const response = await route.fetch();
    await moveElsewhere(browser, account);
    await route.fulfill({ response });
  });
  await logIn(page, account.email);
  await expect(page.getByText('Your password was reset.')).toHaveCount(0);
  // It opened the moved slot with the password's 256 MiB keys, and moves nothing again.
  const after = await stored(page.request);
  expect(after.blob.passphrase).toMatchObject({ kdf: NOW });
  expect(after.rev).toBe(2);
});

// @feature:account.login
test('a login with parameters from just before another device moved the account tries once more', async ({
  browser,
}) => {
  test.slow();
  const account = await accountFromBefore(browser);
  await moveElsewhere(browser, account);
  const page = await (await browser.newContext(ownAddress())).newPage();
  let asked = 0;
  // The first answer as it was a moment before the move.
  await page.route('**/api/auth/password/params', (route) =>
    asked++ === 0 ? route.fulfill({ json: { kdf: BEFORE, labels: 2 } }) : route.continue(),
  );
  await logIn(page, account.email);
  expect(asked).toBe(2);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
