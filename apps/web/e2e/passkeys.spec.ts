import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import {
  test,
  account,
  addTask,
  haveAccount,
  mailTo,
  ownAddress,
  reload,
  settingsTab,
  syncNow,
  tasks,
  skipPasskeyStep,
  signUpWithCode,
  E2E_DATA_KEY,
} from './helpers';

// Passkeys need a host name as RP ID: the e2e server accepts them on localhost (not 127.0.0.1),
// and the Docker image is opened on localhost anyway (dev/compose.e2e.yaml).
const port = 8790 + Number(process.env.TEST_INSTANCE ?? 0) * 10;
const origin = process.env.E2E_BASE_URL ?? `http://localhost:${port}`;

/** Chromium's virtual authenticator: a platform passkey with PRF that always verifies the user. */
async function authenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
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
  return { cdp, authenticatorId };
}

/**
 * After a logout (it syncs, deletes the data here and starts the page over) or a login or unlock
 * on a device (the keys, then the first sync): as long as the helpers give a new browser's first
 * load and first sync. Under a full run's load these took over 5 s (SjjDq0VM).
 */
const afterReload = { timeout: 15_000 };

// @feature:account.login-passkey @feature:account.passkeys @feature:account.unlock-passkey
test('a passkey signs in and unlocks; removing it stops that', async ({ browser }) => {
  const ctx = await browser.newContext(ownAddress());
  const page = await ctx.newPage();
  const { cdp, authenticatorId } = await authenticator(page);
  const email = `pk-${Date.now()}@example.test`;
  const password = 'hunter22 hunter22';

  // A password account: its password unlocks, then the recovery key is confirmed.
  await page.goto(origin);
  await haveAccount(page);
  await page.getByTestId('tab-signup').click();
  await signUpWithCode(page, email, password);
  const key = (await page.getByTestId('recovery-key').textContent())!.trim();
  await page.getByTestId('rk-next').click();
  await page.getByLabel('Recovery key', { exact: true }).fill(key);
  await page.getByRole('button', { name: 'Finish setup' }).click();
  // Right after setup, a step of its own offers a passkey, so new devices log in with a tap.
  // Optional, and why on request.
  const step = page.getByTestId('passkey-step');
  await expect(step.getByRole('heading', { name: 'Log in faster next time' })).toBeVisible();
  await expect(step.getByTestId('passkey-step-skip')).toHaveText('Not now');
  await step.getByText('Why do I need a passkey?').click();
  await expect(step).toContainText("You don't: your password and recovery key are enough.");
  await step.getByTestId('passkey-step-add').click();
  await expect(
    page
      .getByTestId('undo-dock')
      .getByText('Passkey added. It signs you in and unlocks your data.'),
  ).toBeVisible();
  await expect(step).toHaveCount(0);
  // Not offered again in the app.
  await expect(page.getByText('Next time with one tap?')).toHaveCount(0);
  await addTask(page, 'Secret task');
  await syncNow(page);

  await account(page, 'Settings');
  await settingsTab(page, 'Privacy & security');
  await expect(page.getByTestId('passkey')).toContainText('Signs in and unlocks');
  const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
  expect(credentials).toHaveLength(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Logged out, the passkey signs in and unlocks: no password, no passphrase. The login screen
  // waits for a pick in the email field's autofill; the virtual authenticator answers that
  // waiting request at once, so here it happens without a tap.
  // Logging out syncs first, the old screen still up, and stays up a moment after the logout's
  // answer too: the tasks shown once its rows have gone (marked), or the next click lands on it.
  await tasks(page)
    .first()
    .evaluate((el) => (el.dataset.before = ''));
  await account(page, 'Log out');
  await expect(page.locator('[data-before]')).toHaveCount(0, afterReload);
  await expect(tasks(page)).toHaveText(['Secret task']);
  await expect(page.getByRole('menu')).toHaveCount(0);

  // Removed: it no longer signs in, and the screen says so.
  await account(page, 'Settings');
  await settingsTab(page, 'Privacy & security');
  await expect(page.getByTestId('passkey')).toContainText(/last used/);
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('No passkeys yet.')).toBeVisible();
  // Escape while the question still fades out would be its, not Settings'.
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Chrome's password manager drops it when told (signals); one it still offers (here: put back
  // by hand, like a passkey the server never stored) says why it fails when picked.
  const { credentials: left } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
  if (!left.length) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    await cdp.send('WebAuthn.addCredential', {
      authenticatorId,
      credential: {
        credentialId: randomBytes(16).toString('base64'),
        isResidentCredential: true,
        rpId: 'localhost',
        privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
        userHandle: credentials[0]!.userHandle!,
        signCount: 0,
      },
    });
  }
  await account(page, 'Log out');
  await expect(page.getByRole('alert')).toContainText("isn't known here any more", afterReload);
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(tasks(page)).toHaveCount(0);
  await ctx.close();
});

// @feature:account.forgot-password @feature:account.reset-recovery-key @feature:account.unlock-passkey
test('a reset link: a passkey that unlocks opens the data instead of the recovery key', async ({
  browser,
}) => {
  const ctx = await browser.newContext(ownAddress());
  const page = await ctx.newPage();
  const { cdp, authenticatorId } = await authenticator(page);
  const email = `pk-reset-${Date.now()}@example.test`;
  await page.goto(origin);
  await haveAccount(page);
  await page.getByTestId('tab-signup').click();
  await signUpWithCode(page, email, 'hunter22 hunter22');
  const key = (await page.getByTestId('recovery-key').textContent())!.trim();
  await page.getByTestId('rk-next').click();
  await page.getByLabel('Recovery key', { exact: true }).fill(key);
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await skipPasskeyStep(page);
  await addTask(page, 'Kept by the passkey');
  await syncNow(page);
  await account(page, 'Settings');
  await settingsTab(page, 'Privacy & security');
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(page.getByTestId('passkey')).toContainText('Signs in and unlocks');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Logged out with the passkey held back (else the login screen signs in with it at once).
  await cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled: false });
  await account(page, 'Log out');
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByRole('button', { name: 'Send link' }).click();
  const url = new URL(/https?:\/\/\S+/.exec(await mailTo(email, 'reset'))![0]);
  await page.goto(origin + url.pathname + url.hash);
  await expect(page.getByRole('heading', { name: 'Enter your recovery key' })).toBeVisible();
  await cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled: true });
  await page.getByTestId('reset-passkey').click();
  await expect(page.getByText('Your tasks stay.')).toBeVisible();
  await page.getByLabel('New password').fill('after the passkey');
  await page.getByRole('button', { name: 'Set password' }).click();
  await expect(tasks(page)).toHaveText(['Kept by the passkey']);
  await ctx.close();
});

// @feature:account.reset-recovery-key @feature:account.unlock-passkey
test('after the admin set a new password, a passkey unlocks and the new password opens from then on', async ({
  browser,
}) => {
  const ctx = await browser.newContext(ownAddress());
  const page = await ctx.newPage();
  const { cdp, authenticatorId } = await authenticator(page);
  const email = `pk-admin-${Date.now()}@example.test`;
  await page.goto(origin);
  await haveAccount(page);
  await page.getByTestId('tab-signup').click();
  await signUpWithCode(page, email, 'hunter22 hunter22');
  const key = (await page.getByTestId('recovery-key').textContent())!.trim();
  await page.getByTestId('rk-next').click();
  await page.getByLabel('Recovery key', { exact: true }).fill(key);
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await skipPasskeyStep(page);
  await addTask(page, 'Opened by the passkey');
  await syncNow(page);
  await account(page, 'Settings');
  await settingsTab(page, 'Privacy & security');
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(page.getByTestId('passkey')).toContainText('Signs in and unlocks');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const instance = Number(process.env.TEST_INSTANCE ?? 0);
  execFileSync(
    'pnpm',
    ['--filter', '@ensydo/server', 'exec', 'tsx', 'src/cli.ts', 'set-password', email],
    {
      input: 'admin-password\n',
      env: {
        ...process.env,
        ENSYDO_DATA_KEY: E2E_DATA_KEY,
        DATABASE_URL:
          process.env.E2E_DATABASE_URL ??
          `postgres://ensydo:ensydo@127.0.0.1:55432/ensydo_e2e${instance ? `_${instance}` : ''}`,
      },
    },
  );
  // The session ended with the new password; logged in with it, the recovery key is asked.
  await cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled: false });
  await page.reload();
  const logIn = async () => {
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill('admin-password');
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
  };
  await logIn();
  await expect(page.getByText('Your password was reset.')).toBeVisible(afterReload);
  // Without the recovery key, the way on is a passkey (or another device): the unlock screen
  // asks for the passkey by itself.
  await cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled: true });
  await page.getByTestId('recover-back').click();
  await expect(tasks(page)).toHaveText(['Opened by the passkey'], afterReload);

  // The data moved to the new password: the next login opens it without the recovery key.
  await cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled: false });
  await account(page, 'Log out');
  await expect(page.getByTestId('logged-out')).toBeVisible(afterReload);
  await expect(tasks(page)).toHaveCount(0);
  await logIn();
  await expect(tasks(page)).toHaveText(['Opened by the passkey'], afterReload);
  await expect(page.getByText('Your password was reset.')).toHaveCount(0);
  await ctx.close();
});

test('the login screen asks for passkeys quietly: no error, no retry loop', async ({ browser }) => {
  const ctx = await browser.newContext(ownAddress());
  const page = await ctx.newPage();
  // A browser that claims `mediation: 'immediate'` but rejects it (Chromium/Brave did), and no
  // authenticator: headless Chromium's autofill request then fails at once.
  await page.addInitScript(() => {
    const pkc = PublicKeyCredential as unknown as Record<string, unknown>;
    pkc.getClientCapabilities = async () => ({ immediateGet: true });
    const get = navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.get = (o) =>
      (o as { mediation?: string })?.mediation === 'immediate'
        ? Promise.reject(new TypeError("'immediate' is not a valid enum value"))
        : get(o);
  });
  let asked = 0;
  page.on('request', (r) => {
    if (r.url().endsWith('/api/auth/passkey/options')) asked++;
  });
  await page.goto(origin);
  await haveAccount(page);
  await expect(page.getByLabel('Email')).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByRole('alert')).toHaveCount(0);
  // Immediate, then the autofill once: not again after it failed by itself.
  expect(asked).toBeLessThanOrEqual(2);
  await ctx.close();
});

test('the passkey offer stays until closed, and closed on one device it is on all (Rahr5kXZ)', async ({
  browser,
}) => {
  test.slow(); // two devices, several syncs
  const email = `pko-${Date.now()}@example.test`;
  const password = 'hunter22 hunter22';
  const offered = (page: Page) =>
    page.getByTestId('notice').filter({ hasText: 'Next time with one tap?' });

  const ctxA = await browser.newContext(ownAddress());
  const a = await ctxA.newPage();
  await a.goto(origin);
  await haveAccount(a);
  await a.getByTestId('tab-signup').click();
  await signUpWithCode(a, email, password);
  const key = (await a.getByTestId('recovery-key').textContent())!.trim();
  await a.getByTestId('rk-next').click();
  await a.getByLabel('Recovery key', { exact: true }).fill(key);
  await a.getByRole('button', { name: 'Finish setup' }).click();
  // "Not now" on the step after setup: the app doesn't bring it up again by itself.
  await skipPasskeyStep(a);
  await addTask(a, 'Secret task');
  await syncNow(a);
  await expect(offered(a)).toHaveCount(0);
  // An unlock that took more than a tap offers one (passkey-offer.ts): here, set by hand.
  await a.evaluate(() => localStorage.setItem('ensydo:passkey-offer-due', '1'));
  await reload(a);
  await expect(offered(a)).toBeVisible();
  // Not read, not closed: a reload brings it back (it went before).
  await reload(a);
  await expect(tasks(a)).toHaveText(['Secret task']);
  await expect(offered(a)).toBeVisible();

  // Another device it's offered on (as after an unlock with the recovery key): closed there...
  const ctxB = await browser.newContext(ownAddress());
  await ctxB.addInitScript(() => localStorage.setItem('ensydo:passkey-offer-due', '1'));
  const b = await ctxB.newPage();
  await b.goto(origin);
  await haveAccount(b);
  await b.getByLabel('Email').fill(email);
  await b.getByLabel('Password', { exact: true }).fill(password);
  await b.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(tasks(b)).toHaveText(['Secret task'], afterReload);
  await expect(offered(b)).toBeVisible();
  await offered(b).getByRole('button', { name: 'Close' }).click();
  await expect(
    b.getByTestId('undo-dock').getByText('Add one any time in Settings, Privacy & security.'),
  ).toBeVisible();
  await syncNow(b);

  // ...it's closed on the first one too, from its next start's sync on.
  await reload(a);
  await expect(tasks(a)).toHaveText(['Secret task']);
  await syncNow(a);
  await expect(offered(a)).toHaveCount(0);
  await reload(b);
  await expect(tasks(b)).toHaveText(['Secret task']);
  await syncNow(b);
  await expect(offered(b)).toHaveCount(0);
  await ctxA.close();
  await ctxB.close();
});
