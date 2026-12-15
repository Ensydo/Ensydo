import { execFileSync } from 'node:child_process';
import { expect } from '@playwright/test';
import {
  afterSetup,
  mailedCode,
  mailTo,
  openAdmin,
  ownAddress,
  settingsTab,
  setUp,
  test,
  E2E_DATA_KEY,
} from './helpers';
import { expectNotCredential } from './not-credential';

const instance = Number(process.env.TEST_INSTANCE ?? 0);

/** The server's admin command line, on the e2e database. */
const cli = (...args: string[]) =>
  execFileSync('pnpm', ['--filter', '@ensydo/server', 'exec', 'tsx', 'src/cli.ts', ...args], {
    env: {
      ...process.env,
      ENSYDO_DATA_KEY: E2E_DATA_KEY,
      // Against the Docker image: its database (dev/compose.e2e.yaml).
      DATABASE_URL:
        process.env.E2E_DATABASE_URL ??
        `postgres://ensydo:ensydo@127.0.0.1:55432/ensydo_e2e${instance ? `_${instance}` : ''}`,
    },
  });

// @feature:account.sign-up-invite-only
test('an invitee picks their own address: proven with a code, the invitation is used', async ({
  browser,
}) => {
  test.slow();
  const name = `e2e-admin-own-${Date.now()}`;
  const ctxA = await browser.newContext();
  const a = await ctxA.newPage();
  await setUp(a, name);
  cli('set-role', `${name}@example.test`, 'admin');
  await a.reload();
  await openAdmin(a);
  await settingsTab(a, 'Invitations');
  const to = `e2e-invited-${Date.now()}@example.test`;
  await a.getByLabel('Invite someone').fill(to);
  await a.getByTestId('server-invite').click();
  const link = new URL((await a.getByTestId('server-invite-url').textContent())!.trim());
  const phone = { width: 412, height: 915 };

  // The privacy note under Create account, wrapped on a phone (German, the longer text): its lock
  // sits in the first line, right before the words, not at the far left edge (yGBG4IC6).
  const ctxD = await browser.newContext({ ...ownAddress(), locale: 'de-DE', viewport: phone });
  const d = await ctxD.newPage();
  await d.goto(link.pathname + link.hash);
  await expect(d.getByTestId('join-email')).toHaveValue(to);
  // Centred as one line with it: as much room left of the lock as right of the first line, at
  // every phone width (beside the text, the lock stayed at the edge and the gap grew).
  for (let width = 340; width <= 430; width += 10) {
    await d.setViewportSize({ width, height: phone.height });
    const note = await d.getByTestId('privacy-short').evaluate((p) => {
      const box = p.getBoundingClientRect();
      const lock = p.querySelector('svg')!.getBoundingClientRect();
      const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT, (n) =>
        n.textContent!.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
      );
      const range = document.createRange();
      range.selectNodeContents(walk.nextNode()!);
      const lines = range.getClientRects();
      const first = lines[0]!;
      return {
        lines: lines.length,
        gap: first.left - lock.right,
        lock: lock.width,
        uneven: Math.abs(lock.left - box.left - (box.right - first.right)),
        offset: Math.abs(first.top + first.bottom - lock.top - lock.bottom) / 2,
      };
    });
    expect(note.lines, `${width}px`).toBeGreaterThan(1);
    expect(note.gap, `${width}px`).toBeGreaterThanOrEqual(0);
    expect(note.gap, `${width}px`).toBeLessThan(note.lock);
    expect(note.uneven, `${width}px`).toBeLessThan(2);
    expect(note.offset, `${width}px`).toBeLessThan(4);
  }
  await ctxD.close();

  // Another address than the invited one: the code mailed to it first, then the account.
  const own = `e2e-own-${Date.now()}@example.test`;
  const ctxB = await browser.newContext({ ...ownAddress(), viewport: phone });
  const b = await ctxB.newPage();
  await b.goto(link.pathname + link.hash);
  await expect(b.getByTestId('join-email')).toHaveValue(to);
  await b.getByLabel('Password', { exact: true }).fill('joined-password');
  // The invited address in other letters is still that address: no code.
  await b.getByTestId('join-email').fill(to.toUpperCase());
  await expect(b.getByRole('button', { name: 'Create account' })).toBeVisible();
  await b.getByTestId('join-email').fill(own);
  await b.getByRole('button', { name: 'Continue' }).click();
  await expect(b.getByTestId('auth-sub')).toContainText(own);
  // Back from the code: the form as it was; then on to the code again.
  await b.getByTestId('signup-code-back').click();
  await expect(b.getByTestId('join-email')).toHaveValue(own);
  await b.getByRole('button', { name: 'Continue' }).click();
  await expect(b.getByTestId('auth-sub')).toContainText(own);
  await b.getByTestId('signup-code').fill(await mailedCode(own));
  const key = (await b.getByTestId('recovery-key').textContent())!.trim();
  await b.getByTestId('rk-next').click();
  await b.getByLabel('Recovery key', { exact: true }).fill(key);
  await b.getByRole('button', { name: 'Finish setup' }).click();
  await afterSetup(b);
  await expect(b.getByTestId('list')).toHaveText([/Inbox/]);

  // The invitation is used up by that account.
  await settingsTab(a, 'People');
  await expect(a.getByTestId('server-account').filter({ hasText: own })).toHaveCount(1);
  await settingsTab(a, 'Invitations');
  await expect(a.getByTestId('server-invitation').filter({ hasText: to })).toContainText('Joined');

  await ctxA.close();
  await ctxB.close();
});

// @feature:admin.invitations @feature:admin.people @feature:account.sign-up-invite-only
test('an admin invites someone, who joins with the link; blocking signs them out', async ({
  browser,
}) => {
  test.slow();
  const name = `e2e-admin-${Date.now()}`;
  const ctxA = await browser.newContext();
  const a = await ctxA.newPage();
  await setUp(a, name);
  cli('set-role', `${name}@example.test`, 'admin');
  await a.reload();

  // Admin › Invitations: invite by email, the link is shown once.
  await openAdmin(a);
  await settingsTab(a, 'Invitations');
  const to = `e2e-invited-${Date.now()}@example.test`;
  await expectNotCredential(a.getByLabel('Invite someone'));
  await a.getByLabel('Invite someone').fill(to);
  await a.getByTestId('server-invite').click();
  await expect(a.getByTestId('server-invite-link')).toContainText(`Invitation sent to ${to}`);
  const shown = (await a.getByTestId('server-invite-url').textContent())!.trim();
  const mail = await mailTo(to, 'invited you to Ensydo');
  expect(mail).toContain(shown);

  // The invitee opens the link: the join page, the email filled in, and creates the account.
  const ctxB = await browser.newContext(ownAddress());
  const b = await ctxB.newPage();
  const link = new URL(shown);
  await b.goto(link.pathname + link.hash);
  await expect(b.getByRole('heading', { level: 1 })).toHaveText(/invited you$|^You're invited$/);
  await expect(b.getByTestId('auth-sub')).toHaveText(/^to Ensydo on /);
  // Filled in with the address the invitation came to.
  await expect(b.getByTestId('join-email')).toHaveValue(to);
  // Signing up from an invitation: no "without an account" detour.
  await expect(b.getByTestId('without-account')).toHaveCount(0);
  await b.getByLabel('Password', { exact: true }).fill('joined-password');
  await b.getByRole('button', { name: 'Create account' }).click();
  // Before the key: plain words that nobody, not even the admin, can bring the data back.
  await expect(b.getByText(/not even the server's admin/)).toBeVisible();
  await expect(b.getByTestId('auth-sub')).toContainText('forget your password');
  const key = (await b.getByTestId('recovery-key').textContent())!.trim();
  await b.getByTestId('rk-next').click();
  await b.getByLabel('Recovery key', { exact: true }).fill(key);
  await b.getByRole('button', { name: 'Finish setup' }).click();
  await afterSetup(b);
  await expect(b.getByTestId('list')).toHaveText([/Inbox/]);

  // The link is used up: a second browser gets the message instead of the form.
  const ctxC = await browser.newContext();
  const c = await ctxC.newPage();
  await c.goto(link.pathname + link.hash);
  await expect(c.getByRole('heading', { name: 'This invitation has expired' })).toBeVisible();
  // No dead end: starting without an account, or logging in.
  await expect(c.getByTestId('join-invalid-start')).toHaveText('Get started without an account');
  await expect(c.getByTestId('join-invalid-login')).toBeVisible();

  // The admin sees it joined, and blocks the new account from People.
  await settingsTab(a, 'People');
  await settingsTab(a, 'Invitations');
  await expect(a.getByTestId('server-invitation').filter({ hasText: to })).toContainText('Joined');
  await settingsTab(a, 'People');
  await a.getByTestId('server-account').filter({ hasText: to }).click();
  await expect(a.getByTestId('server-person')).toContainText('Password');
  await a.getByTestId('server-block').click();
  await a.getByTestId('server-block-confirm').click();
  await expect(a.getByTestId('server-person')).toContainText("Blocked: can't sign in");

  // Signed out: after a reload the login, and logging in again is refused.
  await b.reload();
  await b.getByLabel('Email').fill(to);
  await b.getByLabel('Password', { exact: true }).fill('joined-password');
  await b.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(b.getByRole('alert')).toHaveText("This account is blocked. Ask the server's admin.");

  await a.getByTestId('server-unblock').click();
  await b.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(b.getByTestId('list')).toHaveText([/Inbox/]);

  await ctxA.close();
  await ctxB.close();
  await ctxC.close();
});
