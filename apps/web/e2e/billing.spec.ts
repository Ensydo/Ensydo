import { expect } from '@playwright/test';
import {
  emailOf,
  account,
  addTask,
  afterSetup,
  haveAccount,
  inNewList,
  mailTo,
  openAdmin,
  ownAddress,
  serverDb,
  settingsTab,
  setUp,
  setUpPassword,
  signUpWithCode,
  tasks,
  test,
  serverCli,
  emailHmacHex,
  trialHashHex,
} from './helpers';

/*
 * Paid sync (docs/decisions/ "Paid sync"), on the e2e server's second app with
 * BILLING=sandbox (dev/e2e-server.sh: the port after the app's + 5; the Docker stack's
 * ensydo-billing service, E2E_BILLING_URL), same database. The donate prompt on the plain one.
 */
const instance = Number(process.env.TEST_INSTANCE ?? 0);
const BILLING =
  process.env.E2E_BILLING_URL ??
  (process.env.E2E_BASE_URL ? '' : `http://127.0.0.1:${8795 + instance * 10}`);

/** The server's admin command line, on the e2e database. */
const cli = (...args: string[]) => serverCli([...args]);

/**
 * The address had its free trial already (trial.ts trialEmailHash; e2e addresses need no more
 * than lower case): the account it makes gets no trial offered, the plan instead.
 */
const trialUsed = (email: string) =>
  serverDb(
    `insert into trial_emails (email_hash, started_at) values ($1, now()) on conflict do nothing`,
    trialHashHex(email),
  );

test.describe('with billing', () => {
  test.skip(!BILLING, 'no server with paid sync (E2E_BILLING_URL)');
  // A server's admins sync free: its first account is one, so the people here are customers
  // whichever test signs up first (an admin no one logs in as, unless one is there already).
  test.beforeAll(() => {
    if (BILLING)
      serverDb(
        `insert into users (oidc_issuer, role) select 'e2e', 'admin'
         where not exists (select 1 from users where role = 'admin')`,
      );
  });
  // Its own client address: sign-ups here count in the main server's database (`ownAddress`).
  test.use({ baseURL: BILLING, ...ownAddress() });

  // @feature:billing.payment-return @feature:sync.start
  test('without a plan the lists stay on the device; paying turns sync on', async ({
    page,
    context,
  }) => {
    // An address that had its trial: no trial offered, the plan.
    const user = `e2e-pay-${Date.now()}`;
    trialUsed(emailOf(user));
    await setUpPassword(page, BILLING, user);
    await expect(page.getByText("Your lists aren't syncing")).toBeVisible();
    await expect(page.getByTestId('trial-offer')).toHaveCount(0);
    // A server that sells sync asks for no support.
    await expect(page.getByTestId('sidebar-support')).toHaveCount(0);
    await page.getByRole('button', { name: 'Choose a plan' }).first().click();
    await expect(page.getByTestId('plan-state')).toHaveText('No plan');

    await page.getByTestId('plan-price-year').click();
    const [checkout] = await Promise.all([
      context.waitForEvent('page'),
      page.getByTestId('plan-continue').click(),
    ]);
    await expect(checkout.getByTestId('sandbox-page')).toContainText('40\u202f€');
    await checkout.getByTestId('sandbox-pay').click();
    await expect(checkout.getByTestId('billing-return')).toHaveAttribute('data-state', 'done');

    // The app's tab notices by itself, and the banner goes with the next sync.
    await expect(page.getByTestId('plan-state')).toContainText('Yearly', { timeout: 15_000 });
    await expect(page.getByTestId('plan-manage')).toBeVisible();
    await expect(page.getByText("Your lists aren't syncing")).toBeHidden();

    // The provider's page manages it; a cancelled plan runs to the end of the paid year.
    const [portal] = await Promise.all([
      context.waitForEvent('page'),
      page.getByTestId('plan-manage').click(),
    ]);
    await portal.getByTestId('sandbox-cancel').click();
    await expect(portal.getByRole('status')).toBeVisible();
    await expect(page.getByTestId('plan-state')).toContainText('Ends', { timeout: 15_000 });
    await expect(page.getByText("Your lists aren't syncing")).toBeHidden();
  });

  // @feature:billing.play
  test('a plan bought in Google Play is managed there, not bought again (H4wPz55r)', async ({
    page,
    context,
  }) => {
    const user = `e2e-play-paid-${Date.now()}`;
    trialUsed(emailOf(user));
    await setUpPassword(page, BILLING, user);
    await page.getByRole('button', { name: 'Choose a plan' }).first().click();
    const [checkout] = await Promise.all([
      context.waitForEvent('page'),
      page.getByTestId('plan-continue').click(),
    ]);
    await checkout.getByTestId('sandbox-pay').click();
    await expect(page.getByTestId('plan-state')).toContainText('Yearly', { timeout: 15_000 });
    // As if bought in the Play build: the server says where it's paid (PlanInfo.store).
    serverDb(
      `update subscriptions set provider = 'google_play' where account_id =
       (select a.id from billing_accounts a join users u on u.id = a.person_id
        where u.email_hmac = decode($1, 'hex'))`,
      emailHmacHex(emailOf(user)),
    );
    // The reload opens Settings › Plan again (its address).
    await page.reload();
    await expect(page.getByTestId('plan-status')).toContainText('Paid through Google Play.', {
      timeout: 15_000,
    });
    // Nothing to buy here; managing it opens Play's page for its subscription.
    await expect(page.getByTestId('plan-continue')).toHaveCount(0);
    await context.route('https://play.google.com/**', (r) => r.fulfill({ body: 'Play' }));
    const [play] = await Promise.all([
      context.waitForEvent('page'),
      page.getByTestId('plan-play-manage').getByTestId('plan-manage').click(),
    ]);
    await play.waitForURL(/^https:\/\/play\.google\.com\/store\/account\/subscriptions/);
  });

  // @feature:billing.trial @feature:billing.plan @feature:sync.start
  test('sync flow: from local mode into the free trial, a second device, the plan near its end (r4bGwr0l, tkyAb8oM)', async ({
    page,
    context,
    browser,
  }) => {
    test.setTimeout(150_000);
    const email = `e2e-trial-${Date.now()}@example.test`;
    const password = 'e2e-password-123';
    await page.goto('/');
    await page.getByRole('button', { name: 'Get started' }).click();
    await addTask(page, 'Into the trial');

    // Step 1: what it gives, end-to-end encryption among it, and a button that says it starts the
    // free trial, with its end and the price under it. Back leaves it all as it was.
    await account(page, 'Settings');
    // Start syncing opens step 1 over the app, not a page of Settings.
    await page.getByTestId('settings-start-sync').click();
    const start = page.getByTestId('sync-start');
    await expect(start.getByTestId('flow-step')).toHaveText('Step 1 of 3');
    await expect(start.getByTestId('sync-start-perks')).toContainText('End-to-end encrypted');
    await expect(start.getByTestId('sync-start-go')).toHaveText('Start 14-day free trial');
    await expect(start.getByTestId('sync-start-price')).toContainText('Free until');
    // From the least a month costs (a year's twelfth), every plan one tap away, nothing chosen.
    await expect(start.getByTestId('sync-start-price')).toContainText('from 3.33\u202f€ / month');
    await start.getByTestId('trial-see-plans').click();
    await expect(start.getByTestId('plan-cards')).toContainText('40\u202f€');
    await expect(start.getByTestId('plan-cards')).toContainText('4\u202f€');
    await expect(start.getByTestId('plan-cards').getByTestId('plan-year-saves')).toHaveText(
      '2 months free',
    );
    await start.getByTestId('sync-start-back').click();
    await expect(start).toHaveCount(0);
    await expect(tasks(page).filter({ hasText: 'Into the trial' })).toBeVisible();
    await account(page, 'Settings');
    // Start syncing opens step 1 over the app, not a page of Settings.
    await page.getByTestId('settings-start-sync').click();
    await page.getByTestId('sync-start-go').click();

    // Step 2: the account (email and password, then the code mailed to the address).
    await expect(page.getByTestId('sync-start')).toHaveCount(0);
    await expect(page.getByTestId('auth-card').getByTestId('flow-step')).toHaveText('Step 2 of 3');
    // Its back goes to step 1, not to the app; on again from there.
    await page.getByTestId('without-account').click();
    await expect(start.getByTestId('flow-step')).toHaveText('Step 1 of 3', { timeout: 15_000 });
    await start.getByTestId('sync-start-go').click();
    await expect(page.getByTestId('auth-card').getByTestId('flow-step')).toHaveText('Step 2 of 3');
    await signUpWithCode(page, email, password);

    // The trial starts and the tasks move in; the recovery key is the last step, then Sync is on.
    await expect(page.getByTestId('auth-card').getByTestId('flow-step')).toHaveText('Last step', {
      timeout: 30_000,
    });
    await page.getByTestId('rk-later').click();
    await expect(page.getByTestId('sync-done')).toContainText('1 task is in your account');
    // Said in words, with its days.
    await expect(page.getByTestId('sync-done')).toContainText('Your free trial has started');
    await expect(page.getByTestId('sync-done-until')).toContainText('on all your devices');
    await expect(page.getByTestId('trial-days-left')).toHaveText('14 days left');
    // On a computer: a QR code for the phone (QZJa1c2r).
    await expect(page.getByTestId('sync-done-qr').locator('svg')).toBeVisible();
    await page.getByTestId('sync-done-back').click();
    await expect(tasks(page).filter({ hasText: 'Into the trial' })).toBeVisible();
    // Its welcome mail, with the way to a plan on the web.
    expect(await mailTo(email, 'Your tasks now sync between your devices')).toContain(
      '/settings/plan',
    );
    const [grant] = serverDb(
      `select g.until from grants g join billing_accounts a on a.id = g.account_id
       join users u on u.id = a.person_id where u.email_hmac = decode($1, 'hex') and g.kind = 'trial'`,
      emailHmacHex(email),
    );
    const until = Date.parse(String(grant!.until));
    expect(Math.abs(until - (Date.now() + 14 * 24 * 60 * 60_000))).toBeLessThan(5 * 60_000);

    // A second device logs in and gets the tasks: they synced.
    const other = await browser.newContext({ baseURL: BILLING, ...ownAddress() });
    const b = await other.newPage();
    await b.goto('/');
    await haveAccount(b);
    await b.getByLabel('Email').fill(email);
    await b.getByLabel('Password', { exact: true }).fill(password);
    await b.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(tasks(b).filter({ hasText: 'Into the trial' })).toBeVisible({ timeout: 30_000 });
    await other.close();

    // Settings › Plan during the trial: its end, yearly picked, paying starts the year then.
    await account(page, 'Settings');
    await settingsTab(page, 'Plan');
    await expect(page.getByTestId('plan-state')).toContainText('Free trial');
    await expect(page.getByTestId('plan-price-year')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('plan-year-saves')).toHaveText('2 months free');
    await expect(page.getByTestId('plan-starts')).toContainText('the year starts on');
    await page.keyboard.press('Escape');
    // Closed before the reload, or the page opens on Settings › Plan again (its address).
    await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);

    // Three days before the end: the banner asks for a plan (the device's clock moved on).
    await page.clock.setFixedTime(until - 2 * 24 * 60 * 60_000);
    await page.reload();
    await expect(page.getByText('Your free sync ends on')).toBeVisible({ timeout: 15_000 });

    // Ended without a plan: paused, saying when the server copy goes; a plan turns sync on again.
    serverDb(
      `update grants set until = now() - interval '1 day' where kind = 'trial' and account_id =
       (select a.id from billing_accounts a join users u on u.id = a.person_id where u.email_hmac = decode($1, 'hex'))`,
      emailHmacHex(email),
    );
    await page.clock.setFixedTime(Date.now());
    await page.reload();
    await expect(page.getByText('Sync is paused')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('the copy on the server is deleted on')).toBeVisible();
    await page.getByRole('button', { name: 'Choose a plan' }).first().click();
    const [checkout] = await Promise.all([
      context.waitForEvent('page'),
      page.getByTestId('plan-continue').click(),
    ]);
    await checkout.getByTestId('sandbox-pay').click();
    await expect(checkout.getByTestId('billing-return')).toHaveAttribute('data-state', 'done');
    await expect(page.getByTestId('plan-state')).toContainText('Yearly', { timeout: 15_000 });
    await expect(page.getByText('Sync is paused')).toBeHidden();
  });

  test('sync flow in the Play build: the trial starts in the app, then status only (hTzfvT2F)', async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const email = `e2e-play-${Date.now()}@example.test`;
    // The Play build's billing (sellsPlans false), in the web app (billing.svelte.ts).
    await page.addInitScript(() => {
      localStorage.setItem('ensydo:as-play-build', 'true');
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Get started' }).click();
    await addTask(page, 'Trial on the phone');

    // Step 1: the free days, no price, nothing to pay.
    await account(page, 'Settings');
    // Start syncing opens step 1 over the app, not a page of Settings.
    await page.getByTestId('settings-start-sync').click();
    const start = page.getByTestId('sync-start');
    await expect(start.getByTestId('sync-start-price')).toContainText('Free until');
    await expect(start.getByTestId('sync-start-price')).toContainText(
      "We'll email you before it ends.",
    );
    await expect(start).not.toContainText('€');
    await expect(start.getByTestId('trial-see-plans')).toHaveCount(0);
    await expect(start.getByTestId('sync-start-go')).toHaveText('Start 14-day free trial');
    await start.getByTestId('sync-start-go').click();

    // The account, then the trial starts and the tasks move in, as everywhere.
    await signUpWithCode(page, email, 'e2e-password-123');
    await expect(page.getByTestId('auth-card').getByTestId('flow-step')).toHaveText('Last step', {
      timeout: 30_000,
    });
    await page.getByTestId('rk-later').click();
    await expect(page.getByTestId('sync-done-until')).toContainText('on all your devices');
    await page.getByTestId('sync-done-back').click();
    await expect(tasks(page).filter({ hasText: 'Trial on the phone' })).toBeVisible();
    // The way to pay comes by email.
    expect(await mailTo(email, 'Your tasks now sync between your devices')).toContain(
      '/settings/plan',
    );

    // Settings › Plan: its status and the email to come, no prices, no button to pay.
    await account(page, 'Settings');
    await settingsTab(page, 'Plan');
    await expect(page.getByTestId('plan-state')).toContainText('Free until');
    await expect(page.getByTestId('plan-status')).toContainText(
      "We'll email you before the free time ends.",
    );
    await expect(page.getByTestId('plan-price-year')).toHaveCount(0);
    await expect(page.getByTestId('plan-continue')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);

    // Near the end and after it: the banners say so, with no way to pay.
    const [grant] = serverDb(
      `select g.until from grants g join billing_accounts a on a.id = g.account_id
       join users u on u.id = a.person_id where u.email_hmac = decode($1, 'hex') and g.kind = 'trial'`,
      emailHmacHex(email),
    );
    const until = Date.parse(String(grant!.until));
    await page.clock.setFixedTime(until - 2 * 24 * 60 * 60_000);
    await page.reload();
    await expect(page.getByText('Your free sync ends on')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Your tasks stay on your devices after that too.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Choose a plan' })).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('€');
    serverDb(
      `update grants set until = now() - interval '1 day' where kind = 'trial' and account_id =
       (select a.id from billing_accounts a join users u on u.id = a.person_id where u.email_hmac = decode($1, 'hex'))`,
      emailHmacHex(email),
    );
    await page.clock.setFixedTime(Date.now());
    await page.reload();
    await expect(page.getByText('Sync is paused')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('the copy on the server is deleted on')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Choose a plan' })).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('€');
    await account(page, 'Settings');
    await settingsTab(page, 'Plan');
    await expect(page.getByTestId('plan-state')).toHaveText('Paused');
    await expect(page.getByTestId('plan-continue')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('€');
  });

  test('sync flow in the Play build without a trial: a plan is needed, chosen on the web (hTzfvT2F)', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    // A throwaway mail service's address gets no trial (trial.ts).
    const email = `e2e-play-none-${Date.now()}@throwawaymail.com`;
    await page.addInitScript(() => {
      localStorage.setItem('ensydo:as-play-build', 'true');
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Get started' }).click();
    await addTask(page, 'Waits for a plan');
    await account(page, 'Settings');
    // Start syncing opens step 1 over the app, not a page of Settings.
    await page.getByTestId('settings-start-sync').click();
    await page.getByTestId('sync-start-go').click();
    await signUpWithCode(page, email, 'e2e-password-123');

    // No trial: that a plan is needed and where, with nothing to pick or pay here.
    await expect(page.getByTestId('auth-card')).toContainText('Sync needs a plan', {
      timeout: 30_000,
    });
    await expect(page.getByTestId('auth-card')).toContainText('in your account on the web');
    await expect(page.getByTestId('move-plan')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('€');

    // The plan from the web (here: free sync from the admin) is seen when the app comes back.
    serverDb(
      `insert into billing_accounts (kind, person_id) select 'person', id from users
       where email_hmac = decode($1, 'hex') on conflict (person_id) do nothing`,
      emailHmacHex(email),
    );
    serverDb(
      `insert into grants (account_id) select a.id from billing_accounts a
       join users u on u.id = a.person_id where u.email_hmac = decode($1, 'hex')`,
      emailHmacHex(email),
    );
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByTestId('auth-card')).not.toContainText('Sync needs a plan', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('rk-later').or(page.getByTestId('sync-done'))).toBeVisible({
      timeout: 30_000,
    });
  });

  // @feature:onboarding.local-mode @feature:onboarding.start-choice
  test('sync flow: Back and Get started right away open a new app, not the one left (AGvzrtMO)', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByTestId('start-create').click();
    await expect(page.getByTestId('sync-start')).toBeVisible();
    await expect(page.getByTestId('list')).toHaveText([/Inbox/]);
    // (The app's first moments over: the panel then goes without a motion anyway.)
    await expect(page.locator('html')).not.toHaveAttribute('data-tool-switch');
    // Get started, tapped in the frame the start screen is back
    await page.evaluate(() => {
      const old = document.querySelector('[aria-label="Sidebar"]')!;
      const look = () => {
        const go = document.querySelector<HTMLElement>('[data-testid="start-go"]');
        if (!go) return requestAnimationFrame(look);
        document.documentElement.dataset.left = String(old.isConnected);
        go.click();
      };
      look();
    });
    await page.goBack();
    await expect(page.locator('html')).toHaveAttribute('data-left', 'false');
    await addTask(page, 'In the new Inbox');
    await expect(tasks(page)).toHaveText([/In the new Inbox/]);
  });

  test('sync flow ways in: the start screen, Share in local mode, the website link (gFiOFrVt)', async ({
    page,
  }) => {
    await page.goto('/');
    // The start screen: Get started first, with what it gives (no price); Sync my devices opens
    // the flow's step 1, with what the trial asks of you: nothing.
    await expect(page.getByTestId('start-fine')).toHaveText(
      'Free, all features, private to this device.',
    );
    await expect(page.getByTestId('start-login')).toHaveText('Log in');
    await expect(page.getByTestId('start-create')).toHaveText('Sync my devices');
    await page.getByTestId('start-create').click();
    const start = page.getByTestId('sync-start');
    await expect(start.getByTestId('flow-step')).toHaveText('Step 1 of 3');
    await expect(start.getByTestId('trial-checks')).toHaveText(
      /All features.*No card needed.*Nothing to cancel/,
    );
    // Back goes back to the start screen, as it was: the profile made for it is gone.
    await start.getByTestId('sync-start-back').click();
    await expect(start).toHaveCount(0);
    await expect(page.getByTestId('start-go')).toHaveText('Get started');
    // The browser's Back (Android's) does the same.
    await page.getByTestId('start-create').click();
    await expect(start).toBeVisible();
    await page.goBack();
    await expect(start).toHaveCount(0);
    await expect(page.getByTestId('start-go')).toHaveText('Get started');
    await page.getByTestId('start-go').click();
    await addTask(page, 'Mine only');

    // Share stays in local mode and says it needs sync.
    await inNewList(page, 'Together');
    await page.getByRole('main').getByRole('button', { name: 'List menu' }).click();
    await page.getByRole('menuitem', { name: 'Share…' }).click();
    const sheet = page.getByTestId('sync-needed');
    await expect(sheet).toHaveAttribute('data-kind', 'share');
    await expect(page.getByTestId('sync-needed-sheet')).toContainText('Share “Together”');
    await expect(sheet.getByTestId('sync-needed-go')).toHaveText('Start syncing to share');
    // Why it costs money: a service on the servers, everything on the device stays free.
    await expect(sheet.getByTestId('sync-needed-why')).toContainText("runs on Ensydo's servers");
    await expect(sheet).toContainText('Then from 3.33\u202f€ / month, if you choose.');
    await expect(sheet).toContainText('End-to-end encrypted');
    await sheet.getByTestId('sync-needed-not-now').click();
    await expect(sheet).toHaveCount(0);
    await page.getByRole('main').getByRole('button', { name: 'List menu' }).click();
    await page.getByRole('menuitem', { name: 'Share…' }).click();
    await page.getByTestId('sync-needed-go').click();
    await expect(start).toBeVisible();
    await start.getByTestId('sync-start-back').click();

    // The website's "Start syncing" (app.ensydo.com/?sync): step 1, and the address loses it.
    await page.goto('/?sync');
    await expect(start).toBeVisible();
    expect(new URL(page.url()).searchParams.has('sync')).toBe(false);
    await expect(start.getByTestId('sync-start-go')).toBeVisible();
  });

  // @feature:billing.trial
  test('signing up on the login screen starts the trial its form names, said once it has (T0GEFYhj)', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const email = `e2e-signup-${Date.now()}@example.test`;
    await page.goto('/');
    await haveAccount(page);
    await page.getByTestId('tab-signup').click();
    await expect(page.getByTestId('signup-trial-note')).toHaveText(
      'Creating your account starts your 14-day free trial. No card, nothing charged.',
    );
    await signUpWithCode(page, email, 'e2e-password-123');
    const key = (await page.getByTestId('recovery-key').textContent())!.trim();
    await page.getByTestId('rk-next').click();
    await page.getByLabel('Recovery key', { exact: true }).fill(key);
    await page.getByRole('button', { name: 'Finish setup' }).click();
    await afterSetup(page);
    // No offer and no banner first: the trial is on, and said so.
    await expect(page.getByTestId('sync-done')).toContainText('Your free trial has started', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('trial-offer')).toHaveCount(0);
    await page.getByTestId('sync-done-back').click();
    await expect(page.getByText('Your free trial is waiting')).toHaveCount(0);
  });

  // @feature:billing.trial
  test('an account without a plan is offered its trial once; starting it is said, with its days (T0GEFYhj)', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await setUpPassword(page, BILLING, `e2e-offer-${Date.now()}`);

    // Once, over the app: Not now keeps this device only, and leaves a calm banner.
    const offer = page.getByTestId('trial-offer');
    await expect(offer).toBeVisible({ timeout: 15_000 });
    await expect(offer).toContainText('End-to-end encrypted');
    await expect(offer.getByTestId('trial-offer-go')).toHaveText('Start 14-day free trial');
    await offer.getByTestId('trial-offer-not-now').click();
    await expect(offer).toHaveCount(0);
    const banner = page.getByRole('status').filter({ hasText: 'Your free trial is waiting' });
    await expect(banner).toBeVisible();
    await expect(page.getByTestId('notice-tell-us')).toHaveCount(0);
    await page.reload();
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await expect(offer).toHaveCount(0);

    // The account menu says the same; its row opens the offer, whose button starts the trial.
    await page.getByTestId('sidebar-account').click();
    await expect(page.getByTestId('menu-sync')).toContainText('Start free trial');
    await page.getByTestId('menu-sync').click();
    await offer.getByTestId('trial-offer-go').click();
    await expect(page.getByTestId('sync-done')).toContainText('Your free trial has started');
    await expect(page.getByTestId('trial-days-left')).toHaveText('14 days left');
    await expect(page.getByTestId('sync-done-apps')).toContainText('Get the other apps');
    await page.getByTestId('sync-done-back').click();
    await expect(banner).toBeHidden({ timeout: 15_000 });

    // Its days in the account menu and in Settings › Plan.
    await page.getByTestId('sidebar-account').click();
    await expect(page.getByTestId('menu-sync')).toContainText('Free trial · 14 days left');
    await expect(page.getByTestId('menu-sync-progress')).toBeVisible();
    await page.getByTestId('menu-sync').click();
    await expect(page.getByTestId('plan-trial')).toContainText('14 days left');
    await expect(page.getByTestId('plan-trial')).toContainText('End-to-end encrypted');
    await expect(page.getByTestId('plan-trial-after')).toContainText('Nothing is charged.');
  });

  test('an admin gives someone free sync, and an invitation can come with it', async ({
    browser,
  }) => {
    test.slow();
    const boss = `e2e-boss-${Date.now()}`;
    const ctxA = await browser.newContext({ baseURL: BILLING, ...ownAddress() });
    const a = await ctxA.newPage();
    await setUpPassword(a, BILLING, boss);
    cli('set-role', emailOf(boss), 'admin');
    await a.reload();

    const lena = `e2e-lena-${Date.now()}`;
    trialUsed(emailOf(lena));
    const ctxB = await browser.newContext({ baseURL: BILLING, ...ownAddress() });
    const b = await ctxB.newPage();
    await setUpPassword(b, BILLING, lena);
    await expect(b.getByText("Your lists aren't syncing")).toBeVisible();

    await openAdmin(a);
    await settingsTab(a, 'People');
    await a.getByTestId('server-account').filter({ hasText: lena }).click();
    await expect(a.getByTestId('server-plan')).toHaveText('No plan');
    await a.getByTestId('server-free-toggle').click();
    await expect(a.getByTestId('server-plan')).toHaveText('Free');

    await b.reload();
    await expect(b.getByTestId('list').first()).toHaveText(/Inbox/);
    await expect(b.getByText("Your lists aren't syncing")).toBeHidden();
    await account(b, 'Settings');
    await settingsTab(b, 'Plan');
    await expect(b.getByTestId('plan-state')).toHaveText('Free');
    // Nothing to pay or manage.
    await expect(b.getByTestId('plan-picker')).toHaveCount(0);
    await expect(b.getByTestId('plan-manage')).toHaveCount(0);

    // Invitations: the switch is there on a server with billing.
    await settingsTab(a, 'Invitations');
    await expect(a.getByTestId('server-invite-free')).toBeVisible();
    await ctxA.close();
    await ctxB.close();
  });
});

test('a self-hosted server asks for support once, and the switch hides the sidebar button', async ({
  page,
}) => {
  await setUp(page, `e2e-support-${Date.now()}`);
  // At the sidebar's very bottom too, until the switch hides it: it opens Settings › Support Ensydo.
  const inSidebar = page.getByTestId('sidebar-support');
  await expect(inSidebar).toHaveText('Support Ensydo');
  await inSidebar.click();
  const support = page.getByTestId('support');
  await expect(support).toContainText('Support Ensydo');
  await support.getByRole('switch', { name: 'Show Support Ensydo' }).click();
  // The page stays: the switch is only about the sidebar and the request.
  await expect(support.getByRole('button', { name: /^Support/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(inSidebar).toHaveCount(0);
  // Still in Settings' list
  await account(page, 'Settings');
  await settingsTab(page, 'Support Ensydo');
  await expect(support).toBeVisible();
  // No plans here.
  await expect(page.getByRole('tab', { name: 'Plan' })).toHaveCount(0);
});
