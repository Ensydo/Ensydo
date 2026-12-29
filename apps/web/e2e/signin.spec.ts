import { expect, type Browser, type Page } from '@playwright/test';
import {
  afterSetup,
  test,
  account,
  addTask,
  haveAccount,
  mailTo,
  ownAddress,
  tasks,
  withMotion,
  withServiceWorker,
  signUpWithCode,
} from './helpers';

/** Unique per run: `--repeat-each` copies start in the same millisecond and their accounts collided. */
const stamp = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

/** The sign-in screens' layout and wording fixes from a walkthrough. */

const phone = { viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true };
const desktop = { viewport: { width: 1280, height: 800 } };

async function signUp(page: Page, email: string, password: string) {
  await page.goto('/');
  await haveAccount(page);
  await page.getByTestId('tab-signup').click();
  await signUpWithCode(page, email, password);
}

/** Its own client address: these tests sign up and ask for reset emails (`ownAddress`). */
async function fresh(browser: Browser, options = desktop) {
  const ctx = await browser.newContext({ ...options, ...ownAddress() });
  return { ctx, page: await ctx.newPage() };
}

test(
  'Log in | Create account: the other comes in as the next screen does, the card changing height (rAfrtr8h)',
  { tag: '@visual' },
  async ({ browser }) => {
    // The switch changed the card in place: it jumped to the other one's height.
    const { ctx, page } = await fresh(browser, { ...desktop, ...withMotion });
    await page.goto('/');
    await haveAccount(page);
    const card = page.getByTestId('auth-card');
    await expect(card).toBeVisible();
    const still = () =>
      page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
    await still();
    const before = (await card.boundingBox())!.height;
    /** Taps the tab; the card's own animations (its height) and those in it, a frame later */
    const tap = (tab: string) =>
      page.evaluate(
        (tab) =>
          new Promise<{ card: number; inside: number }>((done) => {
            document.querySelector<HTMLElement>(`[data-testid="${tab}"]`)!.click();
            requestAnimationFrame(() => {
              const card = document.querySelector<HTMLElement>('[data-testid="auth-card"]')!;
              const running = (a: Animation) => a.playState === 'running';
              done({
                card: card.getAnimations().filter(running).length,
                inside: card.getAnimations({ subtree: true }).filter(running).length,
              });
            });
          }),
        tab,
      );
    const signup = await tap('tab-signup');
    expect(signup.card).toBeGreaterThan(0);
    expect(signup.inside).toBeGreaterThan(signup.card);
    await expect(page.getByTestId('tab-signup')).toHaveAttribute('aria-selected', 'true');
    await still();
    expect(Math.abs((await card.boundingBox())!.height - before)).toBeGreaterThan(8);
    // And back.
    expect((await tap('tab-login')).card).toBeGreaterThan(0);
    await ctx.close();
  },
);

test(
  'log in is whole in its first frame: no way to log in pops in after it shows',
  { tag: '@visual' },
  async ({ browser }) => {
    // A way to log in came a frame after the screen (its own question to the server, asked again
    // after the start screen's), so the card grew under the finger.
    const { ctx, page } = await fresh(browser);
    await page.goto('/');
    // The start screen's own answer from the server is in (its button says sign up is open).
    await expect(page.getByTestId('start-login')).toHaveText('Log in or sign up');
    const frames = await page.evaluate(
      () =>
        new Promise<number[]>((done) => {
          document.querySelector<HTMLElement>('[data-testid="start-login"]')!.click();
          const seen: number[] = [];
          const look = () => {
            const card = document.querySelector('[data-testid="auth-card"]');
            if (card) seen.push(card.querySelectorAll('button, a, input').length);
            if (seen.length < 12) requestAnimationFrame(look);
            else done(seen);
          };
          requestAnimationFrame(look);
        }),
    );
    expect(frames[0]).toBeGreaterThan(0);
    expect(new Set(frames)).toEqual(new Set([frames.at(-1)]));
    await ctx.close();
  },
);

test(
  'start screen: buttons under the tagline on desktop, at the thumb on phones',
  { tag: '@visual' },
  async ({ browser }) => {
    for (const [options, wide] of [
      [desktop, true],
      [phone, false],
    ] as const) {
      const { ctx, page } = await fresh(browser, options);
      await page.goto('/');
      await expect(page.getByTestId('start-screen')).toBeVisible();
      await expect(page.getByTestId('start-fine')).toHaveText(
        /all features, private to this device/,
      );
      // On a phone, Get started is in the thumb's reach.
      const start = (await page.getByRole('button', { name: 'Get started' }).boundingBox())!;
      if (!wide) expect(start.y + start.height).toBeGreaterThan(800 - 200);
      // This server takes new accounts: the second button says so.
      await expect(page.getByTestId('start-login')).toHaveText('Log in or sign up');

      // The login's back arrow returns to it.
      await haveAccount(page);
      await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible();
      await page.getByTestId('without-account').click();
      await expect(page.getByTestId('start-screen')).toBeVisible();
      await ctx.close();
    }
  },
);

test(
  'the recovery key shows in groups of four that never break, on a phone',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, page } = await fresh(browser, phone);
    await signUp(page, `e2e-rk-${stamp()}@example.test`, 'phone-password');
    const key = page.getByTestId('recovery-key');
    await expect(key).toHaveText(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
    // Eight groups in two rows of four, each group on one line, the key no wider than its box.
    const rows = await key.evaluate((el) =>
      [...el.children].map((s) => Math.round(s.getBoundingClientRect().top)),
    );
    expect(rows).toHaveLength(8);
    expect(new Set(rows).size).toBe(2);
    const fits = await key.evaluate((el) => el.scrollWidth <= el.parentElement!.clientWidth);
    expect(fits).toBe(true);
    // One way on: no second choice (a backup) on this screen.
    await expect(page.getByTestId('rk-restore')).toHaveCount(0);
    await ctx.close();
  },
);

// @feature:account.login
test('log-in: logged out, the email is filled in; "Forgot password?" is there from the start', async ({
  browser,
}) => {
  const email = `e2e-out-${stamp()}@example.test`;
  const { ctx, page } = await fresh(browser);
  await signUp(page, email, 'right-password');
  const key = (await page.getByTestId('recovery-key').textContent())!.trim();
  await page.getByTestId('rk-next').click();
  await page.getByLabel('Recovery key', { exact: true }).fill(key);
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await afterSetup(page);
  await expect(page.getByTestId('list')).toHaveText([/Inbox/]);

  // It syncs first, so nothing is lost: here all of the new account's first sync, seconds of work.
  // Then the page starts over, and says so.
  const startsOver = page.waitForEvent('load');
  await account(page, 'Log out');
  await startsOver;
  await expect(page.getByTestId('logged-out')).toContainText("You're logged out");
  await expect(page.getByLabel('Email')).toHaveValue(email);

  // Before any wrong password, beside the password field's label.
  const password = page.getByLabel('Password', { exact: true });
  const forgot = page.getByTestId('login-forgot');
  await expect(forgot).toHaveText('Forgot password?');
  // Polled: the logged-out screen may still be sliding in (the field once measured mid-way).
  await expect
    .poll(async () => {
      const field = (await password.boundingBox())!;
      const link = (await forgot.boundingBox())!;
      return field.y - (link.y + link.height / 2);
    })
    .toBeGreaterThan(0);

  await password.fill('wrong-password');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Wrong email or password.');
  await forgot.click();
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveValue(email);
  await ctx.close();
});

test('log-in without mail on the server: "Forgot password?" says to ask the admin', async ({
  browser,
}) => {
  const { ctx, page } = await fresh(browser);
  // The e2e server sends mail; this one says it can't (no reset).
  await page.route('**/api/auth/methods', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    await route.fulfill({ response: res, json: { ...body, reset: false } });
  });
  await page.goto('/');
  await haveAccount(page);
  await expect(page.getByTestId('login-ask-admin')).toHaveCount(0);
  await page.getByTestId('login-forgot').click();
  await expect(page.getByTestId('login-ask-admin')).toHaveText(
    "Ask your server's admin to reset it.",
  );
  await expect(page.getByTestId('login-forgot')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toHaveCount(0);
  await ctx.close();
});

test('"Forgot password?" tapped before the server said what it offers: the reset form, not "ask the admin" (1uJPa8Jz)', async ({
  browser,
}) => {
  const { ctx, page } = await fresh(browser);
  // The server's answer held until the link was tapped (a slow first load; a busy runner).
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/api/auth/methods', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/');
  await haveAccount(page);
  await page.getByTestId('login-forgot').click();
  release();
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send link' })).toBeVisible();
  await expect(page.getByTestId('login-ask-admin')).toHaveCount(0);
  await ctx.close();
});

test('forgot password: after a minute, the link can be sent again', async ({ browser }) => {
  const { ctx, page } = await fresh(browser);
  await page.clock.install();
  await page.goto('/');
  await haveAccount(page);
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByLabel('Email').fill(`e2e-nobody-${stamp()}@example.test`);
  await page.getByRole('button', { name: 'Send link' }).click();
  // (The server's answer: on a runner running four suites at once it took over 5 s, w7KCMvKf.)
  await expect(page.getByTestId('auth-sub')).toContainText('a link is on its way', {
    timeout: 15_000,
  });
  // The wait counts down where the link will be.
  await expect(page.getByTestId('forgot-resend')).toContainText('send it again in 1:00');
  await expect(page.getByRole('button', { name: 'Send it again' })).toHaveCount(0);
  await page.clock.fastForward(61_000);
  await page.getByRole('button', { name: 'Send it again' }).click();
  await expect(page.getByRole('button', { name: 'Send link' })).toBeVisible();
  await ctx.close();
});

test('reset without the recovery key: starting over deletes the data, once it is understood', async ({
  browser,
}) => {
  const email = `e2e-over-${stamp()}@example.test`;
  const { ctx, page } = await fresh(browser);
  await signUp(page, email, 'first-password');
  const key = (await page.getByTestId('recovery-key').textContent())!.trim();
  await page.getByTestId('rk-next').click();
  await page.getByLabel('Recovery key', { exact: true }).fill(key);
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await afterSetup(page);
  await addTask(page, 'Lost with the key');
  await account(page, 'Log out');

  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByRole('button', { name: 'Send link' }).click();
  const url = new URL(/https?:\/\/\S+/.exec(await mailTo(email, 'reset'))![0]);
  await page.goto(url.pathname + url.hash);
  await expect(page.getByRole('heading', { name: 'Enter your recovery key' })).toBeVisible();
  await page.getByTestId('reset-no-key').click();
  await expect(page.getByRole('heading', { name: "Your tasks can't be recovered" })).toBeVisible();
  // What goes and what stays, said before anything goes.
  const over = page.getByTestId('reset-start-over');
  await expect(over).toContainText('all your tasks, notes and routines');
  await expect(over).toContainText('You keep your account and email, empty.');
  // There's a way back, and nothing goes until it's ticked as understood.
  await page.getByTestId('reset-found-key').click();
  await page.getByTestId('reset-no-key').click();
  await page.getByLabel('New password').fill('second-password');
  const startOver = page.getByRole('button', { name: 'Delete my data and start over' });
  await expect(startOver).toBeDisabled();
  await page.getByText('I understand my tasks are gone for good.').click();
  await startOver.click();

  // An empty account under the same email, with a new recovery key.
  const fresher = page.getByTestId('recovery-key');
  await expect(fresher).toBeVisible();
  const next = (await fresher.textContent())!.trim();
  expect(next).not.toBe(key);
  await page.getByTestId('rk-next').click();
  await page.getByLabel('Recovery key', { exact: true }).fill(next);
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await afterSetup(page);
  await expect(page.getByTestId('list')).toHaveText([/Inbox/]);
  await expect(tasks(page).filter({ hasText: 'Lost with the key' })).toHaveCount(0);
  await ctx.close();
});

test('local mode: the account menu names the device, not a "?" account', async ({ browser }) => {
  const { ctx, page } = await fresh(browser);
  await page.goto('/');
  await page.getByRole('button', { name: 'Get started' }).click();
  await expect(page.getByTestId('list')).toHaveText([/Inbox/]);
  await page.getByTestId('sidebar-account').click();
  const menu = page.getByRole('menu');
  await expect(menu.getByText('This device', { exact: true })).toBeVisible();
  await expect(menu.getByTestId('local-avatar')).toBeVisible();
  await ctx.close();
});

test('local mode: Log out keeps the data, and Continue opens it again', async ({ browser }) => {
  const { ctx, page } = await fresh(browser);
  await page.goto('/');
  await page.getByRole('button', { name: 'Get started' }).click();
  await addTask(page, 'Still here after logging out');
  await page.getByTestId('sidebar-account').click();
  // No question first: nothing is lost.
  await page.getByRole('menu').getByTestId('logout').click();
  await expect(page.getByTestId('start-screen')).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  // Also after a reload: Continue, and no second profile from a backup beside it.
  await page.reload();
  await expect(page.getByTestId('start-go')).toHaveText('Continue');
  await expect(page.getByTestId('start-restore')).toHaveCount(0);
  await page.getByTestId('start-go').click();
  await expect(tasks(page).filter({ hasText: 'Still here after logging out' })).toHaveCount(1);
  await expect(page.getByTestId('sidebar-account')).toBeVisible();
  await ctx.close();
});

// @feature:account.login
test('logging in again in the same tab, after a logout or the session ending: subscribed to push again', async ({
  browser,
}) => {
  test.slow();
  const email = `e2e-repush-${stamp()}@example.test`;
  const { ctx, page } = await fresh(browser, { ...desktop, ...withServiceWorker });
  await ctx.grantPermissions(['notifications']);
  // A push service that hands out subscriptions (headless Chromium has none).
  await ctx.addInitScript(() => {
    // Headless Chromium says "denied" whatever was granted.
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
    Notification.requestPermission = () => Promise.resolve('granted');
    const endpoint = 'https://push.example.test/e2e-repush';
    const sub = {
      endpoint,
      options: { applicationServerKey: null },
      toJSON: () => ({ endpoint, keys: { p256dh: 'e2e-p256dh', auth: 'e2e-auth' } }),
      unsubscribe: () => Promise.resolve(true),
    } as unknown as PushSubscription;
    PushManager.prototype.getSubscription = () => Promise.resolve(sub);
    PushManager.prototype.subscribe = () => Promise.resolve(sub);
  });
  // Each session's subscription, as the server is told of it.
  let subscribed = 0;
  page.on('request', (r) => {
    if (r.method() === 'PUT' && new URL(r.url()).pathname === '/api/push/subscription')
      subscribed++;
  });
  await signUp(page, email, 'right-password');
  const key = (await page.getByTestId('recovery-key').textContent())!.trim();
  await page.getByTestId('rk-next').click();
  await page.getByLabel('Recovery key', { exact: true }).fill(key);
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await afterSetup(page);
  await expect.poll(() => subscribed).toBe(1);
  const logIn = async () => {
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill('right-password');
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(page.getByTestId('list')).toHaveText([/Inbox/]);
  };

  // The server dropped the old session's subscription with it: the new one has none until the
  // app subscribes again, which it did once per page (a login after a logout didn't reload).
  await account(page, 'Log out');
  await expect(page.getByTestId('logged-out')).toContainText("You're logged out");
  await logIn();
  await expect.poll(() => subscribed).toBe(2);

  // The session ends elsewhere (revoked, expired): the next sync gets a 401.
  await page.evaluate(() =>
    fetch('/api/auth/logout', { method: 'POST', headers: { accept: 'application/json' } }),
  );
  // (A sync now; the reload after its 401 may cut this short.)
  await page.evaluate(() => window.dispatchEvent(new Event('online'))).catch(() => {});
  await expect(
    page.getByRole('alert').filter({ hasText: 'You were logged out. Log in again to continue.' }),
  ).toBeVisible();
  await logIn();
  await expect.poll(() => subscribed).toBe(3);
  await ctx.close();
});
