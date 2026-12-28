import { readFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { expect, type Locator, type Page } from '@playwright/test';
import { ownAddress, setUp, tasks, test } from './helpers';

// Send feedback's screenshot of the view under it, with parts blacked out, and the desktop
// dialog that scrolled sideways (the device info switch's touch area reached past its edge).

async function openFeedback(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Get started' }).click();
  await expect(page.getByTestId('list')).toHaveText([/Inbox/]);
  await page.getByTestId('sidebar-account').click();
  await page.getByTestId('menu-feedback').click();
  return page.getByTestId('feedback-sheet');
}

/** Whether the attached screenshot is black where `x`, `y` (fractions of it) are */
const blackAt = (page: Page, x: number, y: number) =>
  page.getByTestId('feedback-screenshot').evaluate(
    async (img: HTMLImageElement, [x, y]) => {
      // (Drawn from the shown <img>, at its own size: the page's CSP doesn't fetch blob: URLs.)
      await img.decode();
      const canvas = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
      const g = canvas.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const [r = 0, gr = 0, b = 0] = g.getImageData(
        Math.round(x * img.naturalWidth),
        Math.round(y * img.naturalHeight),
        1,
        1,
      ).data;
      return r + gr + b < 30;
    },
    [x, y] as const,
  );

/**
 * Takes a screenshot and waits for it to open. Copying the page is the slow part: on a busy
 * runner with two shards it took longer than an expect's 5 s.
 */
async function take(sheet: Locator) {
  await sheet.getByTestId('feedback-take-screenshot').click();
  // Its own signal that it's done: the editor opens, or it says it couldn't (then fail at once).
  const frame = sheet.getByTestId('feedback-redact-frame');
  const failed = sheet.getByText('Couldn’t take a screenshot.');
  await expect(frame.or(failed)).toBeVisible({ timeout: 30_000 });
  await expect(failed).toHaveCount(0);
}

/** Draws a box on the open screenshot, from and to fractions of it */
async function drag(page: Page, x1: number, y1: number, x2: number, y2: number) {
  // Where it rests: the dialog grows to show it, and the picture follows a frame later.
  const frame = page.getByTestId('feedback-redact-frame');
  await expect(frame).toBeVisible();
  const at = async () => JSON.stringify(await frame.boundingBox());
  let last = '';
  await expect.poll(async () => last === (last = await at())).toBe(true);
  const box = JSON.parse(last) as { x: number; y: number; width: number; height: number };
  await page.mouse.move(box.x + box.width * x1, box.y + box.height * y1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * x2, box.y + box.height * y2, { steps: 4 });
  await page.mouse.up();
}

// @feature:feedback.screenshot-redact
test('a screenshot of the view under the dialog, with parts blacked out', async ({ page }) => {
  const sheet = await openFeedback(page);
  // The dialog doesn't scroll sideways (the device info switch's touch area reached past its edge).
  const form = sheet.getByTestId('feedback-form');
  await expect(form).toBeVisible();
  expect(await form.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await sheet.getByTestId('feedback-text').fill('The board puts tasks back');
  await take(sheet);

  await expect(sheet.getByTestId('feedback-redact-frame')).toBeVisible();
  await expect(sheet.getByTestId('feedback-redact-undo')).toBeDisabled();
  // Two boxes, the second one undone.
  await drag(page, 0.2, 0.2, 0.5, 0.4);
  await drag(page, 0.6, 0.6, 0.9, 0.9);
  await expect(sheet.getByTestId('feedback-redact-box')).toHaveCount(2);
  await sheet.getByTestId('feedback-redact-undo').click();
  await expect(sheet.getByTestId('feedback-redact-box')).toHaveCount(1);
  await sheet.getByTestId('feedback-redact-done').click();

  // Back at the form, with what was typed and the blacked-out copy attached.
  await expect(sheet.getByTestId('feedback-text')).toHaveValue('The board puts tasks back');
  await expect(sheet.getByTestId('feedback-screenshot')).toBeVisible();
  await expect(sheet.getByTestId('feedback-screenshot-edit')).toBeFocused();
  expect(await blackAt(page, 0.35, 0.3)).toBe(true);
  expect(await blackAt(page, 0.75, 0.75)).toBe(false);

  // Opened again, it starts from the box drawn, and a box added there is in what's attached.
  await sheet.getByTestId('feedback-screenshot-edit').click();
  await expect(sheet.getByTestId('feedback-redact-box')).toHaveCount(1);
  await drag(page, 0.6, 0.6, 0.9, 0.9);
  await sheet.getByTestId('feedback-redact-done').click();
  await expect(sheet.getByTestId('feedback-redact')).toHaveCount(0);
  expect(await blackAt(page, 0.35, 0.3)).toBe(true);
  expect(await blackAt(page, 0.75, 0.75)).toBe(true);
});

/**
 * How many colours a screenshot has where `rect` (on the page under it) is: the one open to
 * black out, or (`attached`) the one that's sent
 */
const colours = (
  page: Page,
  rect: { x: number; y: number; width: number; height: number },
  attached = false,
) =>
  (attached
    ? page.getByTestId('feedback-screenshot')
    : page.getByTestId('feedback-redact-frame').locator('img')
  ).evaluate(async (img: HTMLImageElement, r) => {
    await img.decode();
    const k = img.naturalWidth / innerWidth;
    const canvas = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
    const g = canvas.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const { data } = g.getImageData(r.x * k, r.y * k, r.width * k, r.height * k);
    const seen = new Set<number>();
    for (let i = 0; i < data.length; i += 4)
      seen.add((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!);
    return seen.size;
  }, rect);

// @feature:feedback.screenshot-redact
// @feature:feedback.screenshot-take
test('the words of lists and tasks are greyed out in it, unless they’re shown', async ({
  page,
}) => {
  await setUp(page, `e2e-feedback-grey-${Date.now()}`, async (s) => {
    const home = await s.list('Home', {
      tasks: [{ title: 'Ask the landlord about the heating bill' }],
    });
    s.open(home);
  });
  const title = tasks(page).first().getByTestId('task-title');
  await expect(title).toBeVisible();
  const where = (await title.boundingBox())!;
  await page.getByTestId('sidebar-account').click();
  await page.getByTestId('menu-feedback').click();
  const sheet = page.getByTestId('feedback-sheet');
  await take(sheet);

  // A grey bar on the row where the title was: a few colours, no letters' edges…
  const show = sheet.getByTestId('feedback-show-text');
  await expect(show).not.toBeChecked();
  const greyed = await colours(page, where);
  // …and shown, in the copy taken then, the letters are back: many times as many.
  await show.click();
  await expect(show).toBeChecked();
  await expect.poll(() => colours(page, where)).toBeGreaterThan(greyed * 3);
  // What's sent is the copy shown at Done: with the words, and greyed again once switched back.
  await sheet.getByTestId('feedback-redact-done').click();
  expect(await colours(page, where, true)).toBeGreaterThan(greyed * 3);
  await sheet.getByTestId('feedback-screenshot-edit').click();
  await expect(show).toBeChecked();
  await show.click();
  await expect(show).not.toBeChecked();
  await sheet.getByTestId('feedback-redact-done').click();
  await expect(sheet.getByTestId('feedback-redact')).toHaveCount(0);
  expect(await colours(page, where, true)).toBeLessThanOrEqual(greyed);
});

// @feature:feedback.screenshot-redact
test('Escape while blacking out goes back to the form, even with the focus gone', async ({
  page,
}) => {
  const sheet = await openFeedback(page);
  await sheet.getByTestId('feedback-text').fill('Keep me');
  await take(sheet);
  await expect(sheet.getByTestId('feedback-redact-frame')).toBeVisible();
  await drag(page, 0.2, 0.2, 0.5, 0.4);
  // Undo turns itself off, and the focus it had drops to the page.
  await sheet.getByTestId('feedback-redact-undo').click();
  await expect(sheet.getByTestId('feedback-redact-undo')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(sheet.getByTestId('feedback-text')).toHaveValue('Keep me');
  await expect(sheet.getByTestId('feedback-screenshot')).toHaveCount(0);
});

// @feature:feedback.send
test('a picture picked with Add screenshot is attached', async ({ page }) => {
  const sheet = await openFeedback(page);
  const chooser = page.waitForEvent('filechooser');
  await sheet.getByTestId('feedback-add-screenshot').click();
  await (await chooser).setFiles('static/icons/icon-192.png');
  await expect(sheet.getByTestId('feedback-screenshot')).toBeVisible();
  await expect(sheet.getByTestId('feedback-add-screenshot')).toHaveCount(0);

  // Taken off and the same one picked again: attached again.
  await sheet.getByRole('button', { name: 'Remove screenshot' }).click();
  const again = page.waitForEvent('filechooser');
  await sheet.getByTestId('feedback-add-screenshot').click();
  await (await again).setFiles('static/icons/icon-192.png');
  await expect(sheet.getByTestId('feedback-screenshot')).toBeVisible();
});

// @feature:feedback.send
for (const closed of [false, true])
  test(`Send tapped while the picked picture is still being read takes it along${closed ? ', the form closed meanwhile' : ''}`, async ({
    page,
  }) => {
    // The server takes only so many an hour from one address.
    await page.setExtraHTTPHeaders(ownAddress().extraHTTPHeaders);
    // Reading a picture that has to be converted first waits here until the test lets it go on.
    await page.addInitScript(() => {
      const read = window.createImageBitmap.bind(window);
      window.createImageBitmap = (async (source: Blob) => {
        await new Promise<void>((go) => ((window as { readOn?: () => void }).readOn = go));
        return read(source);
      }) as typeof window.createImageBitmap;
    });
    const sent: { screenshot?: { type: string } }[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/feedback')
        sent.push(r.postDataJSON() as (typeof sent)[number]);
    });
    const sheet = await openFeedback(page);
    await sheet.getByTestId('feedback-text').fill('With a big photo');
    const chooser = page.waitForEvent('filechooser');
    await sheet.getByTestId('feedback-add-screenshot').click();
    await (
      await chooser
    ).setFiles({
      name: 'photo.bmp',
      mimeType: 'image/bmp',
      buffer: readFileSync('static/icons/icon-192.png'),
    });
    await page.waitForFunction(() => 'readOn' in window);
    await sheet.getByTestId('feedback-submit').click();
    await expect(sheet.getByTestId('feedback-submit')).toBeDisabled();
    expect(sent).toEqual([]);
    if (closed) {
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
    }
    await page.evaluate(() => (window as { readOn?: () => void }).readOn!());
    if (!closed) await expect(sheet.getByTestId('feedback-sent')).toBeVisible();
    await expect.poll(() => sent.map((s) => s.screenshot?.type)).toEqual(['image/png']);
  });

// @feature:feedback.send
test('a picture that can’t be read doesn’t hold up Send, and the form opened again stays open', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders(ownAddress().extraHTTPHeaders);
  const sheet = await openFeedback(page);
  await sheet.getByTestId('feedback-text').fill('Without the picture');
  const chooser = page.waitForEvent('filechooser');
  await sheet.getByTestId('feedback-add-screenshot').click();
  await (
    await chooser
  ).setFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') });
  await expect(sheet.getByText('Couldn’t read the picture')).toBeVisible();
  // The first tap sends it.
  await sheet.getByTestId('feedback-submit').click();
  await expect(sheet.getByTestId('feedback-sent')).toBeVisible();

  // Closed by hand and opened again before the sent one would have closed by itself.
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await page.getByTestId('sidebar-account').click();
  await page.getByTestId('menu-feedback').click();
  await sheet.getByTestId('feedback-text').fill('Something else');
  await page.waitForTimeout(2000);
  await expect(sheet.getByTestId('feedback-text')).toHaveValue('Something else');
});

/** What a camera writes into a JPEG: turned on its side (orientation 6), and taken in WHERE */
function withExif(jpeg: Buffer, where: string): Buffer {
  const text = Buffer.from(`${where}\0`);
  const tiff = Buffer.alloc(38);
  tiff.write('MM\0*', 0, 'latin1');
  tiff.writeUInt32BE(8, 4); // the directory
  tiff.writeUInt16BE(2, 8); // two entries
  tiff.writeUInt16BE(0x010e, 10); // ImageDescription, ASCII, at 38
  tiff.writeUInt16BE(2, 12);
  tiff.writeUInt32BE(text.length, 14);
  tiff.writeUInt32BE(38, 18);
  tiff.writeUInt16BE(0x0112, 22); // Orientation, SHORT
  tiff.writeUInt16BE(3, 24);
  tiff.writeUInt32BE(1, 26);
  tiff.writeUInt16BE(6, 30);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, text]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)]);
}

/** A PNG with WHERE in a text chunk, after its header */
function withText(png: Buffer, where: string): Buffer {
  const chunk = Buffer.from(`tEXtComment\0${where}`, 'latin1');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(chunk.length - 4);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(chunk));
  return Buffer.concat([png.subarray(0, 33), length, chunk, crc, png.subarray(33)]);
}

// @feature:feedback.send
test('a picked photo is sent without what its file says about where it was taken', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders(ownAddress().extraHTTPHeaders);
  const where = 'GPS 47.3769 N 8.5417 E';
  const sheet = await openFeedback(page);
  const jpeg = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(120, 60);
    canvas.getContext('2d')!.fillRect(0, 0, 60, 60);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg' });
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  const pick = async (name: string, mimeType: string, buffer: Buffer) => {
    const chooser = page.waitForEvent('filechooser');
    await sheet.getByTestId('feedback-add-screenshot').click();
    await (await chooser).setFiles({ name, mimeType, buffer });
  };
  const shown = sheet.getByTestId('feedback-screenshot');
  const size = () => shown.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight]);

  // Not a picture at all: says so, nothing is attached.
  await pick('broken.png', 'image/png', Buffer.from('not a picture'));
  await expect(sheet.getByText('Couldn’t read the picture')).toBeVisible();
  await expect(shown).toHaveCount(0);

  const files = [
    ['photo.jpg', 'image/jpeg', withExif(Buffer.from(jpeg), where), [60, 120]],
    [
      'picture.png',
      'image/png',
      withText(readFileSync('static/icons/icon-192.png'), where),
      [192, 192],
    ],
  ] as const;
  for (const [name, type, file, upright] of files) {
    expect(file.includes(where)).toBe(true);
    await sheet.getByTestId('feedback-text').fill(name);
    await pick(name, type, file);
    // The camera's turn is in the picture itself now.
    await expect.poll(size).toEqual(upright);
    const request = page.waitForRequest(
      (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/feedback',
    );
    await sheet.getByTestId('feedback-submit').click();
    const { screenshot } = (await request).postDataJSON() as {
      screenshot: { type: string; data: string };
    };
    expect(screenshot.type).toBe(type);
    const sent = Buffer.from(screenshot.data, 'base64');
    expect(sent.includes(where)).toBe(false);
    expect(sent.includes('Exif')).toBe(false);
    await expect(sheet).toBeHidden();
    await page.getByTestId('sidebar-account').click();
    await page.getByTestId('menu-feedback').click();
  }
});

// @feature:feedback.screenshot-redact
test('phone: a screenshot from the sheet, blacked out without moving the sheet', async ({
  page,
}) => {
  // Opened as the desktop's dialog, then at a phone's width: the same form in the phone's sheet.
  await openFeedback(page);
  await page.setViewportSize({ width: 412, height: 915 });
  await expect(page.locator('[data-sheet][data-testid=feedback-sheet]')).toBeVisible();
  const sheet = page.getByTestId('feedback-sheet');
  await take(sheet);

  const frame = sheet.getByTestId('feedback-redact-frame');
  await expect(frame).toBeVisible();
  const before = (await frame.boundingBox())!;
  // A drag down the picture draws; it doesn't pull the sheet down.
  await drag(page, 0.2, 0.2, 0.8, 0.6);
  await expect(sheet.getByTestId('feedback-redact-box')).toHaveCount(1);
  expect((await frame.boundingBox())!.y).toBe(before.y);
  // Escape and Back go back to the form, the sheet stays.
  await page.keyboard.press('Escape');
  await expect(sheet.getByTestId('feedback-text')).toBeVisible();
  await take(sheet);
  await expect(frame).toBeVisible();
  await page.goBack();
  await expect(sheet.getByTestId('feedback-text')).toBeVisible();
  await take(sheet);
  await drag(page, 0.2, 0.2, 0.8, 0.6);
  await sheet.getByTestId('feedback-redact-done').click();
  expect(await blackAt(page, 0.5, 0.4)).toBe(true);
});
