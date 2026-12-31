import { expect, type Page } from '@playwright/test';
import { test, setUp, emailOf, openHistory, syncNow, tasks, saved, toast } from './helpers';

/*
 * Lists someone may only look at (TZUZD20X): the owner chooses "Can change" or "Can look" for each
 * person. Who can look sees everything in the list and nothing that would change it; what they
 * wrote offline before they heard of it is kept as drafts.
 */

/** Opens the list's Share… from its menu */
async function openShare(page: Page) {
  await page.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await page.getByRole('menuitem', { name: 'Share…' }).click();
  await expect(page.getByTestId('share-dialog')).toBeVisible();
}

const inSidebar = (page: Page, name: string) => page.getByTestId('list').filter({ hasText: name });

// @feature:share.look-only
test('share a list to look at: they read it and can’t change it, until the owner lets them', async ({
  browser,
}) => {
  test.slow(); // two users
  const stamp = Date.now();
  const [annName, bobName] = [`e2e-look-ann-${stamp}`, `e2e-look-bob-${stamp}`];
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const bob = await ctxB.newPage();
  await setUp(bob, bobName);
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const ann = await ctxA.newPage();
  await setUp(ann, annName, async (s) => {
    const trip = await s.list('Trip', {
      description: 'Ferry at nine',
      tasks: [{ title: 'Pack bags', body: 'Not the big one' }, { title: 'Book the ferry' }],
    });
    s.open(trip);
  });

  // Ann picks "Can look" for whoever she adds, and reads what that means.
  await openShare(ann);
  const share = ann.getByTestId('share-dialog');
  await expect(share.getByTestId('share-adding-role')).toHaveText('Can change');
  await share.getByTestId('share-adding-role').click();
  await ann.getByTestId('role-viewer').click();
  await expect(share.getByTestId('share-adding')).toContainText('can’t change it');
  await ann.getByLabel('Email of the person to share with').fill(emailOf(bobName));
  await share.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(share.getByTestId('invited').getByTestId('member-role')).toHaveText('Can look');

  // Bob's invitation says so; accepted, he reads the list.
  await syncNow(bob);
  const banner = bob.getByTestId('invitation-banner');
  await expect(banner.getByTestId('invitation-banner-text')).toHaveText(
    `${annName} shared “Trip” with you, to look at`,
    { timeout: 15_000 },
  );
  await banner.getByRole('button', { name: 'Accept' }).click();
  await expect(bob.getByRole('heading', { level: 1 })).toHaveText('Trip');
  await expect(bob.getByTestId('list-look-mark')).toBeVisible();
  await expect(bob.getByTestId('list-look-notes')).toHaveText('Ferry at nine');
  await expect(tasks(bob)).toHaveCount(2);

  // Nothing there that would change it: no box to tick, no place to add, no Share or Rename.
  const main = bob.getByRole('main');
  await expect(main.getByRole('checkbox')).toHaveCount(0);
  await expect(bob.getByTestId('add-row-task')).toHaveCount(0);
  await main.getByRole('button', { name: 'List menu' }).click();
  await expect(bob.getByRole('menuitem', { name: /Leave/ })).toBeVisible();
  for (const name of ['Share…', 'Rename', 'Edit…', 'Delete…'])
    await expect(bob.getByRole('menuitem', { name })).toHaveCount(0);
  await bob.keyboard.press('Escape');

  // A task opens to read.
  await tasks(bob).filter({ hasText: 'Pack bags' }).click();
  const detail = bob.getByTestId('task-detail');
  await expect(detail).toContainText('Not the big one');
  await expect(detail.getByRole('textbox')).toHaveCount(0);
  await expect(detail.getByRole('checkbox')).toHaveCount(0);

  // Ann lets him change it: he ticks one off, and she sees it.
  await syncNow(bob);
  await ann.keyboard.press('Escape');
  await syncNow(ann);
  await openShare(ann);
  const member = share.getByTestId('member').filter({ hasText: bobName });
  await expect(member.getByTestId('member-role')).toHaveText('Can look', { timeout: 15_000 });
  await member.getByTestId('member-role').click();
  await ann.getByTestId('role-editor').click();
  await expect(member.getByTestId('member-role')).toHaveText('Can change');
  await ann.keyboard.press('Escape');
  await expect(async () => {
    await syncNow(bob);
    await expect(bob.getByTestId('list-look-mark')).toHaveCount(0, { timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  await tasks(bob).filter({ hasText: 'Book the ferry' }).getByRole('checkbox').click();
  await expect(tasks(bob)).toHaveCount(1);
  await saved(bob);
  await syncNow(bob);
  await syncNow(ann);
  await expect(tasks(ann)).toHaveCount(1);
  await ctxA.close();
  await ctxB.close();
});

// @feature:share.look-only @feature:history.drafts
test('made someone who can only look while offline: what they wrote is a draft', async ({
  browser,
}) => {
  test.slow(); // two users
  const stamp = Date.now();
  const [annName, bobName] = [`e2e-look2-ann-${stamp}`, `e2e-look2-bob-${stamp}`];
  // (Service workers blocked: Playwright's offline mode doesn't reach what goes through one.)
  const ctxB = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1280, height: 800 },
  });
  const bob = await ctxB.newPage();
  await setUp(bob, bobName);
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const ann = await ctxA.newPage();
  await setUp(ann, annName, async (s) => {
    const trip = await s.list('Trip', {
      tasks: [
        { title: 'Pack bags', body: 'Socks' },
        { title: 'Rent a car', deletedAt: new Date().toISOString() },
      ],
    });
    await s.share(trip, bob);
    s.open(trip);
  });
  await syncNow(bob);
  await inSidebar(bob, 'Trip').click();
  await expect(tasks(bob)).toHaveCount(1);

  // A comment of his own, while he may change the list.
  await tasks(bob).getByTestId('task-title').click();
  const detail = bob.getByTestId('task-detail');
  const comment = detail.getByLabel('Add a comment');
  await detail.getByTestId('detail-more').click();
  await bob.getByTestId('add-comment').click();
  await comment.fill('Got mine');
  await comment.press('Enter');
  await expect(detail.getByTestId('comment')).toContainText('Got mine');
  await expect(detail.getByRole('button', { name: 'Comment menu' })).toHaveCount(1);
  await bob.keyboard.press('Escape');
  await saved(bob);
  await syncNow(bob);

  // Bob writes in the train, while Ann lets him only look.
  await ctxB.setOffline(true);
  await tasks(bob).getByTestId('task-title').click();
  const description = bob.getByTestId('task-detail').getByLabel('Description');
  await description.fill('Socks\nand the tent');
  await description.blur();
  await bob.keyboard.press('Escape');
  await saved(bob);
  await syncNow(ann);
  await openShare(ann);
  const role = ann.getByTestId('member').filter({ hasText: bobName }).getByTestId('member-role');
  await role.click();
  await ann.getByTestId('role-viewer').click();
  await expect(role).toHaveText('Can look');

  // Online again: told what became of it, and the task reads as Ann has it.
  await ctxB.setOffline(false);
  await syncNow(bob);
  const told = toast(bob, 'You can only look at Trip now');
  await expect(told).toBeVisible({ timeout: 15_000 });
  await expect(told.getByRole('button', { name: 'Show drafts' })).toBeVisible();
  await expect(bob.getByTestId('list-look-mark')).toBeVisible();
  await tasks(bob).click();
  await expect(bob.getByTestId('task-detail')).toContainText('Socks');
  await expect(bob.getByTestId('task-detail')).not.toContainText('tent');
  // His comment is there to read: no menu to change or delete it, and no field for another.
  await expect(detail.getByTestId('comment')).toContainText('Got mine');
  await expect(detail.getByRole('button', { name: 'Comment menu' })).toHaveCount(0);
  await expect(comment).toHaveCount(0);
  await bob.keyboard.press('Escape');

  // His words are in Drafts, over a reload too.
  await told.getByRole('button', { name: 'Show drafts' }).click();
  const draft = bob.getByTestId('draft').filter({ hasText: 'Pack bags' });
  await expect(draft.getByTestId('draft-changes')).toContainText('and the tent');
  await bob.reload();
  await expect(draft.getByTestId('draft-changes')).toContainText('and the tent');
  // What's in the Trash of that list stays as it is.
  await openHistory(bob, 'Trash');
  const trashed = bob.getByTestId('trashed').filter({ hasText: 'Rent a car' });
  await expect(trashed).toHaveCount(1);
  await expect(trashed.getByRole('button')).toHaveCount(0);
  // Ann never got them.
  await syncNow(bob);
  await ann.keyboard.press('Escape');
  await syncNow(ann);
  await tasks(ann).getByTestId('task-title').click();
  await expect(ann.getByTestId('task-detail')).not.toContainText('tent');
  await ctxA.close();
  await ctxB.close();
});

// @feature:share.look-only
test('a list to look at on a phone: + writes into the Inbox, Today leaves its tasks out', async ({
  browser,
}) => {
  test.slow(); // two users
  const stamp = Date.now();
  const [annName, bobName] = [`e2e-look3-ann-${stamp}`, `e2e-look3-bob-${stamp}`];
  const ctxB = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const bob = await ctxB.newPage();
  await setUp(bob, bobName);
  const ann = await (await browser.newContext()).newPage();
  let path = '';
  await setUp(ann, annName, async (s) => {
    const trip = await s.list('Trip', {
      tasks: [{ title: 'Pack bags', start: { date: '2026-01-02', time: null } }],
    });
    await s.share(trip, bob, { role: 'viewer' });
    path = trip.path;
    s.open(trip);
  });
  await syncNow(bob);
  await bob.goto(path);
  await expect(bob.getByTestId('list-look-mark')).toBeVisible();
  await expect(tasks(bob)).toHaveCount(1);
  await expect(bob.getByRole('main').getByRole('checkbox')).toHaveCount(0);

  await bob.getByTestId('fab-add').click();
  const title = bob.getByTestId('new-task-sheet').getByLabel('Title');
  await title.fill('Buy socks');
  await title.press('Enter');
  await saved(bob);
  const bar = bob.getByRole('navigation', { name: 'Main' });
  await bar.getByRole('button', { name: 'Inbox' }).click();
  await expect(tasks(bob)).toHaveText([/Buy socks/]);
  await bar.getByRole('button', { name: 'Today' }).click();
  await expect(bob.getByRole('heading', { level: 1 })).toHaveText('Today');
  await expect(tasks(bob)).toHaveCount(0);
  await ann.context().close();
  await ctxB.close();
});
