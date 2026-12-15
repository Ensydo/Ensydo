import { expect, type Page } from '@playwright/test';
import { addTask, saved, setUp, syncNow, tasks, test, withServiceWorker } from './helpers';

/** Black text on white, drawn in the page, as a picture of `type` (base64). */
async function picture(page: Page, lines: string[], type: 'image/png' | 'image/jpeg') {
  const data = await page.evaluate(
    async ({ lines, type }) => {
      const canvas = new OffscreenCanvas(1200, 160 + lines.length * 90);
      const g = canvas.getContext('2d')!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.fillStyle = '#111';
      g.font = '56px sans-serif';
      lines.forEach((l, i) => g.fillText(l, 80, 120 + i * 90));
      const blob = await canvas.convertToBlob({ type, quality: 0.92 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return { b64: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')) };
    },
    { lines, type },
  );
  return Buffer.from(data.b64, 'base64');
}

/** A one-page PDF that is only a JPEG of `width`×`height` (a scan: no text layer). */
function scannedPdf(jpeg: Buffer, width: number, height: number): Buffer {
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let length = 0;
  const add = (b: Buffer | string) => {
    const buf = typeof b === 'string' ? Buffer.from(b, 'latin1') : b;
    parts.push(buf);
    length += buf.length;
  };
  const object = (n: number, body: string, stream?: Buffer) => {
    offsets[n] = length;
    add(`${n} 0 obj\n${body}\n`);
    if (stream) {
      add('stream\n');
      add(stream);
      add('\nendstream\n');
    }
    add('endobj\n');
  };
  const draw = `q ${width / 2} 0 0 ${height / 2} 0 0 cm /Im1 Do Q`;
  add('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(
    3,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width / 2} ${height / 2}] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>`,
  );
  object(
    4,
    `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`,
    jpeg,
  );
  object(5, `<< /Length ${draw.length} >>`, Buffer.from(draw, 'latin1'));
  const xref = length;
  add(`xref\n0 6\n0000000000 65535 f \n`);
  add(
    offsets
      .slice(1)
      .map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)
      .join(''),
  );
  add(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}

async function searchFor(page: Page, query: string) {
  const popup = page.getByTestId('search-dialog');
  if (!(await popup.isVisible())) await page.getByTestId('sidebar-search').click();
  await popup.getByTestId('search-input').fill(query);
  return popup;
}

// @feature:attachments.text-search
test('pictures and scanned PDFs are read by OCR on the device, from the app’s own files, and found by search (lIxlBTvj)', async ({
  browser,
}) => {
  // Reading takes seconds; the OCR files come from the app, never from elsewhere.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  const elsewhere: string[] = [];
  const sent: string[] = [];
  const origin = new URL(test.info().project.use.baseURL!).origin;
  a.on('request', (r) => {
    const url = new URL(r.url());
    if (url.origin !== origin && url.protocol.startsWith('http')) elsewhere.push(r.url());
    if (r.url().includes('/api/')) sent.push(r.postData() ?? '');
  });
  await setUp(a, `e2e-attach-ocr-${Date.now()}`);
  await a.evaluate(() => localStorage.setItem('ensydo:task-details', '"panel"'));
  await a.reload();
  const photo = await picture(
    a,
    ['Kassenbon Baumarkt', 'Summe 73,45 EUR', 'Beleg 66190'],
    'image/png',
  );
  const scan = await picture(
    a,
    ['Mietvertrag Wohnung', 'Kaution 2400 Euro', 'Vertrag 31877'],
    'image/jpeg',
  );
  await addTask(a, 'Receipts');
  await tasks(a).filter({ hasText: 'Receipts' }).getByTestId('task-title').click();
  const detail = a.getByTestId('detail-panel');
  await detail.getByTestId('attach-input').setInputFiles([
    { name: 'receipt.png', mimeType: 'image/png', buffer: photo },
    { name: 'lease-scan.pdf', mimeType: 'application/pdf', buffer: scannedPdf(scan, 1200, 430) },
  ]);
  await expect(detail.getByTestId('attachment')).toHaveCount(2);
  await a.keyboard.press('Escape');

  // Words only the picture has, read on this device: found, labelled with its name.
  const popup = await searchFor(a, '66190');
  await expect(popup.getByTestId('search-task')).toHaveText([/Receipts/], { timeout: 90_000 });
  await expect(popup.getByTestId('search-context-file')).toHaveText('receipt.png');
  await expect(popup.getByTestId('search-context')).toContainText('66190');
  // And the scanned page.
  await searchFor(a, 'kaution 31877');
  await expect(popup.getByTestId('search-task')).toHaveText([/Receipts/], { timeout: 90_000 });
  await expect(popup.getByTestId('search-context-file')).toHaveText('lease-scan.pdf');
  await a.keyboard.press('Escape');

  await saved(a);
  await syncNow(a);
  expect(sent.join('\n')).not.toMatch(/66190|31877|Kassenbon|Mietvertrag/);
  expect(elsewhere).toEqual([]);
  await ctx.close();
});

test('on the web OCR’s files come in the background, not with the app’s install, and are there offline (lIxlBTvj)', async ({
  browser,
}) => {
  const ctx = await browser.newContext(withServiceWorker);
  const a = await ctx.newPage();
  await setUp(a, `e2e-ocr-files-${Date.now()}`);
  await a.waitForFunction(() => !!navigator.serviceWorker.controller);
  // Fetched once there's a picture or PDF to read.
  await addTask(a, 'Photos');
  await tasks(a).filter({ hasText: 'Photos' }).getByTestId('task-title').click();
  await a
    .getByTestId('attach-input')
    .setInputFiles([
      { name: 'note.png', mimeType: 'image/png', buffer: await picture(a, ['Hello'], 'image/png') },
    ]);
  await expect(a.getByTestId('attachment')).toHaveCount(1);
  await a.keyboard.press('Escape');
  const cached = (name: string) =>
    a.evaluate(async (name) => {
      const keys = await caches.keys();
      const urls: string[] = [];
      for (const k of keys.filter((k) => k.startsWith(name)))
        for (const r of await (await caches.open(k)).keys()) urls.push(r.url);
      return urls;
    }, name);
  // After the start, when the page is idle: the worker, the core and both language models.
  await expect.poll(async () => (await cached('ocr')).length, { timeout: 60_000 }).toBe(4);
  const ocr = await cached('ocr');
  expect(ocr.map((u) => u.split('/').pop()!.split('.')[0]).sort()).toEqual([
    'deu',
    'eng',
    'tesseract-core-simd-lstm',
    'worker',
  ]);
  // Not in the app's own cache (installed before the page could start).
  expect((await cached('shell-')).filter((u) => /traineddata|tesseract-core/.test(u))).toEqual([]);
  // Offline, the worker serves them.
  await ctx.setOffline(true);
  await a.reload();
  for (const url of ocr)
    expect(await a.evaluate(async (url) => (await fetch(url)).status, url)).toBe(200);
  await ctx.close();
});
