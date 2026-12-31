import { expect, type Page } from '@playwright/test';
import { createArea, setPlacement } from '@ensydo/kernel';
import {
  emailOf,
  afterSetup,
  test,
  account,
  fromMore,
  setUp,
  settingsTab,
  syncNow,
  tasks,
  toast,
  newList,
  addTask,
  openHistory,
  haveAccount,
  syncStatus,
  memberAction,
  ownAddress,
  pulled,
  signUpWithCode,
} from './helpers';

// @feature:share.invite @feature:share.security-code @feature:share.members @feature:share.leave @feature:share.assign @feature:tasks.assign
test('shared lists: invite, security code, accept, edit both ways, remove, hand over, leave', async ({
  browser,
}) => {
  test.slow(); // three users and many syncs
  const stamp = Date.now();
  const [annName, bobName, cyName] = [`e2e-ann-${stamp}`, `e2e-bob-${stamp}`, `e2e-cy-${stamp}`];
  const device = async (name: string) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await setUp(page, name);
    return { ctx, page };
  };
  const { ctx: ctxA, page: ann } = await device(annName);
  const { ctx: ctxB, page: bob } = await device(bobName);
  const { ctx: ctxC, page: cy } = await device(cyName);

  // Ann makes a list with a task and shares it with Bob.
  await newList(ann);
  await ann.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Groceries');
  await ann.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await expect(ann.getByRole('heading', { level: 1 })).toHaveText('Groceries');
  await addTask(ann, 'Milk');
  await syncNow(ann);
  const share = async (page: Page, email: string) => {
    await page.getByRole('main').getByRole('button', { name: 'List menu' }).click();
    await page.getByRole('menuitem', { name: 'Share…' }).click();
    await page.getByLabel('Email of the person to share with').fill(email);
    await page
      .getByTestId('share-dialog')
      .getByRole('button', { name: 'Add', exact: true })
      .click();
  };
  await share(ann, 'nobody@example.test');
  await expect(ann.getByTestId('share-new-person')).toContainText(
    'No one with a confirmed email nobody@example.test',
  );
  await ann.getByLabel('Email of the person to share with').fill(emailOf(bobName));
  await ann.getByTestId('share-dialog').getByRole('button', { name: 'Add', exact: true }).click();
  // Added right away (trust on first use, YodAdst8); his security code is in his details, the
  // same one Bob sees in his Settings.
  await expect(ann.getByTestId('invited')).toContainText(emailOf(bobName));
  await expect(ann.getByTestId('fingerprint')).toHaveCount(0);
  await ann.getByTestId('invited').getByTestId('person').click();
  const shown = (await ann.getByTestId('security-code').getAttribute('aria-label'))!;
  await expect(ann.getByTestId('person-details')).toContainText('Settings › Profile');
  await account(bob, 'Settings');
  await settingsTab(bob, 'Profile');
  await expect(bob.getByTestId('my-fingerprint')).toHaveText(shown);
  await bob.keyboard.press('Escape');
  await ann.getByRole('button', { name: 'Back' }).click();
  await expect(ann.getByTestId('invited')).toBeVisible();
  await ann.keyboard.press('Escape');

  // Bob sees the invitation with the list's name, accepts, and gets the list and its task.
  await syncNow(bob);
  const invitation = bob.getByTestId('invitation');
  await expect(invitation).toContainText(`${emailOf(annName)} shared “Groceries”`);
  await invitation.getByRole('button', { name: 'Accept' }).click();
  await bob.getByTestId('list').filter({ hasText: 'Groceries' }).click();
  await expect(tasks(bob).filter({ hasText: 'Milk' })).toBeVisible();
  // Bob adds a task; Ann sees it.
  await addTask(bob, 'Bread');
  await syncNow(bob);
  await syncNow(ann);
  await expect(tasks(ann).filter({ hasText: 'Bread' })).toBeVisible();
  // Ann owns the list: she's told Bob joined.
  // A card of its own (not the Undo): who did what, then what it's about.
  const annCard = ann.getByTestId('activity-card');
  await expect(annCard.getByTestId('activity-title')).toHaveText(`${bobName} joined`);
  await expect(annCard.getByTestId('activity-body')).toHaveText('“Groceries”');
  await annCard.getByTestId('activity-close').click();
  await expect(annCard).toHaveCount(0);
  // "Assigned to me" is hidden until a task is assigned to you.
  await expect(bob.getByTestId('view').filter({ hasText: 'Assigned to me' })).toHaveCount(0);
  // Ann assigns Milk to Bob: an avatar on the row, and it's in Bob's "Assigned to me".
  await tasks(ann).filter({ hasText: 'Milk' }).getByTestId('task-title').click();
  await fromMore(ann, 'more-assign');
  await expect(ann.getByRole('menuitem', { name: `${annName} (you)` })).toBeVisible();
  await ann.getByRole('menuitem', { name: bobName }).click();
  await expect(tasks(ann).filter({ hasText: 'Milk' }).getByTestId('task-assignee')).toHaveAttribute(
    'aria-label',
    `Assigned to ${bobName}`,
  );
  // A task is assigned: the filter bar offers "Assigned to"; choosing Bob leaves his tasks.
  await ann.keyboard.press('Escape');
  const assigned = ann.getByTestId('assignee-filter');
  await expect(assigned).toHaveText('Assigned to');
  await assigned.click();
  await ann.getByRole('menuitemcheckbox', { name: bobName }).click();
  await ann.keyboard.press('Escape');
  await expect(assigned).toContainText(bobName);
  await expect(tasks(ann).filter({ hasText: 'Bread' })).toBeHidden();
  await expect(tasks(ann).filter({ hasText: 'Milk' })).toBeVisible();
  // Chosen again, Bob is left out ("Not Bob"); Unassigned takes the tasks nobody has, and left out
  // in turn, those somebody has (32dNbc5z). The menu stays open between the choices.
  const option = (name: string) => ann.getByRole('menuitemcheckbox', { name });
  await assigned.click();
  await expect(ann.getByTestId('assignee-filter-hint')).toBeVisible();
  await option(bobName).click();
  await expect(option(bobName)).toHaveAttribute('aria-checked', 'mixed');
  await expect(assigned).toContainText(`Not ${bobName}`);
  await expect(tasks(ann).filter({ hasText: 'Milk' })).toBeHidden();
  await expect(tasks(ann).filter({ hasText: 'Bread' })).toBeVisible();
  await option(bobName).click();
  await expect(option(bobName)).toHaveAttribute('aria-checked', 'false');
  await option('Unassigned').click();
  await expect(assigned).toHaveText('Unassigned');
  await expect(tasks(ann).filter({ hasText: 'Milk' })).toBeHidden();
  await expect(tasks(ann).filter({ hasText: 'Bread' })).toBeVisible();
  await option('Unassigned').click();
  await expect(assigned).toHaveText('Assigned');
  await expect(tasks(ann).filter({ hasText: 'Bread' })).toBeHidden();
  await expect(tasks(ann).filter({ hasText: 'Milk' })).toBeVisible();
  await ann.keyboard.press('Escape');
  await ann.getByTestId('filter-reset').click();
  await expect(assigned).toHaveText('Assigned to');
  await expect(tasks(ann).filter({ hasText: 'Bread' })).toBeVisible();
  // Moved into Ann's Inbox (not shared), Milk isn't Bob's any more: no avatar, no "Assigned to"
  // (tgNZbCa8). Undo brings it back assigned to him.
  await tasks(ann).filter({ hasText: 'Milk' }).getByTestId('task-title').click();
  await fromMore(ann, 'more-move');
  await ann.getByRole('menuitem', { name: 'Inbox' }).click();
  await ann.getByTestId('list').filter({ hasText: 'Inbox' }).click();
  await expect(tasks(ann).filter({ hasText: 'Milk' })).toBeVisible();
  await expect(tasks(ann).filter({ hasText: 'Milk' }).getByTestId('task-assignee')).toHaveCount(0);
  await expect(ann.getByTestId('assignee-filter')).toHaveCount(0);
  await toast(ann, 'Moved to Inbox').getByRole('button', { name: 'Undo' }).click();
  await ann.getByTestId('list').filter({ hasText: 'Groceries' }).click();
  await expect(tasks(ann).filter({ hasText: 'Milk' }).getByTestId('task-assignee')).toHaveAttribute(
    'aria-label',
    `Assigned to ${bobName}`,
  );
  await tasks(ann).filter({ hasText: 'Milk' }).getByTestId('task-title').click();
  await syncNow(ann);
  await syncNow(bob);
  // Bob's device works out that this concerns him, and says so (lib/activity.ts).
  const bobCard = bob.getByTestId('activity-card');
  await expect(bobCard.getByTestId('activity-title')).toHaveText(`${annName} assigned you a task`);
  await expect(bobCard.getByTestId('activity-body')).toHaveText('“Milk”');
  await expect(bobCard).toContainText('Groceries');
  // Swiped away (here with the mouse): it's gone, and the swipe's click didn't open the task.
  const card = (await bobCard.boundingBox())!;
  const url = bob.url();
  await bob.mouse.move(card.x + card.width / 2, card.y + card.height / 2);
  await bob.mouse.down();
  await bob.mouse.move(card.x + card.width / 2 + 220, card.y + card.height / 2, { steps: 8 });
  await bob.mouse.up();
  await expect(bobCard).toHaveCount(0);
  expect(bob.url()).toBe(url);
  await bob.getByTestId('view').filter({ hasText: 'Assigned to me' }).click();
  await expect(tasks(bob).getByTestId('task-title')).toHaveText(['Milk']);
  await bob.getByTestId('list').filter({ hasText: 'Groceries' }).click();

  // Comments: Ann comments on Milk; Bob sees it as new until he opens the task, then replies,
  // edits and deletes his reply (Undo brings it back).
  // The field is behind ⋯ → Add a comment, shared or not.
  await fromMore(ann, 'add-comment');
  const annComments = ann.getByTestId('task-detail').getByTestId('comments');
  await ann
    .getByTestId('task-detail')
    .getByTestId('comment-bar')
    .getByLabel('Add a comment')
    .fill('Oat milk, please');
  // Writing, the send button shows beside the paperclip; still one line.
  const box = ann.getByTestId('task-detail').getByTestId('comment-bar').getByTestId('comment-box');
  await expect(box.getByRole('button', { name: 'Send comment' })).toBeEnabled();
  await expect(box.getByRole('button', { name: 'Attach a file' })).toBeVisible();
  // (One line: its text shorter than two of its lines.)
  const text = box.locator('.tiptap');
  const lines = await text.evaluate(
    (el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
  );
  expect(lines).toBeLessThan(2);
  await ann
    .getByTestId('task-detail')
    .getByTestId('comment-bar')
    .getByLabel('Add a comment')
    .press('Enter');
  await expect(annComments.getByTestId('comment-body')).toHaveText(['Oat milk, please']);
  await expect(annComments.getByTestId('comment-author')).toHaveText(['You']);
  // The field ends above the bottom row, not over it (close, though: qBxNA89g took the empty
  // room between them away).
  const field = (await box.boundingBox())!;
  const more = (await ann.getByTestId('task-detail').getByTestId('detail-more').boundingBox())!;
  expect(field.y + field.height).toBeLessThanOrEqual(more.y);
  await syncNow(ann);
  await syncNow(bob);
  // Assigned to Bob, so he follows it: Ann's comment is told.
  await expect(bobCard.getByTestId('activity-title')).toHaveText(`${annName} commented`);
  await expect(bobCard.getByTestId('activity-body')).toHaveText('“Milk”: Oat milk, please');
  const milk = tasks(bob).filter({ hasText: 'Milk' });
  await expect(milk.getByTestId('comment-count')).toHaveAttribute('data-unread', '1');
  // A click on the card opens the task it's about.
  await bobCard.getByTestId('activity-open').click();
  await expect(bobCard).toHaveCount(0);
  await expect(bob.getByTestId('task-detail').getByLabel('Title')).toHaveValue('Milk');
  const bobComments = bob.getByTestId('task-detail').getByTestId('comments');
  await expect(bobComments.getByTestId('comment-author')).toHaveText([annName]);
  await expect(bobComments.getByLabel('New')).toHaveCount(1);
  // There are comments: the reply is there already, a tap on "Add a comment" away (fIfRS3I6).
  await bob.getByTestId('task-detail').getByTestId('comment-open').click();
  await bob
    .getByTestId('task-detail')
    .getByTestId('comment-bar')
    .getByLabel('Add a comment')
    .fill('On it');
  await bob
    .getByTestId('task-detail')
    .getByTestId('comment-bar')
    .getByRole('button', { name: 'Send comment' })
    .click();
  await expect(bobComments.getByTestId('comment-body')).toHaveText(['Oat milk, please', 'On it']);
  await bobComments.getByTestId('comment').nth(1).hover();
  await bobComments.getByRole('button', { name: 'Comment menu' }).click();
  await bob.getByRole('menuitem', { name: 'Edit comment' }).click();
  // The same editor as the description: Markdown turns into formatting as it's typed;
  // Shift+Enter starts a paragraph, Enter goes on in a list, Ctrl+Enter saves from there.
  await expect(bobComments.getByLabel('Edit comment')).toBeFocused();
  await bob.keyboard.press('ControlOrMeta+a');
  await bob.keyboard.type('On it, **today**');
  await bob.keyboard.press('Shift+Enter');
  await bob.keyboard.type('- oat');
  await bob.keyboard.press('Enter');
  await bob.keyboard.type('soy');
  await bob.keyboard.press('ControlOrMeta+Enter');
  await expect(bobComments.getByTestId('comment').nth(1).locator('strong')).toHaveText('today');
  // Ending in a list, no empty line below it.
  await expect(
    bobComments.getByTestId('comment').nth(1).locator('.tiptap > :last-child'),
  ).toHaveJSProperty('tagName', 'UL');
  await expect(bobComments.getByTestId('comment').nth(1)).toContainText('edited');
  // Only the author can change a comment.
  await expect(bobComments.getByRole('button', { name: 'Comment menu' })).toHaveCount(1);
  await bobComments.getByRole('button', { name: 'Comment menu' }).click();
  await bob.getByRole('menuitem', { name: 'Delete comment' }).click();
  await expect(bobComments.getByTestId('comment')).toHaveCount(1);
  await toast(bob, 'Comment deleted').getByRole('button', { name: 'Undo' }).click();
  await expect(bobComments.getByTestId('comment')).toHaveCount(2);
  await syncNow(bob);
  await syncNow(ann);
  await expect(annComments.getByTestId('comment-body')).toHaveText([
    'Oat milk, please',
    'On it, todayoatsoy',
  ]);
  // Ann has the task open: Bob's reply counts as read for her.
  await expect(
    tasks(ann).filter({ hasText: 'Milk' }).getByTestId('comment-count'),
  ).not.toHaveAttribute('data-unread');
  await bob.keyboard.press('Escape');
  await expect(milk.getByTestId('comment-count')).toHaveAccessibleName(/2/);
  await expect(milk.getByTestId('comment-count')).not.toHaveAttribute('data-unread');

  // Profiles: the name setUp gave her; Ann changes it and adds a picture, and Bob sees both
  // (encrypted in her profile space, which is shared with the people in her lists).
  await account(ann, 'Settings');
  const profileName = ann.locator('#profile-name');
  await expect(profileName).toHaveValue(annName);
  await profileName.fill('Ann Example');
  await profileName.press('Enter');
  // Picture and letters take turns: the letters' options leave when Picture is chosen.
  await expect(ann.locator('#profile-letters')).toBeVisible();
  await ann.getByRole('radio', { name: 'Picture' }).click();
  await expect(ann.locator('#profile-letters')).toHaveCount(0);
  await ann.getByTestId('avatar-file').setInputFiles({
    name: 'ann.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  });
  await expect(ann.getByRole('button', { name: 'Change picture' })).toBeVisible();
  await ann.keyboard.press('Escape');
  await milk.getByTestId('task-title').click();
  // Name and picture together: the name went out on Enter and can reach Bob a sync before the
  // picture, and then nothing synced while waiting for the picture (Cxov5pnJ).
  await expect
    .poll(
      async () => {
        await syncNow(ann);
        await syncNow(bob);
        const first = bobComments.getByTestId('comment').first();
        const img = first.locator('img');
        return [
          await first.getByTestId('comment-author').textContent(),
          (await img.count()) > 0 && /^data:image\//.test((await img.getAttribute('src')) ?? ''),
        ];
      },
      { timeout: 30_000 },
    )
    .toEqual(['Ann Example', true]);
  // Letters takes the picture away from Bob; Picture brings back the one Ann uploaded.
  const bobSeesPicture = async () => {
    await syncNow(ann);
    await syncNow(bob);
    return bobComments.getByTestId('comment').first().locator('img').count();
  };
  await account(ann, 'Settings');
  await ann.getByRole('radio', { name: 'Letters' }).click();
  await expect(ann.locator('#profile-letters')).toBeVisible();
  await ann.keyboard.press('Escape');
  await expect.poll(bobSeesPicture, { timeout: 30_000 }).toBe(0);
  await account(ann, 'Settings');
  await ann.getByRole('radio', { name: 'Picture' }).click();
  await expect(ann.getByRole('button', { name: 'Change picture' })).toBeVisible();
  await ann.keyboard.press('Escape');
  await expect.poll(bobSeesPicture, { timeout: 30_000 }).toBe(1);
  await bob.keyboard.press('Escape');

  // Bob can't delete Ann's list, only leave it.
  await bob.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await expect(bob.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0);
  await bob.keyboard.press('Escape');

  // When Ann trashes it, Bob's trash offers to leave it, not to delete it for good (the server
  // refuses that from members, and the list came back after the next sync).
  await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await ann.getByRole('menuitem', { name: 'Delete' }).click();
  await syncNow(ann);
  await syncNow(bob);
  await openHistory(bob, 'Trash');
  await expect(bob.getByTestId('trashed')).toHaveText([/Groceries/]);
  await expect(bob.getByRole('button', { name: 'Leave list' })).toBeVisible();
  await expect(bob.getByRole('button', { name: 'Delete list for good' })).toHaveCount(0);
  await expect(bob.getByRole('button', { name: 'Empty trash' })).toHaveCount(0);
  await openHistory(ann, 'Trash');
  await expect(ann.getByRole('button', { name: 'Delete list for good' })).toBeVisible();
  await ann.getByRole('button', { name: 'Restore list' }).click();
  await ann.getByTestId('tool-tasks').click();
  await ann.getByTestId('list').filter({ hasText: 'Groceries' }).click();
  await syncNow(ann);
  await syncNow(bob);
  await expect(bob.getByTestId('trashed')).toHaveCount(0);
  await bob.getByTestId('tool-tasks').click();
  await bob.getByTestId('list').filter({ hasText: 'Groceries' }).click();
  await expect(tasks(bob)).toHaveCount(2);

  // Ann also invites Cy, then removes Bob: the key rotates and Cy still syncs, Bob loses it.
  await share(ann, emailOf(cyName));
  await expect(ann.getByTestId('invited')).toHaveCount(1);
  await ann.keyboard.press('Escape');
  await syncNow(cy);
  await cy.getByTestId('invitation').getByRole('button', { name: 'Accept' }).click();
  await cy.getByTestId('list').filter({ hasText: 'Groceries' }).click();
  await expect(tasks(cy)).toHaveCount(2);

  await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await ann.getByRole('menuitem', { name: 'Share…' }).click();
  // Removing asks first (eCzIJd9X): Cancel keeps Bob, Remove takes him out.
  await memberAction(ann, bobName, `Remove ${emailOf(bobName)}`);
  const removing = ann.getByTestId('remove-member-dialog');
  await expect(removing).toContainText(`Remove ${emailOf(bobName)} from “Groceries”?`);
  await expect(removing).toContainText('They lose its tasks. You can invite them again.');
  await removing.getByRole('button', { name: 'Cancel' }).click();
  await expect(removing).toHaveCount(0);
  await expect(ann.getByTestId('member')).toHaveCount(3);
  await memberAction(ann, bobName, `Remove ${emailOf(bobName)}`);
  await ann.getByTestId('remove-member-confirm').click();
  await expect(ann.getByTestId('member')).toHaveCount(2);
  await ann.keyboard.press('Escape');
  await addTask(ann, 'Eggs');
  await syncNow(ann);
  await syncNow(bob);
  await expect(bob.getByTestId('list').filter({ hasText: 'Groceries' })).toHaveCount(0);
  await syncNow(cy); // receives the new key
  await syncNow(cy);
  await expect(tasks(cy).filter({ hasText: 'Eggs' })).toBeVisible();
  // Cy says he holds it, so Ann's app puts what was written before under it too (YVQr8X52):
  // before, Milk and Bread stayed readable with the key Bob keeps.
  const versions = async () => {
    const got = await pulled(ann);
    const list = got.spaces.find((sp) => sp.kind === 'list' && sp.members > 1)!.id;
    return [...new Set(got.records.filter((r) => r.space_id === list).map((r) => r.key_id))].map(
      (k) => k.split(':')[1],
    );
  };
  await expect
    .poll(
      async () => {
        await syncNow(ann);
        return versions();
      },
      { timeout: 30_000 },
    )
    .toEqual(['2']);
  await syncNow(cy);
  for (const title of ['Milk', 'Bread', 'Eggs'])
    await expect(tasks(cy).filter({ hasText: title })).toBeVisible();

  // Ann invites Bob again: the key changed since he left, and he reads what was written before it
  // too, and adds a task (A57iWmtk: an invitation carried only the newest key).
  await share(ann, emailOf(bobName));
  await expect(ann.getByTestId('invited')).toHaveCount(1);
  await ann.keyboard.press('Escape');
  await syncNow(bob);
  await bob.getByTestId('invitation').getByRole('button', { name: 'Accept' }).click();
  await bob.getByTestId('list').filter({ hasText: 'Groceries' }).click();
  for (const title of ['Milk', 'Bread', 'Eggs'])
    await expect(tasks(bob).filter({ hasText: title })).toBeVisible();
  await addTask(bob, 'Butter');
  await syncNow(bob);
  await syncNow(ann);
  await expect(tasks(ann).filter({ hasText: 'Butter' })).toBeVisible();

  // Ann hands the list to Cy, after a confirm: Cy is told, and Ann, an editor now, can leave.
  await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await ann.getByRole('menuitem', { name: 'Share…' }).click();
  await memberAction(ann, cyName, 'Make owner');
  await expect(ann.getByRole('alertdialog')).toContainText('Groceries');
  // While Cy's account has no room for it, the sheet says so and Ann keeps it (fimxAitW).
  const asked = '**/api/spaces/*/owner?*';
  await ann.route(asked, (route) => route.fulfill({ status: 413, json: { error: 'no_room' } }));
  await ann.getByTestId('make-owner-confirm').click();
  await expect(ann.getByRole('alert')).toContainText('enough room');
  await expect(ann.getByTestId('member').filter({ hasText: cyName })).not.toContainText('Owner');
  await ann.unroute(asked);
  await memberAction(ann, cyName, 'Make owner');
  await ann.getByTestId('make-owner-confirm').click();
  await expect(ann.getByTestId('member').filter({ hasText: cyName })).toContainText('Owner');
  await expect(ann.getByTestId('member-role')).toHaveCount(0);
  await syncNow(cy);
  const cyCard = cy.getByTestId('activity-card');
  await expect(cyCard.getByTestId('activity-title')).toHaveText('You own this list now');
  await expect(cyCard.getByTestId('activity-body')).toHaveText('“Groceries”');
  // Cy removes Bob: Ann's device takes Cy's new key, as Ann handed the list to Cy (A57iWmtk: only
  // the owner's new keys are taken).
  await ann.keyboard.press('Escape');
  await cy.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await cy.getByRole('menuitem', { name: 'Share…' }).click();
  await memberAction(cy, bobName, `Remove ${emailOf(bobName)}`);
  await cy.getByTestId('remove-member-confirm').click();
  await expect(cy.getByTestId('member')).toHaveCount(2);
  await cy.keyboard.press('Escape');
  await addTask(cy, 'Jam');
  await syncNow(cy);
  await syncNow(ann); // receives the new key
  await syncNow(ann);
  await expect(tasks(ann).filter({ hasText: 'Jam' })).toBeVisible();
  await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await ann.getByRole('menuitem', { name: 'Share…' }).click();
  // Ann, an editor now, leaves (after a confirm: the test below has the details).
  await ann.getByTestId('share-leave').click();
  await ann.getByTestId('leave-list-confirm').click();
  await expect(ann.getByTestId('list').filter({ hasText: 'Groceries' })).toHaveCount(0);
  await syncNow(cy);
  await expect(tasks(cy).filter({ hasText: 'Eggs' })).toBeVisible();

  for (const ctx of [ctxA, ctxB, ctxC]) await ctx.close();
});

// @feature:share.area @feature:share.members
test('sharing an area shares its lists; a member removed from it loses them', async ({
  browser,
}) => {
  const stamp = Date.now();
  const [annName, bobName] = [`e2e-ann2-${stamp}`, `e2e-bob2-${stamp}`];
  const device = async (name: string, seed?: Parameters<typeof setUp>[2]) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    await setUp(page, name, seed);
    return { ctx, page };
  };
  const { ctx: ctxB, page: bob } = await device(bobName);
  // Ann's areas Family (with Garden) and Home.
  const { ctx: ctxA, page: ann } = await device(annName, async (s) => {
    const family = await createArea(s.engine, { name: 'Family', order: 'a0' });
    await createArea(s.engine, { name: 'Home', order: 'b0' });
    const garden = await s.list('Garden', { tasks: ['Mow'] });
    await setPlacement(s.engine, garden.id, family);
  });
  const sidebar = ann.locator('[data-sidebar=sidebar]');
  const openShare = async () => {
    await sidebar.getByTestId('area-name').filter({ hasText: 'Family' }).click();
    await expect(ann.getByRole('heading', { level: 1 })).toHaveText('Family');
    await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
    await ann.getByRole('menuitem', { name: 'Share…' }).click();
  };

  // The dialog says what sharing an area does; Bob joins it and gets Garden with it.
  await openShare();
  const dialog = ann.getByTestId('share-dialog');
  await expect(dialog).toContainText(
    'You choose for each person: change its lists and tasks, or only look at them.',
  );
  await ann.getByLabel('Email of the person to share with').fill(emailOf(bobName));
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(ann.getByTestId('invited')).toHaveCount(1);
  await ann.keyboard.press('Escape');
  await syncNow(bob);
  await bob.getByTestId('invitation').getByRole('button', { name: 'Accept' }).click();
  const garden = bob.getByTestId('list').filter({ hasText: 'Garden' });
  await expect(async () => {
    await syncNow(bob);
    await expect(garden).toBeVisible({ timeout: 1000 });
  }).toPass();
  await garden.click();
  await expect(tasks(bob).filter({ hasText: 'Mow' })).toBeVisible();

  // Removing Bob asks first and says he loses the area's lists (eCzIJd9X).
  await openShare();
  await memberAction(ann, bobName, `Remove ${emailOf(bobName)}`);
  await expect(ann.getByTestId('remove-member-dialog')).toContainText(
    'They lose its lists and their tasks. You can invite them again.',
  );
  await ann.getByTestId('remove-member-confirm').click();
  await expect(ann.getByTestId('member')).toHaveCount(1);
  await ann.keyboard.press('Escape');
  await expect(async () => {
    await syncNow(bob);
    await expect(garden).toHaveCount(0, { timeout: 1000 });
  }).toPass();

  for (const ctx of [ctxA, ctxB]) await ctx.close();
});

test('logging in again: no news of an old join, no "not shared" for the list it was on', async ({
  browser,
}) => {
  // The app didn't reload between a logout and the next login (it does now): what it knew
  // of the last session made old joins news, and the list's link "not shared" (teHU5pGk).
  test.slow();
  const stamp = Date.now();
  const email = `e2e-relog-ann-${stamp}@example.test`;
  const bobName = `e2e-relog-bob-${stamp}`;
  const ctxA = await browser.newContext(ownAddress());
  const ann = await ctxA.newPage();
  await ann.goto('/');
  await haveAccount(ann);
  await ann.getByTestId('tab-signup').click();
  await signUpWithCode(ann, email, 'ann-password');
  const key = (await ann.getByTestId('recovery-key').textContent())!.trim();
  await ann.getByTestId('rk-next').click();
  await ann.getByLabel('Recovery key', { exact: true }).fill(key);
  await ann.getByRole('button', { name: 'Finish setup' }).click();
  await afterSetup(ann);
  // Only a confirmed email invites (BePAS4kb): the sign-up's code confirmed it.
  const ctxB = await browser.newContext();
  const bob = await ctxB.newPage();
  await setUp(bob, bobName);

  // Ann shares a list with Bob, he joins, she's told once.
  await newList(ann);
  await ann.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Garden');
  await ann.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await expect(ann.getByRole('heading', { level: 1 })).toHaveText('Garden');
  await addTask(ann, 'Rake');
  await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await ann.getByRole('menuitem', { name: 'Share…' }).click();
  await ann.getByLabel('Email of the person to share with').fill(emailOf(bobName));
  await ann.getByTestId('share-dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(ann.getByTestId('invited')).toContainText(emailOf(bobName));
  await ann.keyboard.press('Escape');
  await syncNow(bob);
  await bob.getByTestId('invitation').getByRole('button', { name: 'Accept' }).click();
  await expect(bob.getByTestId('list').filter({ hasText: 'Garden' })).toBeVisible();
  await syncNow(ann);
  const card = ann.getByTestId('activity-card');
  await expect(card.getByTestId('activity-title')).toHaveText(`${bobName} joined`);
  await card.getByTestId('activity-close').click();
  const at = ann.url();
  expect(at).not.toMatch(/\/$/);

  // Out and in again, in the same tab, on the list's link.
  await account(ann, 'Log out');
  await expect(ann.getByTestId('logged-out')).toBeVisible();
  // A later day: the join isn't remembered as told today (it's told once a day).
  await ann.evaluate(() => {
    for (const k of Object.keys(localStorage))
      if (k.startsWith('ensydo:activity-seen:')) localStorage.removeItem(k);
  });
  await ann.getByLabel('Email').fill(email);
  await ann.getByLabel('Password', { exact: true }).fill('ann-password');
  await ann.getByRole('button', { name: 'Log in', exact: true }).click();
  // A logout forgets where the account was (its views can name tags): the next login
  // starts at the Inbox, and the list's link is opened again.
  await expect(ann.getByRole('heading', { level: 1 })).toHaveText('Inbox');
  await ann.goto(at);
  await expect(tasks(ann).filter({ hasText: 'Rake' })).toBeVisible();
  await expect(syncStatus(ann)).toHaveAttribute('data-state', 'synced');
  await syncNow(ann);
  await ann.waitForTimeout(1500);
  await expect(card).toHaveCount(0);
  await expect(toast(ann, "isn't shared with you")).toHaveCount(0);
  await expect(ann.getByRole('heading', { level: 1 })).toHaveText('Garden');

  for (const ctx of [ctxA, ctxB]) await ctx.close();
});

// @feature:share.leave
test('leaving a shared list: asks first, lands calmly, lets go of its tasks, the others are told', async ({
  browser,
}) => {
  // GDzc6Y7D, wL6ZJwTv: one tap left, and landed under a red "isn't shared" error.
  test.slow(); // three users
  const stamp = Date.now();
  const [annName, bobName, cyName] = [`e2e-la-${stamp}`, `e2e-lb-${stamp}`, `e2e-lc-${stamp}`];
  const device = async (name: string) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await setUp(page, name);
    return { ctx, page };
  };
  const { ctx: ctxA, page: ann } = await device(annName);
  const { ctx: ctxB, page: bob } = await device(bobName);
  const { ctx: ctxC, page: cy } = await device(cyName);

  // Ann shares Weekend trip with Bob and Cy; both join.
  await newList(ann);
  await ann.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Weekend trip');
  await ann.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  // The list first: added before it showed, the task went into her Inbox (xDQ8s4qZ).
  await expect(ann.getByRole('heading', { level: 1 })).toHaveText('Weekend trip');
  await addTask(ann, 'Book the hut');
  await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await ann.getByRole('menuitem', { name: 'Share…' }).click();
  for (const name of [bobName, cyName]) {
    await ann.getByLabel('Email of the person to share with').fill(emailOf(name));
    await ann.getByTestId('share-dialog').getByRole('button', { name: 'Add', exact: true }).click();
    await expect(ann.getByTestId('invited').filter({ hasText: name })).toBeVisible();
  }
  await ann.keyboard.press('Escape');
  for (const page of [bob, cy]) {
    await syncNow(page);
    await page.getByTestId('invitation').getByRole('button', { name: 'Accept' }).click();
    await page.getByTestId('list').filter({ hasText: 'Weekend trip' }).click();
    await expect(tasks(page).filter({ hasText: 'Book the hut' })).toBeVisible();
  }
  await syncNow(ann);
  await syncNow(cy);

  // Bob takes the task on.
  await tasks(bob).filter({ hasText: 'Book the hut' }).getByTestId('task-title').click();
  await fromMore(bob, 'more-assign');
  await bob.getByRole('menuitem', { name: `${bobName} (you)` }).click();
  await bob.keyboard.press('Escape');
  await syncNow(bob);

  // The share sheet's footer asks first; Cancel keeps him in.
  await bob.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await bob.getByRole('menuitem', { name: 'Share…' }).click();
  await bob.getByTestId('share-leave').click();
  const confirm = bob.getByTestId('leave-list-dialog');
  await expect(confirm).toContainText('Leave “Weekend trip”?');
  await expect(confirm).toContainText(`${annName} can invite you again`);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(bob.getByTestId('list').filter({ hasText: 'Weekend trip' })).toHaveCount(1);

  // The list menu has it where an owner has Delete; he leaves: the Inbox, a calm note.
  await bob.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await expect(bob.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0);
  await bob.getByRole('menuitem', { name: 'Leave list…' }).click();
  await confirm.getByRole('button', { name: 'Leave list' }).click();
  await expect(bob.getByRole('heading', { level: 1 })).toHaveText('Inbox');
  await expect(toast(bob, 'You left Weekend trip')).toBeVisible();
  await expect(bob.getByTestId('list').filter({ hasText: 'Weekend trip' })).toHaveCount(0);
  await syncNow(bob);
  await expect(bob.getByText("That list or task isn't shared with you")).toHaveCount(0);

  // Ann, the owner, and Cy, a member, are told; the task is nobody's now.
  for (const page of [ann, cy]) {
    await syncNow(page);
    const card = page.getByTestId('activity-card');
    await expect(card.getByTestId('activity-title')).toHaveText(`${bobName} left`);
    await expect(card.getByTestId('activity-body')).toHaveText('“Weekend trip”');
  }
  await expect(
    tasks(ann).filter({ hasText: 'Book the hut' }).getByTestId('task-assignee'),
  ).toHaveCount(0);

  for (const ctx of [ctxA, ctxB, ctxC]) await ctx.close();
});
