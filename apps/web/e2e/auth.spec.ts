import { expect, type Page } from '@playwright/test';
import {
  emailOf,
  afterSetup,
  loginScreen,
  haveAccount,
  signUpWithCode,
  serverCli,
} from './helpers';
import {
  test,
  PASSWORD,
  signedInOnly,
  account,
  deleteFromDetail,
  login,
  setUp,
  settingsTab,
  syncNow,
  syncStatus,
  tasks,
  addTask,
  mailedCode,
  mailTo,
  ownAddress,
} from './helpers';

/** The login check, whatever it asks with (the app sends its language: ?locale=). */
const isMe = (url: URL) => url.pathname === '/api/me';

// @feature:tasks.add @feature:tasks.complete @feature:tasks.delete @feature:account.sign-up @feature:account.unlock-password
test('main flow: set up, add, edit, complete, delete, reload, unlock, second device', async ({
  browser,
}) => {
  test.slow(); // three devices, each setting up or unlocking (AHZerNcu: 43 s on a busy runner)
  const user = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const ctxA = await browser.newContext();
  const a = await ctxA.newPage();

  await login(a, user);

  // First-time setup: the password unlocks too, so straight to the recovery key, confirmed by
  // typing it back.
  const recoveryKey = (await a.getByTestId('recovery-key').textContent())!.trim();
  // Typed back on a second screen, with the key out of sight; Back shows it again.
  await a.getByTestId('rk-next').click();
  await expect(a.getByTestId('recovery-key')).toHaveCount(0);
  await expect(a.getByRole('heading', { name: 'Type your recovery key' })).toBeVisible();
  await a.getByRole('button', { name: 'Show the key again' }).click();
  await expect(a.getByTestId('recovery-key')).toHaveText(recoveryKey);
  await a.getByTestId('rk-next').click();
  expect(recoveryKey).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
  const finish = a.getByRole('button', { name: 'Finish setup' });
  await a.getByLabel('Recovery key', { exact: true }).fill('ABCD-EFGH');
  await expect(finish).toBeDisabled();
  await a.getByLabel('Recovery key', { exact: true }).fill(recoveryKey.replace(/-/g, ' '));
  await finish.click();
  await afterSetup(a);

  // The app just opens (no welcome): the empty Inbox in words.
  await expect(a.getByTestId('empty-list')).toContainText("What's up next?");
  await expect(a.getByRole('dialog')).toHaveCount(0);

  // Add tasks.
  await addTask(a, 'Delete me');
  await addTask(a, 'Call mom');
  await addTask(a, 'Buy milk');
  await expect(tasks(a)).toHaveText(['Delete me', 'Call mom', 'Buy milk']);

  // Edit title and description.
  await tasks(a).filter({ hasText: 'Buy milk' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await detail.getByLabel('Title').fill('Buy oat milk');
  await detail.getByLabel('Description').fill('2 litres');
  await detail.getByLabel('Description').blur();
  await expect(tasks(a).filter({ hasText: 'Buy oat milk' })).toBeVisible();

  // Complete one.
  await tasks(a).filter({ hasText: 'Call mom' }).getByRole('checkbox').click();
  const doneChip = a.getByTestId('done-filter-chip');
  await expect(doneChip).toHaveText(/Completed\s*1/);
  // Completed tasks are hidden until Completed is chosen in the filter bar; then where they were.
  await expect(tasks(a).filter({ hasText: 'Call mom' })).toHaveCount(0);
  await doneChip.click();
  await expect(tasks(a).filter({ hasText: 'Call mom' }).getByRole('checkbox')).toBeChecked();

  // Delete one.
  await tasks(a).filter({ hasText: 'Delete me' }).getByTestId('task-title').click();
  await deleteFromDetail(detail);
  await expect(tasks(a).filter({ hasText: 'Delete me' })).toHaveCount(0);
  await syncNow(a);

  // Reload: still unlocked, bound to this session.
  await a.reload();
  await expect(tasks(a).filter({ hasText: 'Buy oat milk' })).toBeVisible();
  await tasks(a).filter({ hasText: 'Buy oat milk' }).getByTestId('task-title').click();
  await expect(detail.getByLabel('Description')).toHaveText('2 litres');

  // Offline start: opens with local data, no prompt; syncs once the server is back.
  await a.route('**/api/**', (route) => route.abort('internetdisconnected'));
  await a.reload();
  await expect(tasks(a).filter({ hasText: 'Buy oat milk' })).toBeVisible();
  await expect(syncStatus(a)).toHaveAttribute('data-state', 'offline');
  await addTask(a, 'Added offline');
  await a.unroute('**/api/**');
  await syncNow(a);

  // Second device: sees everything after unlocking. Service workers are blocked here because
  // Playwright's offline mode doesn't apply to requests that pass through one.
  const ctxB = await browser.newContext({ serviceWorkers: 'block' });
  const b = await ctxB.newPage();
  // Signed in, but nothing at hand to open the data with: the unlock screen.
  await signedInOnly(b, user);
  // Whose data: on a line of its own. Unlocking with another device swaps the password's
  // words for how to scan the code, and Back brings them back.
  await expect(b.getByTestId('unlock-account')).toHaveText(emailOf(user));
  await b.getByRole('button', { name: 'Unlock with another device' }).click();
  await expect(b.getByText('Scan this with a device where Ensydo is unlocked')).toBeVisible();
  await expect(b.getByText('point its camera at the code')).toBeVisible();
  await expect(b.getByText(/are encrypted\. This device stays unlocked/)).toHaveCount(0);
  await b.getByTestId('device-link').getByRole('button', { name: 'Back' }).click();
  await expect(b.getByText(/are encrypted\. This device stays unlocked/)).toBeVisible();
  await b.getByLabel('Password', { exact: true }).fill('wrong password');
  await b.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(b.getByRole('alert')).toHaveText(
    "That password doesn't open your tasks. Check it and try again.",
  );
  await b.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await b.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(tasks(b).filter({ hasText: 'Buy oat milk' })).toBeVisible();
  await expect(tasks(b).filter({ hasText: 'Delete me' })).toHaveCount(0);
  await expect(tasks(b).filter({ hasText: 'Added offline' })).toBeVisible();
  await expect(b.getByTestId('done-filter-chip')).toHaveText(/Completed\s*1/);

  // Changes on A show up on B within seconds, without B doing anything (change events).
  await addTask(a, 'From device A');
  await expect(tasks(b).filter({ hasText: 'From device A' })).toBeVisible({ timeout: 5000 });

  // Logging out with unsynced changes asks first. (What B writes by itself after its first sync
  // goes out first: cut off while still on its way, it was a second change, U3IMpruF.)
  await syncNow(b);
  await ctxB.setOffline(true);
  await addTask(b, 'Not synced yet');
  await account(b, 'Log out');
  const ask = b.getByRole('alertdialog');
  await expect(ask).toContainText("1 change hasn't been synced yet");
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(tasks(b).filter({ hasText: 'Not synced yet' })).toBeVisible();
  await ctxB.setOffline(false);
  await syncNow(b);

  // Devices: A logs B out remotely, which sends B back to the login screen.
  await account(a, 'Settings');
  await settingsTab(a, 'Privacy & security');
  const devices = a.getByTestId('device');
  await expect(devices).toHaveCount(2);
  await devices.filter({ hasNotText: 'this device' }).getByRole('button').click();
  await expect(devices).toHaveCount(1);
  await a.keyboard.press('Escape');
  await b.reload();
  await expect(loginScreen(b)).toBeVisible();

  // A third device unlocks with the recovery key (and the password, which unlocks again after).
  const ctxC = await browser.newContext();
  const c = await ctxC.newPage();
  await signedInOnly(c, user);
  await c.getByRole('button', { name: 'Use your recovery key' }).click();
  await c.getByLabel('Recovery key').fill(recoveryKey);
  await c.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await c.getByRole('button', { name: 'Unlock and save' }).click();
  await expect(tasks(c).filter({ hasText: 'From device A' })).toBeVisible();

  // A stays unlocked.
  await a.reload();
  await expect(tasks(a).filter({ hasText: 'From device A' })).toBeVisible();

  // Logout clears local data.
  await account(c, 'Log out');
  await expect(loginScreen(c)).toBeVisible();
  const dbs = await c.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
  expect(dbs.filter((n) => n?.startsWith('ensydo-'))).toEqual([]);

  await ctxC.close();
  await ctxA.close();
  await ctxB.close();
});

// @feature:account.logout
test('logging out right after unlocking a new device goes straight out: nothing to ask about', async ({
  browser,
}) => {
  const user = `e2e-out-${Date.now()}`;
  const ctxA = await browser.newContext();
  await setUp(await ctxA.newPage(), user);
  const ctxB = await browser.newContext();
  const b = await ctxB.newPage();
  // The first sync's housekeeping (afterSync) is slow, as under load: it was still going when
  // the logout's own sync was over, and listed this device (a new record) after it. (Once: a route
  // left on turns the browser's cache off, and the reload after the logout fetched the whole app
  // again, seconds under load; xDzlhfj8.)
  let slowed = false;
  await b.route(
    '**/api/groups',
    async (route) => {
      slowed = true;
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    },
    { times: 1 },
  );
  await signedInOnly(b, user);
  await b.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await b.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(b.getByTestId('list')).toHaveText([/Inbox/]);
  await account(b, 'Log out');
  await expect(loginScreen(b)).toBeVisible();
  expect(slowed, 'the housekeeping still asks for /api/groups').toBe(true);
  await ctxA.close();
  await ctxB.close();
});

// @feature:account.unlock-password
test('setting up on two devices at once: the second one is asked to unlock', async ({
  browser,
}) => {
  const user = `e2e-race-${Date.now()}`;
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  await login(a, user);
  await login(b, user);

  // The password unlocks: both go straight to a recovery key.
  for (const p of [a, b]) await expect(p.getByTestId('recovery-key')).toBeVisible();
  for (const p of [a, b]) {
    const key = (await p.getByTestId('recovery-key').textContent())!.trim();
    await p.getByTestId('rk-next').click();
    await p.getByLabel('Recovery key', { exact: true }).fill(key);
    await p.getByRole('button', { name: 'Finish setup' }).click();
  }
  await afterSetup(a);
  await expect(a.getByTestId('empty-list')).toBeVisible();
  await expect(b.getByRole('status')).toHaveText(/just set up on another device/);
  await b.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await b.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(b.getByTestId('empty-list')).toBeVisible();

  await ctxA.close();
  await ctxB.close();
});

// @feature:account.sign-up @feature:account.login @feature:account.change-password @feature:account.unlock-password
test('one password: sign up, log in and unlock elsewhere, change it, set up after a reload', async ({
  browser,
}) => {
  test.slow(); // seven devices and two resets (AHZerNcu: 59 s on a busy runner)
  // What follows a password (sign-up, log in, change, reset) waits for Argon2id twice: in the
  // browser and on the server, which hashes 2 at a time for all workers. In a run of password tests
  // on a busy runner that took more than the default 5 s (c19UX5B9: 10/20 with --repeat 20, every
  // such step; the tasks came a few seconds later).
  const afterPassword = { timeout: 15_000 };
  const email = `e2e-pw-${Date.now()}@example.test`;
  // Each device from its own address: two sign-ups and a reset email (`ownAddress`).
  const fresh = async () => {
    const ctx = await browser.newContext(ownAddress());
    const page = await ctx.newPage();
    await page.goto('/');
    await haveAccount(page);
    return { ctx, page };
  };
  const logIn = async (page: Page, password: string, mail = email) => {
    await page.getByLabel('Email').fill(mail);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
  };
  const { ctx: ctxA, page: a } = await fresh();
  await a.getByTestId('tab-signup').click();
  await a.getByLabel('Email').fill(email);
  // One password field: the eye shows what was typed instead of a repeat field.
  await expect(a.getByLabel('Repeat password')).toHaveCount(0);
  const pw = a.getByLabel('Password', { exact: true });
  await pw.fill('first-password');
  await expect(pw).toHaveAttribute('type', 'password');
  await a.getByRole('button', { name: 'Show password' }).click();
  await expect(pw).toHaveAttribute('type', 'text');
  await a.getByRole('button', { name: 'Hide password' }).click();
  await expect(pw).toHaveAttribute('type', 'password');
  // Email and password, then the code mailed to the address (nLGOWYoo) makes the account
  // (tszcu81w).
  await a.getByTestId('login-submit').click();
  await a.getByTestId('signup-code').fill(await mailedCode(email));
  // No passphrase: the password encrypts the data too. Straight to the recovery key.
  const key = (await a.getByTestId('recovery-key').textContent())!.trim();
  await a.getByTestId('rk-next').click();
  await a.getByLabel('Recovery key', { exact: true }).fill(key);
  await a.getByRole('button', { name: 'Finish setup' }).click();
  await afterSetup(a);
  await expect(a.getByTestId('list')).toHaveText([/Inbox/]);
  await addTask(a, 'Secret plan');
  await syncNow(a);

  // A second device: a wrong password first, then the right one, which also unlocks.
  const { ctx: ctxB, page: b } = await fresh();
  await logIn(b, 'wrong-password', email.toUpperCase());
  await expect(b.getByRole('alert')).toContainText('Wrong email or password.', afterPassword);
  await logIn(b, 'first-password', email.toUpperCase());
  await expect(tasks(b).filter({ hasText: 'Secret plan' })).toBeVisible(afterPassword);

  // Changing the password on A logs B out; the new one logs in and unlocks, the old one doesn't.
  await account(a, 'Settings');
  await settingsTab(a, 'Privacy & security');
  await expect(a.getByText(`Logged in as ${email}.`)).toBeVisible();
  await a.getByTestId('password-change-open').click();
  await a.getByLabel('Current password').fill('first-password');
  await a.getByLabel('New password').fill('second-password');
  await a.getByLabel('Repeat password').fill('second-password');
  await a.getByRole('button', { name: 'Change password' }).click();
  // Said in its row.
  await expect(a.getByRole('status').filter({ hasText: 'Password changed' })).toBeVisible(
    afterPassword,
  );
  await b.reload();
  await logIn(b, 'first-password');
  await expect(b.getByRole('alert')).toContainText('Wrong email or password.', afterPassword);
  await logIn(b, 'second-password');
  await expect(tasks(b).filter({ hasText: 'Secret plan' })).toBeVisible(afterPassword);

  // Signing up and reloading before setup: the password is asked once more (and checked).
  const other = `e2e-pw2-${Date.now()}@example.test`;
  const { ctx: ctxC, page: c } = await fresh();
  await c.getByTestId('tab-signup').click();
  await signUpWithCode(c, other, 'third-password');
  await expect(c.getByTestId('recovery-key')).toBeVisible(afterPassword);
  await c.reload();
  await expect(c.getByText('Confirm your password')).toBeVisible();
  await c.getByLabel('Password', { exact: true }).fill('not-my-password');
  await c.getByRole('button', { name: 'Continue' }).click();
  await expect(c.getByRole('alert')).toBeVisible(afterPassword);
  await c.getByLabel('Password', { exact: true }).fill('third-password');
  await c.getByRole('button', { name: 'Continue' }).click();
  await expect(c.getByTestId('recovery-key')).toBeVisible(afterPassword);

  // The admin resets A's password (forgotten): the login works, the recovery key unlocks once,
  // and from then on the new password unlocks again.
  serverCli(['set-password', email], { input: 'reset-password\n' });
  const { ctx: ctxD, page: d } = await fresh();
  await logIn(d, 'reset-password');
  await expect(d.getByText('Your password was reset.')).toBeVisible(afterPassword);
  // The password was just typed: only the recovery key is asked; the way back leads to the
  // passkey and other-device unlock, not the old password's.
  await expect(d.getByLabel('Password', { exact: true })).toHaveCount(0);
  await expect(d.getByTestId('recover-back')).toHaveText('Use a passkey or another device');
  await d.getByLabel('Recovery key').fill(key);
  await d.getByRole('button', { name: 'Unlock and save' }).click();
  await expect(tasks(d).filter({ hasText: 'Secret plan' })).toBeVisible(afterPassword);
  const { ctx: ctxE, page: e } = await fresh();
  await logIn(e, 'reset-password');
  await expect(tasks(e).filter({ hasText: 'Secret plan' })).toBeVisible(afterPassword);

  // Forgotten again, reset by email this time: the link asks for the recovery key first, then
  // the new password, and the data opens with it. (mailTo: the e2e server's file or Mailpit.)
  const { ctx: ctxF, page: f } = await fresh();
  await f.goto('/');
  await haveAccount(f);
  await f.getByRole('button', { name: 'Forgot password?' }).click();
  // Before the link goes: without the recovery key, a new password can't open the tasks.
  await expect(f.getByTestId('forgot-warning')).toContainText('Have your recovery key ready');
  await f.getByLabel('Email').fill(email);
  await f.getByRole('button', { name: 'Send link' }).click();
  await expect(f.getByTestId('auth-sub')).toContainText('a link is on its way');
  // Its recovery key is named on the way: without it the tasks don't open again.
  await expect(f.getByTestId('auth-sub')).toContainText('Have your recovery key ready');
  // After sending, the form's explanation goes, and the way back says where it leads.
  await expect(f.getByText("We'll email you a link")).toHaveCount(0);
  await expect(f.getByRole('button', { name: 'Back to log in' })).toBeVisible();
  const link = /https?:\/\/\S+/.exec(await mailTo(email, 'reset'))![0];
  const url = new URL(link);
  await f.goto(url.pathname + url.hash);
  await expect(f.getByText('Enter your recovery key')).toBeVisible();
  await expect(f).toHaveURL(/\/$/); // the token is out of the address bar
  await f.getByLabel('Recovery key').fill(key.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')));
  await f.getByRole('button', { name: 'Continue' }).click();
  await expect(f.getByRole('alert')).toHaveText("That isn't this account's recovery key.");
  await f.getByLabel('Recovery key').fill(key);
  await f.getByRole('button', { name: 'Continue' }).click();
  await expect(f.getByText('Your tasks stay.')).toBeVisible();
  await f.getByLabel('New password').fill('mailed-password');
  await f.getByRole('button', { name: 'Set password' }).click();
  await expect(tasks(f).filter({ hasText: 'Secret plan' })).toBeVisible(afterPassword);
  // The link is used up.
  const { ctx: ctxG, page: g } = await fresh();
  await g.goto(url.pathname + url.hash);
  await expect(g.getByRole('alert')).toHaveText(/was used or has expired/);
  await g.getByTestId('forgot-back').click();
  await logIn(g, 'mailed-password');
  await expect(tasks(g).filter({ hasText: 'Secret plan' })).toBeVisible(afterPassword);

  for (const ctx of [ctxA, ctxB, ctxC, ctxD, ctxE, ctxF, ctxG]) await ctx.close();
});

// @feature:account.sign-up
test('sign-up: email and password, then the code makes the account; back keeps both (tszcu81w)', async ({
  browser,
}) => {
  const ctx = await browser.newContext(ownAddress());
  const page = await ctx.newPage();
  const email = `e2e-signup-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.test`;
  await page.goto('/');
  await haveAccount(page);
  await page.getByTestId('tab-signup').click();
  const emailField = page.getByLabel('Email');
  const password = page.getByLabel('Password', { exact: true });
  await emailField.fill(email);
  await password.fill('signup-password');
  await page.getByTestId('login-submit').click();

  // The code mailed to the address; a wrong one says so and stays on the code.
  const code = page.getByTestId('signup-code');
  await expect(code).toBeVisible();
  const first = await mailedCode(email);
  await code.fill(first === '000000' ? '111111' : '000000'); // six digits submit by themselves
  await expect(page.getByRole('alert')).toContainText("That code doesn't match");
  await expect(code).toBeVisible();

  // Back: the address and the password are still there, so Continue mails a new code.
  await page.getByTestId('signup-code-back').click();
  await expect(emailField).toHaveValue(email);
  await expect(password).toHaveValue('signup-password');
  await page.getByTestId('login-submit').click();
  await expect(code).toBeVisible();
  let right = first;
  await expect
    .poll(async () => (right = await mailedCode(email)), { timeout: 15_000 })
    .not.toBe(first);

  // The right code makes the account: no password screen after it, the recovery key next.
  await code.fill(right);
  await expect(page.getByTestId('recovery-key')).toBeVisible({ timeout: 15_000 });
  await ctx.close();
});

// @feature:account.sign-up
test('sign-up: offline at the code keeps the code; a taken address goes back to it (tszcu81w)', async ({
  browser,
}) => {
  const ctx = await browser.newContext(ownAddress());
  const page = await ctx.newPage();
  const email = `e2e-signup-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.test`;
  await page.goto('/');
  await haveAccount(page);
  await page.getByTestId('tab-signup').click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('signup-password');
  await page.getByTestId('login-submit').click();
  const code = page.getByTestId('signup-code');
  await expect(code).toBeVisible();
  const right = await mailedCode(email);

  // The connection drops as the code goes: still the code screen, the code still there to send
  // again (going back would mail a new one).
  await page.route('**/api/auth/password/signup', (r) => r.abort());
  await code.fill(right);
  await expect(page.getByRole('alert')).toContainText("The server can't be reached");
  await expect(code).toBeVisible();
  await page.unroute('**/api/auth/password/signup');

  // The address got an account meanwhile: back to the first screen, both fields kept, saying why.
  await page.route('**/api/auth/password/signup', (r) =>
    r.fulfill({ status: 409, json: { error: 'email_taken' } }),
  );
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('alert')).toContainText("There's already an account with this email");
  await expect(code).toHaveCount(0);
  await expect(page.getByLabel('Email')).toHaveValue(email);
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('signup-password');
  await ctx.close();
});

test(
  "start: the app's outline shows until the app is there, just the icon (and a spinner) before a login and on phones",
  { tag: '@visual' },
  async ({ browser }) => {
    // No service worker: it answers the app's files from its cache, where page.route can't hold them.
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    const a = await ctx.newPage();
    await a.goto('/');
    // Nobody logged in here yet: the icon, then the start screen.
    await expect(a.locator('html')).toHaveAttribute('data-shell', 'icon');
    await expect(a.locator('#boot-shell')).toHaveCount(0);
    await setUp(a, `e2e-shell-${Date.now()}`);
    await expect(a.locator('#boot-shell')).toHaveCount(0);

    // The outline stands in until the app's code has something to show. A known device doesn't
    // wait for the server (the offline-first start), so holding /api/me let the app come within a
    // frame or two and the outline was gone before it was looked at (HPV0P0mT). The app's code
    // (SvelteKit's entry files) is held instead, while `held` is. One route for the whole test:
    // unrouting while a file was held let it go under the handler ("Route is already handled").
    let held = Promise.resolve();
    await a.route(
      (url) => url.pathname.startsWith('/_app/immutable/entry/'),
      async (route) => {
        await held;
        await route.continue();
      },
    );
    /** Reloads with the app's code held back; the returned function lets it come. */
    const reloadWithoutCode = async () => {
      let release = () => {};
      held = new Promise<void>((resolve) => (release = resolve));
      // Not until `load`, which may wait for the held files.
      await a.reload({ waitUntil: 'domcontentloaded' });
      return release;
    };

    // Known here: the outline (rows, the sidebar) until the app is there.
    let release = await reloadWithoutCode();
    await expect(a.locator('html')).toHaveAttribute('data-shell', 'app');
    await expect(a.locator('#boot-shell .bs-row').first()).toBeVisible();
    await expect(a.locator('#boot-shell .bs-side')).toBeVisible();
    // Then the app starts from cold (its code, the unlock): on a busy runner more than the default
    // 5 s (3dQtkB9A). How long a start takes isn't what this test is about.
    release();
    await expect(a.getByTestId('list').first()).toBeVisible({ timeout: 15_000 });
    await expect(a.locator('#boot-shell')).toHaveCount(0);

    // Phones: a splash, the icon in the middle.
    await a.setViewportSize({ width: 412, height: 860 });
    release = await reloadWithoutCode();
    const icon = a.locator('#boot-shell .bs-splash img');
    await expect(icon).toBeVisible();
    await expect(a.locator('#boot-shell .bs-row').first()).toBeHidden();
    // A start that takes a while: a spinner fades in under the icon, which stays in the middle.
    // (Reduced motion, as in the config: it breathes, so fully there at each breath's top.)
    const spin = a.locator('#boot-shell .bs-spin');
    await expect
      .poll(() => spin.evaluate((el) => Number(getComputedStyle(el).opacity)), { intervals: [50] })
      .toBeGreaterThan(0.9);
    const [iconBox, spinBox] = [await icon.boundingBox(), await spin.boundingBox()];
    expect(spinBox!.y).toBeGreaterThan(iconBox!.y + iconBox!.height);
    expect(Math.abs(spinBox!.x + spinBox!.width / 2 - 206)).toBeLessThan(1);
    expect(Math.abs(iconBox!.y + iconBox!.height / 2 - 430)).toBeLessThan(1);
    release();
    await expect(a.locator('#boot-shell')).toHaveCount(0, { timeout: 15_000 });
    await ctx.close();
  },
);

test('start: a server that does not answer the login check holds a known user up a few seconds at most', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-slowme-${Date.now()}`, (s) => s.tasks(s.inbox, ['Here without the server']));
  await syncNow(a);
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await a.route(isMe, async (route) => {
    await held;
    await route.continue().catch(() => {});
  });
  await a.reload();
  // The local data, as offline (the outline is all there is for the first seconds).
  await expect(tasks(a).filter({ hasText: 'Here without the server' })).toBeVisible({
    timeout: 8000,
  });
  // Once it answers, the next sync catches up.
  answer();
  await a.unroute(isMe);
  await syncNow(a);
  await addTask(a, 'And with it');
  await syncNow(a);
  await ctx.close();
});

// @feature:offline.use
test('start: a known device opens unlocked without the server, and an ended session goes to the login', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-device-${Date.now()}`, (s) => s.tasks(s.inbox, ['Opened on the device']));
  await syncNow(a);
  const startedOnDevice = () =>
    a.evaluate(() => performance.getEntriesByName('ensydo:device').length > 0);
  // A server that never answers: the tasks are there, unlocked from the device's copy. The mark
  // says the start didn't wait for the server (that way never sets it), whatever the machine's
  // speed: a time bound here failed on a busy runner whose start alone took 3 s (q2a2YxwK).
  await a.route('**/api/**', () => {});
  await a.reload();
  await expect(tasks(a).filter({ hasText: 'Opened on the device' })).toBeVisible();
  expect(await startedOnDevice()).toBe(true);
  await a.unroute('**/api/**');
  // Offline: the same, and what's added is synced once the server is back.
  await a.route('**/api/**', (route) => route.abort('internetdisconnected'));
  await a.reload();
  await expect(tasks(a).filter({ hasText: 'Opened on the device' })).toBeVisible();
  expect(await startedOnDevice()).toBe(true);
  await addTask(a, 'Added offline, unlocked');
  await a.unroute('**/api/**');
  await syncNow(a);
  // The session ends (here: the cookie goes): the next start opens, the session check sends it
  // to the login and the device's copy goes, so the start after that doesn't open either.
  // It goes with the app closed: a sync of the page still open got the 401 and started the page
  // over itself, and that reload cancelled the test's (net::ERR_ABORTED, xDzlhfj8).
  await a.goto('about:blank');
  await ctx.clearCookies();
  await a.goto('/');
  await expect(loginScreen(a)).toBeVisible();
  await a.reload();
  await expect(loginScreen(a)).toBeVisible();
  await expect(tasks(a)).toHaveCount(0);
  await ctx.close();
});

test('console warnings are reported anonymously and redacted, only with diagnostics on', async ({
  page,
}) => {
  const reports: unknown[] = [];
  await page.route('**/api/client-errors', async (route) => {
    reports.push(...(route.request().postDataJSON() as { errors: unknown[] }).errors);
    await route.fulfill({ status: 204 });
  });
  await page.goto('/');
  // Reporting starts once the layout has mounted.
  await page.waitForFunction(() => !String(console.warn).includes('[native code]'));
  // By default nothing is sent, nor kept for later.
  expect(
    await page.evaluate(() => {
      console.warn('not wanted');
      return localStorage.getItem('ensydo:error-queue');
    }),
  ).toBeNull();
  // Send diagnostics on (this server collects none, so set it as the switch would).
  await page.evaluate(() => {
    localStorage.setItem('ensydo:error-reports', 'true');
    console.warn('no user someone@example.com at https://x.test/a?q=secret', { title: 'Buy milk' });
    console.warn('no user someone@example.com at https://x.test/a?q=secret', { title: 'Buy milk' });
  });
  await expect.poll(() => reports.length).toBe(1);
  expect(reports[0]).toMatchObject({
    where: 'console.warn',
    level: 'warn',
    message: 'no user <email> at https://x.test/a [Object]',
  });
  expect(JSON.stringify(reports)).not.toMatch(/secret|someone@|Buy milk/);
});
