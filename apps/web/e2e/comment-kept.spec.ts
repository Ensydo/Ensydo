import { expect, type Page } from '@playwright/test';
import { setUp, tasks, test } from './helpers';

const detail = (page: Page) => page.getByTestId('task-detail');
const field = (page: Page) => detail(page).getByRole('textbox', { name: 'Add a comment' });
const sent = (page: Page) => detail(page).getByTestId('comment');

/** The task open, up to the cursor in its comment field */
async function begin(page: Page, name: string, titles = ['Groceries']) {
  await setUp(page, `e2e-${name}-${Date.now()}`, (s) => s.tasks(s.inbox, titles));
  await tasks(page).filter({ hasText: 'Groceries' }).getByTestId('task-title').click();
  await detail(page).getByRole('button', { name: 'More' }).click();
  await page.getByTestId('add-comment').click();
  await expect(field(page)).toBeFocused();
}

// @feature:comments.draft
test('a comment being written keeps its last words over a reload, and not once emptied (wfgdxuBA)', async ({
  page,
}) => {
  await begin(page, 'comment-typed');
  await page.keyboard.type('Half a line');
  await page.reload();
  await expect(field(page)).toHaveText('Half a line');
  await field(page).click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await page.reload();
  await expect(detail(page).getByLabel('Title', { exact: true })).toHaveValue('Groceries');
  await expect(detail(page).getByText('Half a line')).toHaveCount(0);
});

// @feature:comments.draft
test('a comment sent right before a reload is there once, and not in the field again (wfgdxuBA)', async ({
  page,
}) => {
  await begin(page, 'comment-sent');
  await page.keyboard.type('Oat milk');
  await page.keyboard.press('Enter');
  // Again, nothing of it being left for the second start
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await expect(sent(page)).toHaveText([/Oat milk/]);
    await expect(detail(page).getByTestId('comment-open')).toBeVisible();
  }
});

/** Sends `text` with a file; the upload ends once the function it returns is called. */
async function sendHeld(page: Page, text: string) {
  let done = () => {};
  const held = new Promise<void>((resolve) => (done = resolve));
  await page.route('**/api/spaces/*/files/*', async (route) => {
    await held;
    await route.continue();
  });
  await page.getByTestId('comment-attach-input').setInputFiles({
    name: 'list.bin',
    mimeType: 'application/octet-stream',
    buffer: Buffer.alloc(1024, 7),
  });
  await expect(detail(page).getByTestId('comment-file')).toHaveCount(1);
  await field(page).click();
  await page.keyboard.type(text);
  const uploading = page.waitForRequest('**/api/spaces/*/files/*');
  await detail(page).getByRole('button', { name: 'Send comment' }).click();
  await uploading;
  return done;
}

// @feature:comments.draft
test("what's typed on while a comment's files upload stays (wfgdxuBA)", async ({ page }) => {
  await begin(page, 'comment-files');
  const uploaded = await sendHeld(page, 'Oat milk');
  await field(page).click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('And bread');
  uploaded();
  await expect(sent(page)).toHaveText([/Oat milk/]);
  await expect(detail(page).getByTestId('comment-file')).toHaveCount(0);
  await expect(field(page)).toHaveText('And bread');
});

// @feature:comments.draft
test("another task's comment stays when files sent before have uploaded (wfgdxuBA)", async ({
  page,
}) => {
  await begin(page, 'comment-files-two', ['Groceries', 'Garden']);
  const row = (name: string) => tasks(page).filter({ hasText: name });
  const uploaded = await sendHeld(page, 'Oat milk');
  await row('Garden').getByTestId('task-title').click();
  await expect(detail(page).getByLabel('Title', { exact: true })).toHaveValue('Garden');
  await detail(page).getByRole('button', { name: 'More' }).click();
  await page.getByTestId('add-comment').click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('Water the roses');
  uploaded();
  await expect(row('Groceries').getByTestId('comment-count')).toHaveAttribute(
    'aria-label',
    '1 comment',
  );
  await expect(field(page)).toHaveText('Water the roses');
  await page.reload();
  await expect(field(page)).toHaveText('Water the roses');
  // What was sent isn't in its own field again.
  await row('Groceries').getByTestId('task-title').click();
  await expect(sent(page)).toHaveCount(1);
  await expect(detail(page).getByTestId('comment-open')).toBeVisible();
});
