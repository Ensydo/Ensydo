import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { emailOf, afterSetup, login, test } from './helpers';

/**
 * "Save as PDF" on the recovery key (cUJpCkXq): the file is made in the browser, so it's a real
 * PDF with the key in it, and nothing the page sends while making it carries the key.
 */

// @feature:backup.recovery-key
test('the recovery key saves as a PDF made on the device', async ({ browser }) => {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const page = await ctx.newPage();
  const user = `e2e-rk-pdf-${Date.now()}`;
  // A new account: its password unlocks, so straight to the recovery key.
  await login(page, user);
  const key = (await page.getByTestId('recovery-key').textContent())!.trim();
  const plain = key.replace(/-/g, '');
  expect(plain).toHaveLength(32);

  // Everything the page asks for from here on: URL, headers and body, with or without dashes.
  const sent: string[] = [];
  ctx.on('request', (r) => {
    sent.push([r.url(), JSON.stringify(r.headers()), r.postData() ?? ''].join('\n'));
  });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('rk-pdf').click(),
  ]);
  expect(download.suggestedFilename()).toBe('ensydo-recovery-key.pdf');
  const data = new Uint8Array(await readFile((await download.path())!));
  expect(new TextDecoder().decode(data.slice(0, 5))).toBe('%PDF-');

  // A reader finds the key (four groups to a row, as on screen), the account and the date.
  const pdf = await getDocument({ data, verbosity: 0 }).promise;
  const { items } = await (await pdf.getPage(1)).getTextContent();
  const text = items.map((i) => ('str' in i ? i.str : '')).join('\n');
  const groups = key.split('-');
  expect(text).toContain(groups.slice(0, 4).join('-'));
  expect(text).toContain(groups.slice(4).join('-'));
  expect(text).toContain('Ensydo recovery key');
  expect(text).toContain(`Account: ${emailOf(user)}`);
  expect(text).toMatch(/Created: \d{4}-\d{2}-\d{2}/);
  expect(text).toContain('Keep it somewhere safe');

  // Setup goes on as before, and no request before or after carried the key.
  await page.getByTestId('rk-next').click();
  await page.getByLabel('Recovery key', { exact: true }).fill(key);
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await afterSetup(page);
  await expect(page.getByTestId('list')).toHaveText([/Inbox/]);
  expect(sent.length).toBeGreaterThan(0);
  const forms = [key, plain, groups.slice(0, 4).join('-'), groups.slice(4).join('-')];
  for (const s of sent) for (const f of forms) expect(s).not.toContain(f);
  await ctx.close();
});
