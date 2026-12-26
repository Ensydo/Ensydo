import { execFileSync } from 'node:child_process';
import { expect, type Page } from '@playwright/test';
import {
  account,
  addTask,
  afterSetup,
  haveAccount,
  openAdmin,
  ownAddress,
  settingsTab,
  setUp,
  signUpWithCode,
  syncNow,
  tasks,
  test,
  serverCli,
  emailHmacHex,
} from './helpers';

/*
 * "Confirm it's you" (task syR96ftc): adding a passkey, replacing the key blob, making an API key
 * or an agent (y7I19aT3) and an admin's changes to accounts need a sign-in within 10 minutes. A
 * session older than that is made here by moving its sign-in time back in the database; the app
 * asks, and the change goes through once the user confirms with the password or a passkey.
 * Changes that show or ask something first ask before that, so a cancelled check can't throw
 * away a new recovery key.
 */

const instance = Number(process.env.TEST_INSTANCE ?? 0);
const port = 8790 + instance * 10;
// Passkeys need a host name (passkeys.spec.ts).
const passkeyOrigin =
  process.env.E2E_BASE_URL?.replace('127.0.0.1', 'localhost') ?? `http://localhost:${port}`;

const databaseUrl =
  process.env.E2E_DATABASE_URL ??
  `postgres://ensydo:ensydo@127.0.0.1:55432/ensydo_e2e${instance ? `_${instance}` : ''}`;

/** The server's admin command line, on the e2e database (admin.spec.ts). */
const cli = (...args: string[]) => serverCli([...args]);

/** Every session of `email` signed in an hour ago, as if the user had been on for a while. */
function signedInLongAgo(email: string) {
  const script = `
    import postgres from 'postgres';
    const sql = postgres(process.env.DATABASE_URL, { onnotice: () => {} });
    await sql\`update sessions set authed_at = now() - interval '1 hour'
      where user_id = (select id from users where email_hmac = decode(\${process.argv[1]}, 'hex'))\`;
    await sql.end();`;
  execFileSync(
    'pnpm',
    [
      '--filter',
      '@ensydo/web',
      'exec',
      'node',
      '--input-type=module',
      '-e',
      script,
      emailHmacHex(email),
    ],
    { env: { ...process.env, DATABASE_URL: databaseUrl } },
  );
}

/** Chromium's virtual authenticator: a platform passkey with PRF. */
async function authenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      hasPrf: true,
      automaticPresenceSimulation: true,
    },
  });
}

/** A password account set up through the screens; the password also unlocks. Its recovery key. */
async function passwordAccount(page: Page, url: string, email: string, password: string) {
  await page.goto(url);
  await haveAccount(page);
  await page.getByTestId('tab-signup').click();
  await signUpWithCode(page, email, password);
  const key = (await page.getByTestId('recovery-key').textContent())!.trim();
  await page.getByTestId('rk-next').click();
  await page.getByLabel('Recovery key', { exact: true }).fill(key);
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await afterSetup(page);
  await addTask(page, 'Kept');
  await syncNow(page);
  return key;
}

/** The new recovery key's form, once open: the current password, the key typed in again, saved. */
async function recoveryKeyForm(page: Page, password: string) {
  const row = page.getByTestId('key-recovery');
  await row.getByLabel('Current password').fill(password);
  await row.getByRole('button', { name: 'Continue' }).click();
  const key = (await row.getByTestId('recovery-key').textContent())!.trim();
  await row.getByTestId('rk-next').click();
  await row.getByLabel('Recovery key', { exact: true }).fill(key);
  await row.getByRole('button', { name: 'Use the new key' }).click();
}

// @feature:account.reauth
test('a passkey or a new recovery key waits for the password or a passkey', async ({ browser }) => {
  const ctx = await browser.newContext(ownAddress());
  const page = await ctx.newPage();
  await authenticator(page);
  const email = `e2e-reauth-${Date.now()}@example.test`;
  const password = 'reauth-password';
  await passwordAccount(page, passkeyOrigin, email, password);
  signedInLongAgo(email);

  // Adding a passkey: asked first. A wrong password doesn't do; the right one adds it.
  await account(page, 'Settings');
  await settingsTab(page, 'Privacy & security');
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  const ask = page.getByTestId('reauth');
  await expect(ask.getByRole('heading', { name: "Confirm it's you" })).toBeVisible();
  // No passkey yet: only the password.
  await expect(ask.getByRole('button', { name: 'Use a passkey' })).toHaveCount(0);
  await ask.getByPlaceholder('Password').fill('not-the-password');
  await ask.getByRole('button', { name: 'Confirm' }).click();
  await expect(ask.getByRole('alert')).toHaveText("That's not your password.");
  await ask.getByPlaceholder('Password').fill(password);
  await ask.getByRole('button', { name: 'Confirm' }).click();
  await expect(ask).toHaveCount(0);
  await expect(page.getByTestId('passkey')).toHaveCount(1);

  // A new recovery key after a while: asked before anything is asked or shown. Closing
  // the question opens nothing and says so...
  signedInLongAgo(email);
  const row = page.getByTestId('key-recovery');
  await row.getByRole('button', { name: 'New key' }).click();
  await expect(ask).toBeVisible();
  await expect(row.getByLabel('Current password')).toHaveCount(0);
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(row.getByRole('alert')).toHaveText(
    "Nothing was changed: confirm it's you to go on.",
  );
  await expect(row.getByLabel('Current password')).toHaveCount(0);
  // ...and the passkey added above confirms it; the key is then made and saved without asking.
  await row.getByRole('button', { name: 'New key' }).click();
  await ask.getByRole('button', { name: 'Use a passkey' }).click();
  await expect(ask).toHaveCount(0);
  await recoveryKeyForm(page, password);
  await expect(
    page.getByRole('status').filter({ hasText: 'New recovery key saved' }),
  ).toBeVisible();
  await expect(ask).toHaveCount(0);
  await ctx.close();
});

// @feature:account.reauth
test('an API key, an agent and an admin blocking someone ask first after a while', async ({
  browser,
}) => {
  const ctx = await browser.newContext(ownAddress());
  const page = await ctx.newPage();
  const email = `e2e-reauth-keys-${Date.now()}@example.test`;
  const password = 'reauth-keys-password';
  await passwordAccount(page, '/', email, password);
  const other = await browser.newContext();
  const someone = `e2e-reauth-blocked-${Date.now()}`;
  await setUp(await other.newPage(), someone);
  cli('set-role', email, 'admin');
  await page.reload();
  const ask = page.getByTestId('reauth');
  const confirm = async () => {
    await ask.getByPlaceholder('Password').fill(password);
    await ask.getByRole('button', { name: 'Confirm' }).click();
    await expect(ask).toHaveCount(0);
  };

  // A new API key: asked before its name, then made.
  signedInLongAgo(email);
  await account(page, 'Settings');
  await settingsTab(page, 'API keys & agents');
  const keys = page.getByTestId('api-keys');
  await keys.getByRole('button', { name: 'New API key' }).click();
  await expect(ask).toBeVisible();
  await expect(keys.getByLabel('Key name')).toHaveCount(0);
  await confirm();
  await keys.getByLabel('Key name').fill('Backup script');
  await keys.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByTestId('api-key-command')).toContainText('--key ensydo_key_');

  // A new agent: the same, up to its code.
  signedInLongAgo(email);
  await page.getByRole('button', { name: 'Add an agent', exact: true }).click();
  await expect(ask).toBeVisible();
  await expect(page.getByLabel('Agent name')).toHaveCount(0);
  await confirm();
  await page.getByLabel('Agent name').fill('Claude');
  await page.getByLabel('Agent name').press('Enter');
  await expect(page.getByTestId('agent-command')).toContainText('--agent ');

  // An admin blocking someone: asked, then done.
  signedInLongAgo(email);
  await page.keyboard.press('Escape');
  await openAdmin(page);
  await settingsTab(page, 'People');
  await page.getByTestId('server-account').filter({ hasText: someone }).click();
  await page.getByTestId('server-block').click();
  await page.getByTestId('server-block-confirm').click();
  await expect(ask).toBeVisible();
  await confirm();
  await expect(page.getByTestId('server-person')).toContainText("Blocked: can't sign in");
  await ctx.close();
  await other.close();
});

// @feature:account.unlock-recovery-key
test("the recovery key's screen asks for the password once it changed (QWh4XpM4)", async ({
  browser,
}) => {
  const first = await browser.newContext(ownAddress());
  const email = `e2e-reauth-recover-${Date.now()}@example.test`;
  const key = await passwordAccount(await first.newPage(), '/', email, 'first-password');
  serverCli(['set-password', email], { input: 'reset-password\n' });

  // Signed in with the new password, and the recovery key takes a while to find.
  const ctx = await browser.newContext(ownAddress());
  const page = await ctx.newPage();
  await page.goto('/');
  await haveAccount(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('reset-password');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page.getByText('Your password was reset.')).toBeVisible({ timeout: 20_000 });
  const password = page.getByLabel('Password', { exact: true });
  await expect(password).toHaveCount(0);
  signedInLongAgo(email);
  // The server's answer once the address changed on another device meanwhile.
  await page.route(
    '**/api/auth/password/verify',
    (route) => route.fulfill({ status: 401, json: { error: 'invalid_credentials' } }),
    { times: 1 },
  );
  await page.getByLabel('Recovery key').fill(key);
  await page.getByRole('button', { name: 'Unlock and save' }).click();

  // Asked right there, and the recovery key stays typed in.
  await expect(password).toBeVisible();
  await password.fill('reset-password');
  await page.getByRole('button', { name: 'Unlock and save' }).click();
  await expect(tasks(page).filter({ hasText: 'Kept' })).toBeVisible({ timeout: 20_000 });
  await first.close();
  await ctx.close();
});
