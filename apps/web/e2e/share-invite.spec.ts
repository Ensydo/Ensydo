import { execFileSync } from 'node:child_process';
import { expect, type Page } from '@playwright/test';
import {
  account,
  addTask,
  afterSetup,
  mailTo,
  newList,
  openAdmin,
  ownAddress,
  settingsTab,
  setUp,
  setUpPassword,
  syncNow,
  test,
  toast,
  E2E_DATA_KEY,
} from './helpers';
import { expectNotCredential } from './not-credential';

/**
 * Sharing with people who have no account yet (pending shares, tasks ByFAQnn3, qsRHlgMM) and
 * confirming the email (SmU5qJFE). The e2e server has open sign-up and writes emails to a file
 * (mailTo); its invite-only app (INVITE_ONLY) has the 'Ask the admin to invite' side.
 */

const instance = Number(process.env.TEST_INSTANCE ?? 0);
const cli = (...args: string[]) =>
  execFileSync('pnpm', ['--filter', '@ensydo/server', 'exec', 'tsx', 'src/cli.ts', ...args], {
    env: {
      ...process.env,
      ENSYDO_DATA_KEY: E2E_DATA_KEY,
      DATABASE_URL:
        process.env.E2E_DATABASE_URL ??
        `postgres://ensydo:ensydo@127.0.0.1:55432/ensydo_e2e${instance ? `_${instance}` : ''}`,
    },
  });

async function listNamed(page: Page, name: string) {
  await newList(page);
  await page.getByRole('dialog').getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
}

async function lookUp(page: Page, email: string) {
  await page.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await page.getByRole('menuitem', { name: 'Share…' }).click();
  const field = page.getByLabel('Email of the person to share with');
  await expectNotCredential(field);
  await field.fill(email);
  await page.getByTestId('share-dialog').getByRole('button', { name: 'Add', exact: true }).click();
}

// @feature:share.invite-by-email
test('invite someone without an account: they sign up from the email and the invitation is there', async ({
  browser,
}) => {
  test.slow(); // two people, a sign-up, several syncs
  const stamp = Date.now();
  const annName = `e2e-pend-ann-${stamp}`;
  const to = `e2e-pend-new-${stamp}@example.test`;
  const ctxA = await browser.newContext();
  const ann = await ctxA.newPage();
  await setUp(ann, annName);
  await listNamed(ann, 'Trip');
  await addTask(ann, 'Book the ferry');
  await syncNow(ann);

  await lookUp(ann, to);
  const offer = ann.getByTestId('share-new-person');
  await expect(offer).toContainText(`No one with a confirmed email ${to} uses Ensydo here yet.`);
  await offer.getByRole('button', { name: 'Email them an invite' }).click();
  const row = ann.getByTestId('pending-invite');
  await expect(row).toContainText(to);
  await expect(row).toContainText('Invited · waiting for them to join');
  await expect(offer).toHaveCount(0);
  await ann.keyboard.press('Escape');

  // The email: who wants to share, a sign-up link, nothing about the list.
  const mail = await mailTo(to, 'wants to share a list with you');
  expect(mail).toContain(`${annName}@example.test`);
  expect(mail).not.toContain('Trip');
  const link = new URL(/https?:\/\/\S+\/join#\S+/.exec(mail)![0]);

  // Bob signs up through it: the address is filled in, and it's confirmed by the link.
  const ctxB = await browser.newContext(ownAddress());
  const bob = await ctxB.newPage();
  await bob.goto(link.pathname + link.hash);
  await expect(bob.getByTestId('join-email')).toHaveValue(to);
  await bob.getByLabel('Password', { exact: true }).fill('pending-password');
  await bob.getByRole('button', { name: 'Create account' }).click();
  const key = (await bob.getByTestId('recovery-key').textContent())!.trim();
  await bob.getByTestId('rk-next').click();
  await bob.getByLabel('Recovery key', { exact: true }).fill(key);
  await bob.getByRole('button', { name: 'Finish setup' }).click();
  await afterSetup(bob);
  await expect(bob.getByTestId('list')).toHaveText([/Inbox/]);
  // Confirmed by the link: no banner asking for it.
  await expect(toast(bob, 'Confirm your email')).toHaveCount(0);

  // Ann's app sends the invitation by itself once Bob has his keys; Bob accepts it.
  await expect(async () => {
    await syncNow(ann);
    await syncNow(bob);
    await expect(bob.getByTestId('invitation')).toContainText(
      `${annName}@example.test shared “Trip”`,
      { timeout: 1000 },
    );
  }).toPass({ timeout: 30_000 });
  await bob.getByTestId('invitation').getByRole('button', { name: 'Accept' }).click();
  await bob.getByTestId('list').filter({ hasText: 'Trip' }).click();
  await expect(bob.getByText('Book the ferry')).toBeVisible();

  // In Ann's share sheet Bob is a member now, no longer waiting.
  await ann.getByTestId('list').filter({ hasText: 'Trip' }).click();
  await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await ann.getByRole('menuitem', { name: 'Share…' }).click();
  await expect(ann.getByTestId('member').filter({ hasText: to })).toBeVisible();
  await expect(ann.getByTestId('pending-invite')).toHaveCount(0);
  await ctxA.close();
  await ctxB.close();
});

// @feature:share.withdraw
test('withdraw an invitation that waits for someone to join', async ({ page }) => {
  const stamp = Date.now();
  await setUp(page, `e2e-pend-wd-${stamp}`);
  await listNamed(page, 'Garden');
  await syncNow(page);
  const to = `e2e-pend-wd-new-${stamp}@example.test`;
  await lookUp(page, to);
  await page.getByRole('button', { name: 'Email them an invite' }).click();
  await expect(page.getByTestId('pending-invite')).toContainText(to);
  await page.getByRole('button', { name: `Withdraw the invitation to ${to}` }).click();
  await expect(page.getByTestId('pending-invite')).toHaveCount(0);
});

/**
 * The e2e server's third app: invite-only password sign-up, same database
 * (apps/server/dev/e2e-server.ts: the app's port + 6; the Docker stack's ensydo-invite service).
 */
const INVITE_ONLY =
  process.env.E2E_INVITE_ONLY_URL ??
  (process.env.E2E_BASE_URL ? '' : `http://127.0.0.1:${8796 + instance * 10}`);

// @feature:share.admin-invite @feature:admin.invite-requests @feature:account.sign-up-invite-only
test('invite-only servers without discovery: ask the admin, who invites; they accept and join', async ({
  browser,
}) => {
  test.skip(!INVITE_ONLY, 'no invite-only server (E2E_INVITE_ONLY_URL)');
  test.slow(); // three people, a sign-up, several syncs
  const open = test.info().project.use.baseURL!;
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const annName = `e2e-pend-req-${stamp}`;
  const bossName = `e2e-pend-boss-${stamp}`;
  const to = `e2e-pend-req-new-${stamp}@example.test`;
  // Accounts on an invite-only server come from somewhere: these two from the open app.
  const ctxA = await browser.newContext({ baseURL: INVITE_ONLY, ...ownAddress() });
  const ann = await ctxA.newPage();
  // Signed up with a code, so her email is confirmed: only a confirmed email invites (BePAS4kb).
  await setUpPassword(ann, INVITE_ONLY, annName, undefined, { signUpAt: open });
  await listNamed(ann, 'Band');
  await addTask(ann, 'Book the rehearsal room');
  await syncNow(ann);

  // Like app.ensydo.com, this server finds nobody by email (yHxA385P): any address that isn't a
  // contact gets the same Invite, and the row says only that it waits.
  await lookUp(ann, to);
  await expect(ann.getByRole('button', { name: 'Email them an invite' })).toHaveCount(0);
  await expect(ann.getByTestId('share-new-person')).toContainText(
    "They'll get an invitation. You'll see them here once they accept.",
  );
  await ann.getByRole('button', { name: `Invite ${to}` }).click();
  await expect(ann.getByTestId('pending-invite')).toContainText(to);
  await expect(ann.getByTestId('pending-invite')).toContainText('Waiting for them');
  await ann.keyboard.press('Escape');

  // The admin sees the request in Admin › Invitations; Invite emails a join invitation.
  const ctxBoss = await browser.newContext({ baseURL: INVITE_ONLY, ...ownAddress() });
  const boss = await ctxBoss.newPage();
  await setUpPassword(boss, INVITE_ONLY, bossName, undefined, { signUpAt: open });
  cli('set-role', `${bossName}@example.test`, 'admin');
  await boss.reload();
  await openAdmin(boss);
  await settingsTab(boss, 'Invitations');
  const request = boss.getByTestId('join-request').filter({ hasText: to });
  await expect(request).toContainText(`Asked by ${annName}@example.test`);
  await request.getByRole('button', { name: 'Invite' }).click();
  await expect(boss.getByTestId('server-invite-link')).toContainText(`Invitation sent to ${to}`);
  const mail = await mailTo(to, 'invited you to Ensydo');
  expect(mail).not.toContain('Band');
  const link = new URL(/https?:\/\/\S+\/join#\S+/.exec(mail)![0]);
  expect(link.origin).toBe(new URL(INVITE_ONLY).origin);
  await ctxBoss.close();

  // Bob joins through it, on the invite-only server.
  const ctxB = await browser.newContext({ baseURL: INVITE_ONLY, ...ownAddress() });
  const bob = await ctxB.newPage();
  await bob.goto(link.pathname + link.hash);
  // The invitation's address first: until the server answered, the email field is empty, and a
  // Create account sends nothing (release 0.650.0: no recovery key for 3 min, Nc2xH7sO).
  await expect(bob.getByTestId('join-email')).toHaveValue(to);
  await bob.getByLabel('Password', { exact: true }).fill('pending-password');
  await bob.getByRole('button', { name: 'Create account' }).click();
  const key = (await bob.getByTestId('recovery-key').textContent())!.trim();
  await bob.getByTestId('rk-next').click();
  await bob.getByLabel('Recovery key', { exact: true }).fill(key);
  await bob.getByRole('button', { name: 'Finish setup' }).click();
  await afterSetup(bob);
  await expect(bob.getByTestId('list')).toHaveText([/Inbox/]);

  // Bob is asked first: who wants to share, with their security code, never the list's name.
  await acceptRequest(bob, annName);
  await joinedAfterSync(ann, bob, 'Band', 'Book the rehearsal room');

  // In Ann's share sheet Bob is a member now, no longer waited for.
  await ann.getByTestId('list').filter({ hasText: 'Band' }).click();
  await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await ann.getByRole('menuitem', { name: 'Share…' }).click();
  await expect(ann.getByTestId('member').filter({ hasText: to })).toBeVisible();
  await expect(ann.getByTestId('pending-invite')).toHaveCount(0);
  await ctxA.close();
  await ctxB.close();
});

/**
 * Accepts the share request from `name` (`name@example.test`) in its sheet (servers without user
 * discovery): by their name, with their email and security code.
 */
async function acceptRequest(page: Page, name: string) {
  const sheet = page.getByTestId('share-request');
  // No syncNow here: the server wakes the invitee's app for the request, and the sheet is modal
  // (the account menu's Sync now can't be reached under it, and its Escape would put it off).
  await expect(page.getByTestId('share-request-title')).toHaveText(
    `${name} wants to share a list with you`,
    { timeout: 30_000 },
  );
  await expect(sheet).toContainText(`${name}@example.test`);
  await expect(page.getByTestId('share-request-code')).toBeVisible();
  await page.getByTestId('share-request-accept').click();
}

/** After Accept: "Joining …" until the inviter's app sent the keys, then the list is just there. */
async function joinedAfterSync(inviter: Page, page: Page, list: string, task: string) {
  await expect(page.getByTestId('share-request-joining')).toBeVisible();
  await expect(async () => {
    await syncNow(inviter);
    await syncNow(page);
    await expect(page.getByTestId('list').filter({ hasText: list })).toBeVisible({
      timeout: 1000,
    });
  }).toPass({ timeout: 30_000 });
  // Joined without a second question.
  await expect(page.getByTestId('invitation')).toHaveCount(0);
  await expect(page.getByTestId('share-request-joining')).toHaveCount(0);
  await page.getByTestId('list').filter({ hasText: list }).click();
  await expect(page.getByText(task)).toBeVisible();
}

test('without discovery an account looks like nobody until it accepts; then it is a contact', async ({
  browser,
}) => {
  test.skip(!INVITE_ONLY, 'no invite-only server (E2E_INVITE_ONLY_URL)');
  test.slow(); // two people, several syncs
  const open = test.info().project.use.baseURL!;
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const annName = `e2e-req-ann-${stamp}`;
  const bobName = `e2e-req-bob-${stamp}`;
  const bobEmail = `${bobName}@example.test`;
  const ctxA = await browser.newContext({ baseURL: INVITE_ONLY, ...ownAddress() });
  const ann = await ctxA.newPage();
  await setUpPassword(ann, INVITE_ONLY, annName, undefined, { signUpAt: open });
  const ctxB = await browser.newContext({ baseURL: INVITE_ONLY, ...ownAddress() });
  const bob = await ctxB.newPage();
  await setUpPassword(bob, INVITE_ONLY, bobName, undefined, { signUpAt: open });
  await listNamed(ann, 'Garden');
  await addTask(ann, 'Plant the tulips');
  await syncNow(ann);

  // Bob has an account, and the sheet answers just as for a stranger.
  await lookUp(ann, bobEmail);
  await expect(ann.getByTestId('share-new-person')).toContainText(
    "They'll get an invitation. You'll see them here once they accept.",
  );
  await ann.getByRole('button', { name: `Invite ${bobEmail}` }).click();
  await expect(ann.getByTestId('pending-invite')).toContainText('Waiting for them');
  await ann.keyboard.press('Escape');
  expect(await mailTo(bobEmail, 'invited you to a shared list')).not.toContain('Garden');

  await acceptRequest(bob, annName);
  await joinedAfterSync(ann, bob, 'Garden', 'Plant the tulips');

  // Bob is Ann's contact now: typing suggests him, and a tap invites him at once.
  await listNamed(ann, 'Kitchen');
  await syncNow(ann);
  await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await ann.getByRole('menuitem', { name: 'Share…' }).click();
  await ann.getByLabel('Email of the person to share with').fill(bobName.slice(0, 10));
  await ann.getByTestId('share-suggestion').filter({ hasText: bobEmail }).click();
  await expect(ann.getByTestId('invited').filter({ hasText: bobEmail })).toBeVisible();
  await expect(async () => {
    await syncNow(bob);
    await expect(bob.getByTestId('invitation')).toContainText('Kitchen', { timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await ctxA.close();
  await ctxB.close();
});

/** The code of the newest confirmation email to `email` (QTz8rUC7), not the sign-up's. */
async function confirmCode(email: string) {
  const mail = await mailTo(email, 'to confirm this address');
  return /^(\d{6})$/m.exec(mail)![1]!;
}

test('an unconfirmed email: the banner opens Settings, where a mailed code confirms it', async ({
  browser,
}) => {
  const page = await (await browser.newContext(ownAddress())).newPage();
  const user = `e2e-confirm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const email = `${user}@example.test`;
  // An account from before sign-up codes.
  await setUpPassword(page, test.info().project.use.baseURL!, user, undefined, {
    unconfirmed: true,
  });
  const banner = toast(page, 'Confirm your email');
  await expect(banner).toContainText(`once ${email} is confirmed`);
  await banner.getByRole('button', { name: 'Confirm' }).click();

  // Settings › Privacy & security, the code already on its way.
  const status = page.getByTestId('email-status');
  await expect(status).toContainText('Not confirmed yet');
  const code = page.getByTestId('email-confirm-code');
  await expect(code).toBeVisible();
  const first = await confirmCode(email);

  // Closed and opened again: no second code goes out by itself (a few an hour), Confirm asks.
  await page.keyboard.press('Escape');
  // Gone, not still closing: a dialog reopened mid-exit keeps its open form.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await account(page, 'Settings');
  await settingsTab(page, 'Privacy & security');
  await expect(status).toContainText('Not confirmed yet');
  await expect(page.getByTestId('email-confirm')).toHaveCount(0);
  await status.getByTestId('email-confirm-open').click();
  await expect(code).toBeVisible();
  // That press mailed a new code, which replaces the first.
  let right = first;
  await expect
    .poll(async () => (right = await confirmCode(email)), { timeout: 15_000 })
    .not.toBe(first);

  // A wrong code says so and confirms nothing.
  await code.fill(right === '000000' ? '111111' : '000000');
  await expect(page.getByTestId('email-confirm').getByRole('alert')).toContainText(
    "That code doesn't match",
  );
  await code.fill(right); // six digits submit by themselves
  await expect(toast(page, 'Your email is confirmed')).toBeVisible();
  await expect(status).toContainText('Confirmed');
  await expect(page.getByTestId('email-confirm')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(toast(page, 'Confirm your email')).toHaveCount(0);
});

test('an unconfirmed email invites nobody: the share dialog asks to confirm first (BePAS4kb)', async ({
  browser,
}) => {
  const page = await (await browser.newContext(ownAddress())).newPage();
  const user = `e2e-confirm-share-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const email = `${user}@example.test`;
  // An account from before sign-up codes: new ones start confirmed.
  await setUpPassword(page, test.info().project.use.baseURL!, user, undefined, {
    unconfirmed: true,
  });
  await listNamed(page, 'Plans');
  await syncNow(page);
  await page.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await page.getByRole('menuitem', { name: 'Share…' }).click();
  const ask = page.getByTestId('share-confirm-first');
  await expect(ask).toContainText('Confirm your email first');
  await expect(page.getByLabel('Email of the person to share with')).toHaveCount(0);
  // Confirming right here, with the code mailed to it: then the sheet invites.
  await ask.getByRole('button', { name: 'Confirm' }).click();
  await page.getByTestId('email-confirm-code').fill(await confirmCode(email));
  await expect(toast(page, 'Your email is confirmed')).toBeVisible();
  await expect(ask).toHaveCount(0);
  await expect(page.getByLabel('Email of the person to share with')).toBeVisible();
});
