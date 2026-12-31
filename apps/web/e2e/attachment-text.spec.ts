import { expect, type Page } from '@playwright/test';
import { addTask, saved, setUp, anotherDevice, syncNow, tasks, test } from './helpers';

/** A PDF with a page of text per entry of `pages` (Helvetica, not embedded); '' draws nothing. */
function pdf(pages: string[]): Buffer {
  const objects: string[] = [];
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  pages.forEach((text, i) => {
    const lines = text
      .split('\n')
      .map((l, n) => `BT /F1 18 Tf 72 ${700 - n * 24} Td (${l}) Tj ET`)
      .join('\n');
    const content = text ? lines : '0 0 1 rg 72 400 300 200 re f';
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
    );
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** Everything the page sends to the server's sync, as text */
function pushes(page: Page) {
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/')) sent.push(r.postData() ?? '');
  });
  return sent;
}

async function searchFor(page: Page, query: string) {
  const popup = page.getByTestId('search-dialog');
  if (!(await popup.isVisible())) await page.getByTestId('sidebar-search').click();
  await popup.getByTestId('search-input').fill(query);
  return popup;
}

// @feature:attachments.text-search
test('search finds words inside attached PDFs and text files, read on this device and synced encrypted (lIxlBTvj)', async ({
  browser,
}) => {
  const user = `e2e-attach-text-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  // The service worker would answer the OCR models from its cache, past the route below.
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    serviceWorkers: 'block',
  });
  const a = await ctx.newPage();
  // OCR's models never arrive: the PDF's blank page waits for OCR all test long, and the text
  // file attached with it is read meanwhile, not after (65nPBZVf; on a busy runner OCR took
  // longer than the search waited).
  await a.route(/traineddata/, () => new Promise<void>(() => {}));
  const sent = pushes(a);
  await setUp(a, user);
  await a.evaluate(() => localStorage.setItem('ensydo:task-details', '"panel"'));
  await a.reload();
  await addTask(a, 'Papers');
  await addTask(a, 'Groceries');
  await tasks(a).filter({ hasText: 'Papers' }).getByTestId('task-title').click();
  const detail = a.getByTestId('detail-panel');
  // The PDF first: files are read in the order they arrive.
  await detail.getByTestId('attach-input').setInputFiles({
    name: 'passport-scan.pdf',
    mimeType: 'application/pdf',
    buffer: pdf(['Reisepass Nummer QX7731', 'Valid until 2031\nIssued in Berlin', '']),
  });
  await expect(detail.getByTestId('attachment')).toHaveCount(1);
  await detail.getByTestId('attach-input').setInputFiles({
    name: 'meter.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Zählerstand Strom 48213 kWh'),
  });
  await expect(detail.getByTestId('attachment')).toHaveCount(2);
  await a.keyboard.press('Escape');

  // Words only the files have: found, the bit around them labelled with the file's name.
  const popup = await searchFor(a, 'qx7731');
  await expect(popup.getByTestId('search-task')).toHaveText([/Papers/]);
  await expect(popup.getByTestId('search-context-file')).toHaveText('passport-scan.pdf');
  await expect(popup.getByTestId('search-context')).toContainText('Reisepass Nummer QX7731');
  await expect(popup.getByTestId('search-mark')).toHaveText(['QX7731']);
  // A later page, and a word with an umlaut written without it.
  await searchFor(a, 'berlin 2031');
  await expect(popup.getByTestId('search-task')).toHaveText([/Papers/]);
  await searchFor(a, 'zahlerstand');
  await expect(popup.getByTestId('search-context-file')).toHaveText('meter.txt');
  await expect(popup.getByTestId('search-context')).toContainText('Zählerstand Strom 48213');
  await searchFor(a, 'groceries 48213');
  await expect(popup.getByRole('listbox').getByText('No tasks found.')).toBeVisible();
  await a.keyboard.press('Escape');

  // The server got the text only inside the encrypted record.
  await saved(a);
  await syncNow(a);
  expect(sent.join('\n')).not.toMatch(/QX7731|48213|Reisepass/);

  // Another device of the account finds it too, without having the files.
  const b = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const files: string[] = [];
  b.on('request', (r) => r.url().includes('/files/') && files.push(r.url()));
  await anotherDevice(b, user);
  await searchFor(b, 'reisepass');
  await expect(b.getByTestId('search-task')).toHaveText([/Papers/]);
  await expect(b.getByTestId('search-context-file')).toHaveText('passport-scan.pdf');
  expect(files).toEqual([]);

  await b.context().close();
  await ctx.close();
});
