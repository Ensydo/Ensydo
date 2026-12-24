import { expect, type Page } from '@playwright/test';
import { deriveKemIdentity, generateKey } from '@ensydo/kernel';
import type { GroupsResponse } from '@ensydo/kernel/protocol-groups';
import {
  emailOf,
  account,
  addTask,
  afterSetup,
  mailTo,
  newList,
  ownAddress,
  settingsTab,
  setUp,
  syncNow,
  test,
} from './helpers';

/**
 * Groups (gpdH6hma): a group, a list shared with everyone in
 * it, a new member who gets that list with the one Accept of the group invitation, and leaving the
 * group, which takes it away again. An invitation from someone whose key changed warns first.
 */
// @feature:groups.manage @feature:share.groups
test('a group: share a list with it, a new member joins it all at once, leaving takes it away', async ({
  browser,
}) => {
  test.slow(); // two people and many syncs
  const stamp = Date.now();
  const [annName, bobName] = [`e2e-gann-${stamp}`, `e2e-gbob-${stamp}`];
  const device = async (name: string) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await setUp(page, name);
    return { ctx, page };
  };
  const { ctx: ctxA, page: ann } = await device(annName);
  const { ctx: ctxB, page: bob } = await device(bobName);
  const groupsPage = async (page: Page) => {
    await account(page, 'Settings');
    await settingsTab(page, 'Groups');
  };

  // Ann's list, and her group, with only her in it so far.
  await newList(ann);
  await ann.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Groceries');
  await ann.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await expect(ann.getByRole('heading', { level: 1 })).toHaveText('Groceries');
  await addTask(ann, 'Milk');
  await syncNow(ann);
  await groupsPage(ann);
  await ann.getByTestId('new-group-name').fill('Family');
  await ann.getByTestId('new-group-name').press('Enter');
  await expect(ann.getByTestId('group-row')).toContainText('Family');
  await ann.keyboard.press('Escape');

  // Groceries shared with everyone in Family (just Ann for now).
  await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await ann.getByRole('menuitem', { name: 'Share…' }).click();
  await ann.getByTestId('share-add-group').filter({ hasText: 'Family' }).click();
  await expect(ann.getByTestId('share-group')).toContainText('Everyone in Family');
  await ann.keyboard.press('Escape');

  // Ann invites Bob to the group: the invitation carries Groceries.
  await groupsPage(ann);
  await ann.getByTestId('group-row').filter({ hasText: 'Family' }).click();
  await ann.getByTestId('group-invite-email').fill(emailOf(bobName));
  await ann.getByTestId('group-invite-email').press('Enter');
  await expect(ann.getByTestId('group-person').filter({ hasText: bobName })).toBeVisible();
  await ann.keyboard.press('Escape');

  // Bob accepts once: he's in Family and has Groceries with Ann's task.
  await syncNow(bob);
  const invitation = bob.getByTestId('group-invitation');
  await expect(invitation).toContainText(`${emailOf(annName)} invited you to the group Family`);
  await invitation.getByRole('button', { name: 'Accept' }).click();
  await expect(invitation).toHaveCount(0);
  await syncNow(bob);
  const groceries = bob.getByTestId('list').filter({ hasText: 'Groceries' });
  await expect(groceries).toBeVisible();
  await groceries.click();
  await expect(bob.getByTestId('task-title').filter({ hasText: 'Milk' }).first()).toBeVisible();

  // Ann's share dialog says Bob is in it through the group.
  await syncNow(ann);
  await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await ann.getByRole('menuitem', { name: 'Share…' }).click();
  await expect(ann.getByTestId('share-group')).toContainText(bobName);
  await ann.keyboard.press('Escape');

  // Bob leaves Family: Groceries goes with it.
  await groupsPage(bob);
  await bob.getByTestId('group-row').filter({ hasText: 'Family' }).click();
  await bob.getByTestId('group-leave').click();
  await expect(bob.getByTestId('group-leave-dialog')).toContainText('Leave Family?');
  await bob.getByTestId('group-leave-confirm').click();
  await expect(bob.getByTestId('group-row')).toHaveCount(0);
  await bob.keyboard.press('Escape');
  await syncNow(bob);
  await expect(bob.getByTestId('list').filter({ hasText: 'Groceries' })).toHaveCount(0);

  // Invited again, with another key than the one Bob knows for Ann: the invitation warns
  // and shows the security code, and Accept still joins. (A new key: a worker's accounts share one.)
  const { kemPublicKey } = await deriveKemIdentity(await generateKey());
  await ctxB.route('**/api/groups', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const json = (await response.json()) as GroupsResponse;
    for (const { from, shares } of json.invites)
      for (const user of [from, ...shares.map((s) => s.from)]) user.kemPublicKey = kemPublicKey;
    await route.fulfill({ response, json });
  });
  await groupsPage(ann);
  await ann.getByTestId('group-row').filter({ hasText: 'Family' }).click();
  await ann.getByTestId('group-invite-email').fill(emailOf(bobName));
  await ann.getByTestId('group-invite-email').press('Enter');
  await expect(ann.getByTestId('group-person').filter({ hasText: bobName })).toBeVisible();
  await syncNow(bob);
  await expect(invitation.getByRole('alert')).toContainText('Their key changed since last time');
  await expect(invitation.getByTestId('group-invitation-code')).toHaveText(/\d/);
  await invitation.getByRole('button', { name: 'Accept' }).click();
  await expect(invitation).toHaveCount(0);
  await expect(groceries).toBeVisible();

  await ctxA.close();
  await ctxB.close();
});

/**
 * Inviting someone without an account to a group (gpdH6hma): an invitation by email, the sign-up
 * link, and the group invitation the owner's app sends by itself once they have their keys.
 */
// @feature:groups.manage
test('a group invites someone without an account; they sign up and join it', async ({
  browser,
}) => {
  test.slow(); // two people, a sign-up, several syncs
  const stamp = Date.now();
  const annName = `e2e-gpend-ann-${stamp}`;
  const to = `e2e-gpend-new-${stamp}@example.test`;
  const ctxA = await browser.newContext();
  const ann = await ctxA.newPage();
  await setUp(ann, annName);
  await account(ann, 'Settings');
  await settingsTab(ann, 'Groups');
  await ann.getByTestId('new-group-name').fill('Family');
  await ann.getByTestId('new-group-name').press('Enter');
  await ann.getByTestId('group-row').filter({ hasText: 'Family' }).click();
  await ann.getByTestId('group-invite-email').fill(to);
  await ann.getByTestId('group-invite-email').press('Enter');
  const offer = ann.getByTestId('share-new-person');
  await expect(offer).toContainText(`No one with a confirmed email ${to} uses Ensydo here yet.`);
  await expect(offer).toContainText("the group's invitation goes to them by itself");
  await offer.getByRole('button', { name: 'Email them an invite' }).click();
  await expect(ann.getByTestId('pending-invite')).toContainText(to);
  await expect(ann.getByTestId('pending-invite')).toContainText('Invited · waiting for them');
  await ann.keyboard.press('Escape');

  // The email names a group, not which one, and carries a sign-up link.
  const mail = await mailTo(to, 'wants to add you to a group');
  expect(mail).toContain(emailOf(annName));
  expect(mail).not.toContain('Family');
  const link = new URL(/https?:\/\/\S+\/join#\S+/.exec(mail)![0]);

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

  // Ann's app sends the group invitation by itself; Bob accepts it and is in Family.
  const invitation = bob.getByTestId('group-invitation');
  await expect(async () => {
    await syncNow(ann);
    await syncNow(bob);
    await expect(invitation).toContainText('invited you to the group Family', { timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await invitation.getByRole('button', { name: 'Accept' }).click();
  await expect(invitation).toHaveCount(0);
  await account(bob, 'Settings');
  await settingsTab(bob, 'Groups');
  await expect(bob.getByTestId('group-row')).toContainText('Family');

  // In Ann's group page Bob is a member now, no longer waiting.
  await syncNow(ann);
  await account(ann, 'Settings');
  await settingsTab(ann, 'Groups');
  await ann.getByTestId('group-row').filter({ hasText: 'Family' }).click();
  await expect(ann.getByTestId('group-person').filter({ hasText: to })).toBeVisible();
  await expect(ann.getByTestId('pending-invite')).toHaveCount(0);
  await ctxA.close();
  await ctxB.close();
});
