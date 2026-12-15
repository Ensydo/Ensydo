import { expect, type Page } from '@playwright/test';
import { test, fromMore, setUp, tasks } from './helpers';
import { pdf } from './pdf-fixture';

/** A second of video (WebM), recorded from a canvas in the page. */
async function webm(a: Page): Promise<Buffer> {
  const data = await a.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 240;
    const g = canvas.getContext('2d')!;
    const rec = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    const stopped = new Promise((r) => (rec.onstop = r));
    rec.start();
    for (let f = 0; f < 30; f++) {
      g.fillStyle = `hsl(${f * 12} 60% 50%)`;
      g.fillRect(0, 0, 320, 240);
      await new Promise((r) => setTimeout(r, 33));
    }
    rec.stop();
    await stopped;
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
    return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
  });
  return Buffer.from(data, 'base64');
}

// @feature:attachments.viewer
test("files open in the app: PDFs and videos in the viewer, a comment's files, audio in the task", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-fileviewer-${Date.now()}`, (s) =>
    s.tasks(s.inbox, ['Papers', 'Recordings', 'Memo']),
  );
  const open = async (title: string) => {
    await expect(async () => {
      await a.keyboard.press('Escape');
      await expect(a.getByTestId('task-detail').filter({ visible: true })).toHaveCount(0, {
        timeout: 500,
      });
    }).toPass();
    await tasks(a).filter({ hasText: title }).getByTestId('task-title').click();
    await expect(
      a.getByTestId('task-detail').getByRole('textbox', { name: 'Title', exact: true }),
    ).toHaveValue(title);
  };

  await test.step('PDFs and videos open in the app: pages drawn, zoom, Back and Escape close only the viewer', async () => {
    await open('Papers');
    const detail = a.getByTestId('task-detail');
    await detail.getByTestId('attach-input').setInputFiles([
      { name: 'contract.pdf', mimeType: 'application/pdf', buffer: pdf(3) },
      { name: 'clip.webm', mimeType: 'video/webm', buffer: await webm(a) },
    ]);
    await expect(detail.getByRole('button', { name: 'Open clip.webm' })).toBeVisible();

    // Previews made on this device: the PDF's first page and page count, the video's frame and
    // length.
    const items = detail.getByTestId('attachment');
    const card = items.filter({ hasText: 'contract.pdf' });
    await expect(card).toContainText('3 pages');
    await expect
      .poll(() => card.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(100);
    const tile = items.filter({ has: a.getByRole('button', { name: 'Open clip.webm' }) });
    await expect(tile.locator('img')).toHaveCount(1);
    await expect(tile).toContainText(/0:0\d/);

    // The PDF: its pages, drawn, and which one is in view.
    await detail.getByRole('button', { name: 'Open contract.pdf' }).click();
    const viewer = a.getByTestId('file-viewer');
    await expect(viewer.getByRole('heading', { name: 'contract.pdf' })).toBeVisible();
    await expect(viewer.getByTestId('pdf-page')).toHaveCount(3);
    await expect(viewer.getByTestId('pdf-page-count')).toHaveText('1 / 3');
    const drawn = () =>
      viewer
        .getByTestId('pdf-page')
        .first()
        .locator('canvas')
        .evaluate((c: HTMLCanvasElement) => {
          if (!c.width) return 0;
          // Some dark pixels: the text was drawn (with the bundled font).
          const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height / 4).data;
          let dark = 0;
          for (let i = 0; i < d.length; i += 4) if (d[i]! < 100) dark++;
          return dark;
        });
    await expect.poll(drawn).toBeGreaterThan(100);
    const width = async () => (await viewer.getByTestId('pdf-page').first().boundingBox())!.width;
    const before = await width();
    await viewer.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(width).toBeGreaterThan(before * 1.2);
    await viewer.getByTestId('pdf-pages').evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await expect(viewer.getByTestId('pdf-page-count')).toHaveText('3 / 3');

    // Download from the viewer.
    const download = a.waitForEvent('download');
    await viewer.getByRole('button', { name: 'Download' }).click();
    expect((await download).suggestedFilename()).toBe('contract.pdf');

    // Escape closes the viewer, not the task's details.
    await a.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    await expect(detail).toBeVisible();

    // The video plays in the browser's player.
    await detail.getByRole('button', { name: 'Open clip.webm' }).click();
    const video = viewer.getByTestId('viewer-video');
    await expect(video).toBeVisible();
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState))
      .toBeGreaterThanOrEqual(2);
    await viewer.getByRole('button', { name: 'Close' }).click();
    await expect(viewer).toHaveCount(0);
  });

  await test.step("a comment's files open as the task's: a video stored without a type plays, JSON opens as text (vTZ504EZ)", async () => {
    await open('Recordings');
    const detail = a.getByTestId('task-detail');
    await fromMore(a, 'add-comment');
    const bar = detail.getByTestId('comment-bar');
    // Without a type, as the CLI stored them before (and a browser that doesn't know the ending).
    const clip = (await webm(a)).toString('base64');
    await bar.getByLabel('Add a comment').evaluate((el, clip) => {
      const dt = new DataTransfer();
      const bytes = Uint8Array.from(atob(clip), (c) => c.charCodeAt(0));
      dt.items.add(new File([bytes], 'clip.webm', { type: '' }));
      dt.items.add(new File(['{"median":16,"n":19}'], 'frames.json', { type: '' }));
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
    }, clip);
    await expect(bar.getByTestId('comment-file')).toHaveCount(2);
    await bar.getByLabel('Add a comment').fill('Recorded');
    await bar.getByRole('button', { name: 'Send comment' }).click();
    const comment = detail.getByTestId('comments').getByTestId('comment');
    await expect(comment.getByTestId('comment-body')).toHaveText('Recorded');

    // The video is a tile with its frame and length, as on the task, and plays.
    const tile = comment
      .getByTestId('attachment')
      .filter({ has: a.getByRole('button', { name: 'Open clip.webm' }) });
    await expect(tile.locator('img')).toHaveCount(1);
    await expect(tile).toContainText(/0:0\d/);
    await comment.getByRole('button', { name: 'Open clip.webm' }).click();
    const viewer = a.getByTestId('file-viewer');
    const video = viewer.getByTestId('viewer-video');
    await expect(video).toBeVisible();
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState))
      .toBeGreaterThanOrEqual(2);
    await a.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);

    // The JSON opens as text, indented; Download saves the file as it was.
    await comment.getByRole('button', { name: 'Open frames.json' }).click();
    await expect(viewer.getByTestId('viewer-text')).toHaveText(
      JSON.stringify({ median: 16, n: 19 }, null, 2),
    );
    const download = a.waitForEvent('download');
    await viewer.getByRole('button', { name: 'Download' }).click();
    expect((await download).suggestedFilename()).toBe('frames.json');
    await a.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    await expect(detail).toBeVisible();
  });

  await test.step('audio plays in the task with its waveform; other files show their type', async () => {
    await open('Memo');
    const detail = a.getByTestId('task-detail');
    await detail.getByTestId('attach-input').setInputFiles([
      { name: 'memo.wav', mimeType: 'audio/wav', buffer: wav(3) },
      { name: 'track.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from('<gpx/>') },
    ]);
    const items = detail.getByTestId('attachment');
    await expect(items).toHaveCount(2);
    // Others: a row with their type's badge.
    await expect(items.filter({ hasText: 'track.gpx' })).toContainText('GPX');

    // The memo: its length and waveform from the preview, before it's played.
    const time = detail.getByTestId('audio-time');
    await expect(time).toHaveText('0:03');
    const heights = () =>
      detail
        .getByTestId('audio-wave')
        .locator('span')
        .evaluateAll((bars) => bars.map((b) => parseFloat((b as HTMLElement).style.height)));
    await expect.poll(async () => (await heights()).at(-1)).toBe(100);
    expect((await heights())[0]).toBeLessThan(30);

    // Plays in place; pauses.
    await detail.getByRole('button', { name: 'Play memo.wav' }).click();
    await expect(detail.getByRole('button', { name: 'Pause memo.wav' })).toBeVisible();
    await expect(time).toHaveText(/0:0[12]/, { timeout: 5000 });
    await detail.getByRole('button', { name: 'Pause memo.wav' }).click();
    await expect(detail.getByRole('button', { name: 'Play memo.wav' })).toBeVisible();
    // A tap on the waveform jumps there.
    const wave = detail.getByTestId('audio-wave');
    const box = (await wave.boundingBox())!;
    await a.mouse.click(box.x + box.width * 0.9, box.y + box.height / 2);
    await expect(wave).toHaveAttribute('aria-valuenow', /[23]/);
  });
  await ctx.close();
});

// @feature:attachments.viewer
test('phone: a PDF full screen, pinch to zoom, Back closes it and keeps the sheet', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-fileviewer-phone-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await a.getByRole('button', { name: 'Add a task' }).click();
  await a.getByTestId('new-task-sheet').getByLabel('Title').fill('Papers');
  await a.getByTestId('new-task-sheet').getByLabel('Title').press('Enter');
  await expect(tasks(a).filter({ hasText: 'Papers' })).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: string, points: { x: number; y: number; id?: number }[] = []) =>
    cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: points });
  const box = (await tasks(a)
    .filter({ hasText: 'Papers' })
    .getByTestId('task-title')
    .boundingBox())!;
  await touch('touchStart', [{ x: box.x + 10, y: box.y + 5 }]);
  await touch('touchEnd');
  const sheet = a.getByTestId('task-sheet');
  await expect(sheet.getByLabel('Title')).toHaveValue('Papers');
  await sheet
    .getByTestId('attach-input')
    .setInputFiles([{ name: 'contract.pdf', mimeType: 'application/pdf', buffer: pdf(2) }]);
  await sheet.getByRole('button', { name: 'Open contract.pdf' }).tap();
  const viewer = a.getByTestId('file-viewer');
  await expect(viewer.getByTestId('pdf-page-count')).toHaveText('1 / 2');
  const page = viewer.getByTestId('pdf-page').first();
  const before = (await page.boundingBox())!.width;
  // Fitted to the phone's width.
  expect(before).toBeGreaterThan(350);

  const step = (d: number) => [
    { x: 195 - d, y: 400, id: 1 },
    { x: 195 + d, y: 400, id: 2 },
  ];
  await touch('touchStart', step(30));
  for (let i = 1; i <= 10; i++) {
    await touch('touchMove', step(30 + 9 * i));
    await a.waitForTimeout(16);
  }
  await touch('touchEnd');
  await expect.poll(async () => (await page.boundingBox())!.width).toBeGreaterThan(before * 2);

  await a.goBack();
  await expect(viewer).toHaveCount(0);
  await expect(sheet.getByLabel('Title')).toHaveValue('Papers');
  await a.goBack();
  await expect(sheet).toBeHidden();
  await ctx.close();
});

/** `seconds` of a tone (WAV, 8 kHz mono) getting louder, so its waveform rises. */
function wav(seconds: number): Buffer {
  const rate = 8000;
  const n = rate * seconds;
  const out = Buffer.alloc(44 + n * 2);
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + n * 2, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++)
    out.writeInt16LE(
      Math.round(Math.sin((i / rate) * 2 * Math.PI * 440) * (i / n) * 30000),
      44 + i * 2,
    );
  return out;
}

/**
 * Built-ins pdf.js 6 uses that browsers before Chrome 140 lack (the emulator's WebView 133; the
 * Android app takes WebView 111 and later), removed from the page and from pdf.js's worker.
 */
const NEWER_BUILT_INS = `{
  for (const name of ['toHex', 'toBase64', 'setFromHex', 'setFromBase64'])
    delete Uint8Array.prototype[name];
  delete Uint8Array.fromHex;
  delete Uint8Array.fromBase64;
  for (const map of [Map, WeakMap]) {
    delete map.prototype.getOrInsert;
    delete map.prototype.getOrInsertComputed;
  }
  delete Math.sumPrecise;
  delete globalThis.Float16Array;
}`;

// @feature:attachments.viewer
test('a PDF opens in browsers without the built-ins of Chrome 140 (jlGrtiS2)', async ({
  browser,
}) => {
  // No service worker: pdf.js's worker comes through the route below.
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  await ctx.addInitScript(NEWER_BUILT_INS);
  let workers = 0;
  await ctx.route(/\/pdf\.worker[^/]*\.m?js$/, async (route) => {
    workers++;
    const res = await route.fetch();
    await route.fulfill({ response: res, body: `${NEWER_BUILT_INS}\n${await res.text()}` });
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-fileviewer-old-${Date.now()}`, (s) => s.tasks(s.inbox, ['Papers']));
  expect(
    await a.evaluate(
      () => 'toHex' in Uint8Array.prototype || 'getOrInsertComputed' in Map.prototype,
    ),
  ).toBe(false);
  await tasks(a).filter({ hasText: 'Papers' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await detail
    .getByTestId('attach-input')
    .setInputFiles([{ name: 'contract.pdf', mimeType: 'application/pdf', buffer: pdf(2) }]);
  await detail.getByRole('button', { name: 'Open contract.pdf' }).click();
  const viewer = a.getByTestId('file-viewer');
  await expect(viewer.getByTestId('pdf-page-count')).toHaveText('1 / 2');
  // Drawn: dark pixels of the text on the first page.
  await expect
    .poll(() =>
      viewer
        .getByTestId('pdf-page')
        .first()
        .locator('canvas')
        .evaluate((c: HTMLCanvasElement) => {
          if (!c.width) return 0;
          const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height / 4).data;
          let dark = 0;
          for (let i = 0; i < d.length; i += 4) if (d[i]! < 100) dark++;
          return dark;
        }),
    )
    .toBeGreaterThan(100);
  expect(workers).toBeGreaterThan(0);
  await ctx.close();
});
