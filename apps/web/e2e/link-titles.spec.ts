import { expect } from '@playwright/test';
import { test, account, addTask, setUp, settingsTab, tasks } from './helpers';

// A link typed into a new task or a description gets its page's title (u16iJLeB). On the web only
// the server can read the page, so it's asked only once it's switched on (Settings ›
// Privacy, off by default); the server's side is in apps/server/test/link-title.test.ts, here
// it's stood in for, as the e2e server can't reach the internet.
// @feature:tasks.link-titles
test('links typed into a new task and a description get their page’s title, on the web only when switched on', async ({
  page,
}) => {
  const asked: string[] = [];
  await page.route('**/api/link-title', async (route) => {
    const { url } = route.request().postDataJSON() as { url: string };
    asked.push(url);
    await route.fulfill({
      json: { title: url.includes('untitled') ? null : `Page ${new URL(url).pathname.slice(1)}` },
    });
  });
  await setUp(page, `e2e-link-titles-${Date.now()}`);

  // Off by default: the link stays its address, and the server isn't asked.
  await addTask(page, 'Read https://example.com/off');
  const off = tasks(page).filter({ hasText: 'Read' });
  await expect(off.getByTestId('title-link')).toHaveText('https://example.com/off');

  // On in Settings › Privacy, under the calendars' warning.
  await account(page, 'Settings');
  await settingsTab(page, 'Privacy');
  // Said of this switch alone not of the app.
  await expect(page.getByTestId('link-titles-note')).toContainText(
    'This setting does not use end-to-end encryption.',
  );
  const toggle = page.getByRole('switch', { name: 'Titles for links' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(toggle).toHaveCount(0);
  expect(asked).toEqual([]);

  // A new task: links with a title become Markdown links, the others and those written as
  // Markdown already stay.
  await addTask(
    page,
    'Look at https://example.com/on, https://example.com/untitled and [mine](https://example.com/mine)',
  );
  const on = tasks(page).filter({ hasText: 'Look at' });
  await expect(on.getByTestId('title-link')).toHaveText([
    'Page on',
    'https://example.com/untitled',
    'mine',
  ]);
  await expect(on.getByTestId('title-link').first()).toHaveAttribute(
    'href',
    'https://example.com/on',
  );
  expect(asked.sort()).toEqual(['https://example.com/on', 'https://example.com/untitled']);

  // The description: typed (linked at the space after it) and pasted.
  await off.getByTestId('task-title').click();
  const desc = page.getByTestId('task-detail').getByRole('textbox', { name: 'Description' });
  await desc.click();
  await page.keyboard.type('See https://example.com/typed and ');
  await expect(desc.getByRole('link')).toHaveText('Page typed');
  await desc.evaluate((el) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'https://example.com/pasted');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
  });
  await expect(desc.getByRole('link')).toHaveText(['Page typed', 'Page pasted']);
  await expect(desc.getByRole('link').nth(1)).toHaveAttribute('href', 'https://example.com/pasted');
  // The title isn't touched: it isn't new.
  await expect(page.getByTestId('task-detail').getByTestId('title-link')).toHaveText(
    'https://example.com/off',
  );
  await page.keyboard.press('Escape');

  // Saved as Markdown: open again, the titles are there (and nothing is asked again).
  const count = asked.length;
  await off.getByTestId('task-title').click();
  await expect(desc.getByRole('link')).toHaveText(['Page typed', 'Page pasted']);
  expect(asked.length).toBe(count);
});
