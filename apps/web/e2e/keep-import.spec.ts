import { expect } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { account, phoneTool, phoneView, settingsTab, setUp, tasks, test } from './helpers';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
/** Shaped like Takeout's Keep files, made up here: no one's notes. */
const note = (at: number, more: object) =>
  strToU8(
    JSON.stringify({
      color: 'DEFAULT',
      isTrashed: false,
      isPinned: false,
      isArchived: false,
      userEditedTimestampUsec: (1_600_000_000_000 + at) * 1000,
      createdTimestampUsec: (1_600_000_000_000 + at) * 1000,
      ...more,
    }),
  );
const takeout = (more: Record<string, Uint8Array> = {}) => ({
  name: 'takeout.zip',
  mimeType: 'application/zip',
  buffer: Buffer.from(
    zipSync({
      'Takeout/Keep/Trip.json': note(3, {
        title: 'Trip',
        textContent: 'Bring the map',
        labels: [{ name: 'Holiday' }],
        attachments: [{ filePath: '1.png', mimetype: 'image/png' }],
      }),
      'Takeout/Keep/1.png': PNG,
      'Takeout/Keep/Shop.json': note(2, {
        title: 'Shop',
        listContent: [
          { text: 'Milk', isChecked: true },
          { text: 'Tea', isChecked: false },
        ],
      }),
      'Takeout/Keep/Old.json': note(1, { title: 'Old', textContent: 'x', isArchived: true }),
      'Takeout/Keep/Gone.json': note(0, { title: 'Gone', isTrashed: true }),
      ...more,
    }),
  ),
});

// @feature:import.google-keep
test('import from Google Keep: preview, what stays out, notes, pictures, and a second time', async ({
  page,
}) => {
  await setUp(page, `e2e-keep-${Date.now()}`);
  const open = async () => {
    await account(page, 'Settings');
    await settingsTab(page, 'Import');
    await page.getByTestId('import-source-keep').click();
  };
  await open();
  const file = page.getByTestId('import-keep-file');
  await file.setInputFiles({
    name: 'x.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('x'),
  });
  await expect(page.getByRole('alert')).toContainText('x.zip has no notes from Google Keep');

  await file.setInputFiles(takeout());
  const preview = page.getByTestId('import-keep-preview');
  await expect(preview).toContainText('3 notes found');
  await expect(preview.getByRole('listitem')).toHaveText([
    /^\s*Notes\s*2\s*$/,
    /^\s*Checklists\s*1\s*$/,
    /^\s*Archived, into a list of their own\s*1\s*$/,
    /^\s*Labels, kept as tags\s*1\s*$/,
    /^\s*Pictures\s*1\s*$/,
  ]);
  await expect(page.getByTestId('import-keep-left').getByRole('listitem')).toHaveText([
    /In Keep's trash\s*Gone\s*1/,
  ]);
  await preview.getByRole('button', { name: 'Bring them in' }).click();
  const done = page.getByTestId('import-keep-done');
  await expect(done).toHaveText(
    'Brought in: 3 notes. 1 picture or file goes up in the background.',
  );

  // One main button at a time: the next step's.
  const choose = page.getByRole('button', { name: 'Choose Google Takeout…' });
  await expect(choose).toHaveAttribute('data-variant', 'secondary');
  const openIt = page.getByRole('button', { name: 'Open the list' });
  await expect(openIt).toHaveAttribute('data-variant', 'default');

  // The same file with a new note: only that one comes.
  await file.setInputFiles(takeout({ 'Takeout/Keep/New.json': note(9, { title: 'New' }) }));
  await preview.getByRole('button', { name: 'Bring them in' }).click();
  await expect(done).toHaveText(
    /^\s*Brought in: 1 note. 3 were here already, or are in the trash./,
  );
  await openIt.click();
  await expect(tasks(page)).toHaveCount(3);
  await tasks(page).filter({ hasText: 'Trip' }).getByText('Trip', { exact: true }).click();
  const detail = page.getByTestId('task-detail');
  await expect(detail).toContainText('Bring the map');
  await expect(detail).toContainText('Holiday');
  await expect(detail.getByRole('img', { name: '1.png' })).toBeVisible();
});

// @feature:import.google-keep
test('an import from Google Keep that was cut off is said, until the same file brought the rest', async ({
  page,
}) => {
  await setUp(page, `e2e-keep-cut-${Date.now()}`);
  const open = async () => {
    await account(page, 'Settings');
    await settingsTab(page, 'Import');
    await page.getByTestId('import-source-keep').click();
  };
  await open();
  const again = async () => {
    await page.reload();
    // (Settings is open again.)
    await settingsTab(page, 'Import');
    await page.getByTestId('import-source-keep').click();
  };
  const choose = page.getByRole('button', { name: 'Choose Google Takeout…' });
  const cutOff = page.getByText("The last import didn't finish.");
  await expect(choose).toBeVisible();
  await expect(cutOff).toBeHidden();
  const file = page.getByTestId('import-keep-file');
  await file.setInputFiles(takeout());
  const go = page.getByRole('button', { name: 'Bring them in' });
  await expect(go).toBeVisible();
  // The notes come in, but their picture is never read out of the zip: the page is closed on it.
  await page.evaluate(() => {
    const never = () => new Promise<never>(() => {});
    Blob.prototype.arrayBuffer = never;
    Blob.prototype.stream = () => new ReadableStream({ pull: never });
  });
  await go.click();
  await expect(page.getByTestId('import-keep-progress')).toContainText('1');
  await again();
  await expect(cutOff).toBeVisible();

  await file.setInputFiles(takeout());
  await expect(go).toBeVisible();
  await expect(cutOff).toBeHidden();
  await go.click();
  await expect(page.getByTestId('import-keep-done')).toContainText('0 notes. 3 were here already');
  await again();
  await expect(choose).toBeVisible();
  // (The line comes a moment after the button, if it does.)
  await page.waitForTimeout(500);
  await expect(cutOff).toBeHidden();
});

// @feature:import.google-keep
test(
  "phone import: no empty gap between a row's text and the button under it",
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await setUp(page, `e2e-keep-phone-${Date.now()}`);
    await page.setViewportSize({ width: 390, height: 800 });
    await phoneView(page, 'Inbox');
    await phoneTool(page, 'settings');
    const settings = page.getByTestId('settings-sheet');
    await settings.getByRole('tab', { name: 'Import' }).click();
    await settings.getByTestId('import-source-keep').click();
    await page.getByTestId('import-keep-file').setInputFiles(takeout());
    for (const name of ['Choose Google Takeout…', 'Bring them in']) {
      const button = settings.getByRole('button', { name });
      await expect(button).toBeVisible();
      /** The label's height beyond that of what it says */
      const empty = await button.evaluate((b) => {
        const label = b.parentElement!.querySelector('label')!;
        const text = document.createRange();
        text.selectNodeContents(label);
        return label.getBoundingClientRect().height - text.getBoundingClientRect().height;
      });
      expect(empty).toBeLessThan(10);
    }
    await ctx.close();
  },
);
