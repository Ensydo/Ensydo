import { expect, type Page, type Request } from '@playwright/test';
import { test, appOpened, fromMore, setUp, tasks, toast } from './helpers';

/** A one-colour picture (PNG, or `type`), as the bytes a file picker hands over */
async function picture(page: Page, width: number, height: number, type = 'image/png') {
  return Buffer.from(
    await page.evaluate(
      async ([w, h, t]) => {
        const canvas = new OffscreenCanvas(w, h);
        const g = canvas.getContext('2d')!;
        g.fillStyle = '#4a8';
        g.fillRect(0, 0, w, h);
        const blob = await canvas.convertToBlob({ type: t });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
      },
      [width, height, type] as const,
    ),
    'base64',
  );
}

/** The viewer's picture: its size and the colour at a point (fractions of its size) */
async function shown(page: Page, name: string, at: [number, number] = [0.5, 0.5]) {
  return page
    .locator('.pswp')
    .getByRole('img', { name })
    .evaluate(async (img: HTMLImageElement, [fx, fy]) => {
      await img.decode();
      const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const x = Math.floor(img.naturalWidth * fx!);
      const y = Math.floor(img.naturalHeight * fy!);
      const [r, gr, b] = g.getImageData(x, y, 1, 1).data;
      return { width: img.naturalWidth, height: img.naturalHeight, rgb: [r, gr, b] };
    }, at);
}

/**
 * The viewer's Edit button as drawn: how many of its pixels are bright (the viewer is black, the
 * icon white), and whether it's on the right with the others (after the loading indicator),
 * just before Remove (where there is one). Before
 * w0R3Voru it had no colour of its own (a dark pencil on black) and sat alone on the left.
 */
async function editButton(page: Page) {
  const viewer = page.locator('.pswp');
  const edit = viewer.getByRole('button', { name: 'Edit picture' });
  const box = (await edit.boundingBox())!;
  const shot = await page.screenshot({ clip: box });
  const bright = await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const g = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4)
      if (d[i]! > 200 && d[i + 1]! > 200 && d[i + 2]! > 200) n++;
    return n;
  }, shot.toString('base64'));
  const removeButton = viewer.getByRole('button', { name: 'Remove attachment' });
  const remove = (await removeButton.count()) ? await removeButton.boundingBox() : null;
  // The loading indicator's margin pushes what follows it to the right.
  const spacer = (await viewer.locator('.pswp__preloader').boundingBox())!;
  return {
    bright,
    right: box.x >= spacer.x + spacer.width - 1,
    beforeRemove: !remove || (box.x + box.width <= remove.x + 1 && remove.x - box.x < 80),
  };
}

/** Drags across the editor's canvas, through its middle, `dx` px wide */
async function stroke(page: Page, dx = 120) {
  const box = (await page.getByTestId('image-editor-canvas').boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x - dx / 2, y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(x - dx / 2 + (dx * i) / 12, y);
  await page.mouse.up();
}

// @feature:attachments.edit-picture
test('a picture just attached: no note, Edit in the viewer (white, with the other buttons), crop square and draw, saved in its place, Undo brings the original back', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-picedit-${Date.now()}-${test.info().repeatEachIndex}`, (s) =>
    s.tasks(s.inbox, ['Tap']),
  );
  await tasks(a).filter({ hasText: 'Tap' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await detail
    .getByTestId('attach-input')
    .setInputFiles({ name: 'tap.png', mimeType: 'image/png', buffer: await picture(a, 600, 400) });
  await expect(detail.getByRole('img', { name: 'tap.png' })).toBeVisible();

  // The editor doesn't open by itself, and no note offers it (w0R3Voru): the viewer has Edit.
  await expect(a.getByTestId('image-editor')).toHaveCount(0);
  await expect(a.getByTestId('feedback-action')).toHaveCount(0);
  await detail.getByRole('button', { name: 'Open tap.png' }).click();
  await expect(a.locator('.pswp').getByRole('img', { name: 'tap.png' })).toBeInViewport();
  const button = await editButton(a);
  expect(button.bright).toBeGreaterThan(20);
  expect(button).toMatchObject({ right: true, beforeRemove: true });
  await a.locator('.pswp').getByRole('button', { name: 'Edit picture' }).click();
  const editor = a.getByTestId('image-editor');
  await expect(editor).toBeVisible();

  // Crop: square. Draw: a red line through the middle (red is the first colour).
  await editor.getByRole('button', { name: 'Crop' }).click();
  await editor.getByRole('button', { name: 'Square' }).click();
  await editor.getByRole('button', { name: 'Draw' }).click();
  await stroke(a);
  // ⌘Z is the editor's: the line goes, and the app's own Undo isn't touched.
  await a.keyboard.press('ControlOrMeta+z');
  await expect(editor.getByRole('button', { name: 'Redo' })).toBeEnabled();
  await editor.getByRole('button', { name: 'Redo' }).click();
  await editor.getByTestId('image-editor-save').click();
  await expect(editor).toHaveCount(0);
  await expect(toast(a, 'Picture edited')).toBeVisible();

  // One picture, square, red in the middle, the green the original had at its edge. The toast
  // comes at once, the details show the edited copy with the next snapshot: until then the row
  // is still the original's, and the viewer would open that (l6ofM2GU).
  await expect(detail.getByTestId('attachment')).toHaveCount(1);
  await expect
    .poll(() =>
      detail
        .getByRole('img', { name: 'tap.png' })
        .evaluate((img: HTMLImageElement) => img.naturalWidth / img.naturalHeight),
    )
    .toBeCloseTo(1, 1);
  await detail.getByRole('button', { name: 'Open tap.png' }).click();
  const edited = await shown(a, 'tap.png');
  expect([edited.width, edited.height]).toEqual([400, 400]);
  expect(edited.rgb[0]).toBeGreaterThan(200);
  expect(edited.rgb[1]).toBeLessThan(100);
  expect((await shown(a, 'tap.png', [0.05, 0.05])).rgb).toEqual([68, 170, 136]);
  await a.keyboard.press('Escape');
  await expect(a.locator('.pswp')).toHaveCount(0);

  // Undo: the original is back, as it was.
  await toast(a, 'Picture edited').getByRole('button', { name: 'Undo' }).click();
  await expect(detail.getByTestId('attachment')).toHaveCount(1);
  // (Its thumbnail turns back first: the viewer opened before would show the edited one.)
  await expect
    .poll(() =>
      detail
        .getByRole('img', { name: 'tap.png' })
        .evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]),
    )
    .toEqual([360, 240]);
  await detail.getByRole('button', { name: 'Open tap.png' }).click();
  const back = await shown(a, 'tap.png');
  expect([back.width, back.height, ...back.rgb]).toEqual([600, 400, 68, 170, 136]);
  await ctx.close();
});

// @feature:attachments.edit-picture
test('an edited picture saved offline, or still going up at a reload, takes its place afterwards (frQHQ9nA)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-picwait-${Date.now()}-${test.info().repeatEachIndex}`, (s) =>
    s.tasks(s.inbox, ['Tap']),
  );
  await tasks(a).filter({ hasText: 'Tap' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  const pictures = detail.getByRole('img', { name: 'tap.png' });
  await detail
    .getByTestId('attach-input')
    .setInputFiles({ name: 'tap.png', mimeType: 'image/png', buffer: await picture(a, 600, 400) });
  // (Its tile opens once it's up.)
  await expect(detail.getByRole('button', { name: 'Open tap.png' })).toBeVisible();
  const viewer = a.locator('.pswp');
  const editor = a.getByTestId('image-editor');
  /** Crops the picture to a square or draws on it, and saves, `offline` if asked */
  const edit = async (how: 'square' | 'draw', offline = false) => {
    await detail.getByRole('button', { name: 'Open tap.png' }).click();
    await viewer.getByRole('button', { name: 'Edit picture' }).click();
    if (how === 'draw') {
      await editor.getByRole('button', { name: 'Draw' }).click();
      await stroke(a);
    } else {
      await editor.getByRole('button', { name: 'Crop' }).click();
      await editor.getByRole('button', { name: 'Square' }).click();
    }
    // (The viewer and the editor are loaded by now: the service worker has them only later.)
    await ctx.setOffline(offline);
    await editor.getByTestId('image-editor-save').click();
    await expect(editor).toHaveCount(0);
  };
  /** The task's one picture: whether it's square, and drawn on in its middle */
  const looks = () =>
    pictures.evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      const [w, h] = [img.naturalWidth, img.naturalHeight];
      const g = new OffscreenCanvas(w, h).getContext('2d')!;
      g.drawImage(img, 0, 0);
      const [r, gr] = g.getImageData(w >> 1, h >> 1, 1, 1).data;
      return { square: w === h, drawn: r! > gr! };
    });

  await edit('square', true);
  await expect(toast(a, 'tap.png stays on this device')).toBeVisible();
  expect(await looks()).toEqual({ square: false, drawn: false });
  await ctx.setOffline(false);
  await expect.poll(looks).toEqual({ square: true, drawn: false });

  // The page goes away while the next edit is on its way: the server never gets that one.
  let sent = 0;
  await a.route('**/api/spaces/*/files/**', (r) =>
    r.request().method() === 'PUT' && ++sent === 1 ? undefined : r.fallback(),
  );
  const isPut = (r: Request) => r.method() === 'PUT' && r.url().includes('/files/');
  const going = a.waitForRequest(isPut);
  await edit('draw');
  await going;
  const cut = a.waitForEvent('requestfailed', isPut);
  const again = a.waitForResponse((r) => isPut(r.request()));
  await a.reload();
  await cut;
  // Kept here, it goes up from the start, after the app has opened and synced.
  await appOpened(a);
  expect((await again).ok()).toBe(true);
  await expect.poll(looks).toEqual({ square: true, drawn: true });
  await expect(pictures).toHaveCount(1);
  await ctx.close();
});

// @feature:attachments.edit-picture
test('phone: Edit from the viewer; Back with edits asks first, Discard keeps the picture as it was; no Edit for GIFs', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-picedit-phone-${Date.now()}-${test.info().repeatEachIndex}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await a.getByRole('button', { name: 'Add a task' }).click();
  await a.getByTestId('new-task-sheet').getByLabel('Title').fill('Photos');
  await a.getByTestId('new-task-sheet').getByLabel('Title').press('Enter');
  await expect(tasks(a).filter({ hasText: 'Photos' })).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Photos' }).getByTestId('task-title').click();
  const sheet = a.getByTestId('task-sheet');
  await expect(sheet.getByLabel('Title')).toHaveValue('Photos');
  // Two at once.
  await sheet.getByTestId('attach-input').setInputFiles([
    { name: 'one.png', mimeType: 'image/png', buffer: await picture(a, 800, 600) },
    { name: 'two.gif', mimeType: 'image/gif', buffer: await picture(a, 80, 60) },
  ]);
  await expect(sheet.getByRole('img', { name: 'one.png' })).toBeVisible();
  await expect(a.getByTestId('feedback-action')).toHaveCount(0);

  await sheet.getByRole('button', { name: 'Open one.png' }).click();
  const viewer = a.locator('.pswp');
  await expect(viewer.getByRole('img', { name: 'one.png' })).toBeInViewport();
  const button = await editButton(a);
  expect(button.bright).toBeGreaterThan(20);
  expect(button).toMatchObject({ right: true, beforeRemove: true });
  await viewer.getByRole('button', { name: 'Edit picture' }).click();
  const editor = a.getByTestId('image-editor');
  await expect(editor).toBeVisible();
  await expect(viewer).toHaveCount(0);
  await editor.getByRole('button', { name: 'Draw' }).click();
  await stroke(a);

  // Back asks first; the editor stays, and Back again (or Discard) closes it.
  await a.goBack();
  await expect(editor.getByRole('alertdialog')).toBeVisible();
  await editor.getByRole('button', { name: 'Keep editing' }).click();
  await expect(editor).toBeVisible();
  await a.goBack();
  await editor.getByRole('button', { name: 'Discard' }).click();
  await expect(editor).toHaveCount(0);
  // The sheet is still open, the picture as it was.
  await expect(sheet.getByLabel('Title')).toHaveValue('Photos');
  await sheet.getByRole('button', { name: 'Open one.png' }).click();
  const same = await shown(a, 'one.png');
  expect([same.width, same.height, ...same.rgb]).toEqual([800, 600, 68, 170, 136]);

  // The GIF next to it: no Edit (it would lose its motion).
  await expect(viewer.getByRole('button', { name: 'Edit picture' })).toBeVisible();
  await a.keyboard.press('ArrowRight');
  await expect(viewer.locator('.pswp__counter')).toHaveText('2 / 2');
  await expect(viewer.getByRole('button', { name: 'Edit picture' })).toBeHidden();
  await ctx.close();
});

// @feature:attachments.edit-picture
test('a picture in my comment: Edit from the viewer, the edited copy takes its place in the comment, Undo brings the original back', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-picedit-comment-${Date.now()}-${test.info().repeatEachIndex}`, (s) =>
    s.tasks(s.inbox, ['Look']),
  );
  await tasks(a).filter({ hasText: 'Look' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await fromMore(a, 'add-comment');
  const bar = detail.getByTestId('comment-bar');
  await bar
    .getByTestId('comment-attach-input')
    .setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: await picture(a, 600, 400) });
  await bar.getByLabel('Add a comment').fill('See this');
  await bar.getByRole('button', { name: 'Send comment' }).click();
  const comment = detail.getByTestId('comments').getByTestId('comment');
  await expect(comment.getByRole('img', { name: 'shot.png' })).toBeVisible();

  await comment.getByRole('button', { name: 'Open shot.png' }).click();
  const viewer = a.locator('.pswp');
  await expect(viewer.getByRole('img', { name: 'shot.png' })).toBeInViewport();
  const button = await editButton(a);
  expect(button.bright).toBeGreaterThan(20);
  expect(button.right).toBe(true);
  await viewer.getByRole('button', { name: 'Edit picture' }).click();
  const editor = a.getByTestId('image-editor');
  await expect(editor).toBeVisible();
  await editor.getByRole('button', { name: 'Crop' }).click();
  await editor.getByRole('button', { name: 'Square' }).click();
  await editor.getByTestId('image-editor-save').click();
  await expect(editor).toHaveCount(0);
  await expect(toast(a, 'Picture edited')).toBeVisible();

  // Still one picture in the comment, now square; the text as it was; none went to the task.
  await expect(comment.getByTestId('attachment')).toHaveCount(1);
  await expect
    .poll(() =>
      comment
        .getByRole('img', { name: 'shot.png' })
        .evaluate((img: HTMLImageElement) => img.naturalWidth / img.naturalHeight),
    )
    .toBeCloseTo(1, 1);
  await expect(comment.getByTestId('comment-body')).toContainText('See this');
  await expect(detail.getByTestId('attachment')).toHaveCount(1);
  await comment.getByRole('button', { name: 'Open shot.png' }).click();
  const edited = await shown(a, 'shot.png');
  expect([edited.width, edited.height]).toEqual([400, 400]);
  await a.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);

  await toast(a, 'Picture edited').getByRole('button', { name: 'Undo' }).click();
  await expect
    .poll(() =>
      comment
        .getByRole('img', { name: 'shot.png' })
        .evaluate((img: HTMLImageElement) => img.naturalWidth / img.naturalHeight),
    )
    .toBeCloseTo(1.5, 1);
  await expect(comment.getByTestId('attachment')).toHaveCount(1);
  await ctx.close();
});

// @feature:attachments.edit-picture
test('blur leaves no text to read in the saved picture, however far zoomed in, on a see-through one too', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-picedit-blur-${Date.now()}-${test.info().repeatEachIndex}`, (s) =>
    s.tasks(s.inbox, ['Zoom 1', 'Zoom 3', 'Zoom 8']),
  );
  const detail = a.getByTestId('task-detail');
  // Black digits on nothing, in the middle, as in a screenshot with its ground cut away.
  const digits = await a.evaluate(async () => {
    const canvas = new OffscreenCanvas(800, 600);
    const g = canvas.getContext('2d')!;
    g.font = '28px sans-serif';
    g.textAlign = 'center';
    for (let y = 40; y < 600; y += 34) g.fillText('4711 0815 2389 5560 9174', 400, y);
    const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
    return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
  });
  const viewer = a.locator('.pswp');
  const editor = a.getByTestId('image-editor');

  /** What the shown picture has where it differs from the original: how wide, and its narrowest patch of one colour (not at the edges, which are cut). */
  const blurred = () =>
    viewer.getByRole('img', { name: 'sign.png' }).evaluate(async (img: HTMLImageElement, b64) => {
      await img.decode();
      const pixels = (from: CanvasImageSource) => {
        const g = new OffscreenCanvas(800, 600).getContext('2d')!;
        g.drawImage(from, 0, 0);
        return g.getImageData(0, 0, 800, 600).data;
      };
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const before = pixels(await createImageBitmap(new Blob([bytes])));
      const now = pixels(img);
      const alpha = (x: number, y: number) => now[(y * 800 + x) * 4 + 3]!;
      let [l, t, r, b] = [800, 600, -1, -1];
      for (let y = 0; y < 600; y++)
        for (let x = 0; x < 800; x++)
          if (Math.abs(alpha(x, y) - before[(y * 800 + x) * 4 + 3]!) > 8)
            [l, t, r, b] = [Math.min(l, x), Math.min(t, y), Math.max(r, x), Math.max(b, y)];
      let narrowest = 800;
      const run = (from: number, to: number, at: (i: number) => number) => {
        const cuts: number[] = [];
        for (let i = from + 1; i <= to; i++) if (Math.abs(at(i) - at(i - 1)) > 2) cuts.push(i);
        for (let i = 1; i < cuts.length; i++)
          narrowest = Math.min(narrowest, cuts[i]! - cuts[i - 1]!);
      };
      for (let y = t; y <= b; y++) run(l, r, (x) => alpha(x, y));
      for (let x = l; x <= r; x++) run(t, b, (y) => alpha(x, y));
      return { width: r - l + 1, narrowest };
    }, digits);

  for (const zoom of [1, 3, 8]) {
    await tasks(a)
      .filter({ hasText: `Zoom ${zoom}` })
      .getByTestId('task-title')
      .click();
    await detail.getByTestId('attach-input').setInputFiles({
      name: 'sign.png',
      mimeType: 'image/png',
      buffer: Buffer.from(digits, 'base64'),
    });
    await detail.getByRole('button', { name: 'Open sign.png' }).click();
    await viewer.getByRole('button', { name: 'Edit picture' }).click();
    await editor.getByRole('button', { name: 'Draw' }).click();
    await editor.getByRole('button', { name: 'Blur' }).click();
    const box = (await a.getByTestId('image-editor-canvas').boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await a.mouse.move(x, y);
    if (zoom > 1) await a.mouse.wheel(0, -400 * Math.log(zoom));
    await a.mouse.move(x - 80, y - 40);
    await a.mouse.down();
    await a.mouse.move(x + 80, y + 40, { steps: 8 });
    await a.mouse.up();
    await editor.getByTestId('image-editor-save').click();
    await expect(toast(a, 'Picture edited')).toBeVisible({ timeout: 10_000 });

    // The row shows the edited copy a moment after the toast.
    await expect(async () => {
      if (await viewer.count()) await a.keyboard.press('Escape');
      await expect(viewer).toHaveCount(0);
      await detail.getByRole('button', { name: 'Open sign.png' }).click();
      expect((await blurred()).width, `zoomed in ${zoom} times`).toBeGreaterThan(8);
    }).toPass();
    // A digit is about 16 wide and its strokes 3: patches this big show neither.
    expect((await blurred()).narrowest, `zoomed in ${zoom} times`).toBeGreaterThanOrEqual(10);
    await a.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
  }
  await ctx.close();
});

// @feature:attachments.edit-picture
test('Save closes the editor at once, the picture is encoded behind it (mtklRd0X)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  // Encoding a phone photo takes seconds: here 3 s for any picture. Before, the editor stayed
  // open (Save greyed) until it was done.
  await a.addInitScript(() => {
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (cb, ...rest) {
      toBlob.call(this, (b) => setTimeout(() => cb(b), 3000), ...rest);
    };
  });
  await setUp(a, `e2e-picedit-save-${Date.now()}-${test.info().repeatEachIndex}`, (s) =>
    s.tasks(s.inbox, ['Snap']),
  );
  await tasks(a).filter({ hasText: 'Snap' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await detail
    .getByTestId('attach-input')
    .setInputFiles({ name: 'snap.png', mimeType: 'image/png', buffer: await picture(a, 600, 400) });
  await detail.getByRole('button', { name: 'Open snap.png' }).click();
  await a.locator('.pswp').getByRole('button', { name: 'Edit picture' }).click();
  const editor = a.getByTestId('image-editor');
  await editor.getByRole('button', { name: 'Crop' }).click();
  await editor.getByRole('button', { name: 'Square' }).click();
  await editor.getByTestId('image-editor-save').click();
  await expect(editor).toHaveCount(0, { timeout: 1000 });
  await expect(a.locator('.pswp')).toHaveCount(0);
  await expect(toast(a, 'Picture edited')).toBeVisible({ timeout: 10_000 });
  await expect
    .poll(() =>
      detail
        .getByRole('img', { name: 'snap.png' })
        .evaluate((img: HTMLImageElement) => img.naturalWidth / img.naturalHeight),
    )
    .toBeCloseTo(1, 1);
  await ctx.close();
});

// @feature:attachments.edit-picture
test('a new task in place: its picture previews, opens and edits as an added task does, and is added edited; Undo swaps back first (kd9MZyzq)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-picedit-draft-${Date.now()}-${test.info().repeatEachIndex}`, (s) =>
    s.tasks(s.inbox, ['Anchor']),
  );
  await tasks(a).filter({ hasText: 'Anchor' }).getByTestId('task-title').hover();
  await a.keyboard.press('t');
  const card = a.getByTestId('new-task-card');
  await card.getByLabel('Title').fill('Receipt');
  await card
    .getByTestId('draft-attach-input')
    .setInputFiles({ name: 'tap.png', mimeType: 'image/png', buffer: await picture(a, 600, 400) });
  // A thumbnail, as an added task has (before: a chip with its name).
  const thumb = card.getByRole('img', { name: 'tap.png' });
  const ratio = () =>
    thumb.evaluate((img: HTMLImageElement) => img.naturalWidth / img.naturalHeight);
  await expect.poll(ratio).toBeCloseTo(1.5, 1);

  // The viewer with Edit; crop square, saved.
  await card.getByRole('button', { name: 'Open tap.png' }).click();
  const viewer = a.locator('.pswp');
  await expect(viewer.getByRole('img', { name: 'tap.png' })).toBeInViewport();
  const button = await editButton(a);
  expect(button.bright).toBeGreaterThan(20);
  expect(button).toMatchObject({ right: true, beforeRemove: true });
  await viewer.getByRole('button', { name: 'Edit picture' }).click();
  const editor = a.getByTestId('image-editor');
  await editor.getByRole('button', { name: 'Crop' }).click();
  await editor.getByRole('button', { name: 'Square' }).click();
  await editor.getByTestId('image-editor-save').click();
  await expect(editor).toHaveCount(0);
  // Encoded behind the closed editor (mtklRd0X): the toast says it's done, on a busy runner after
  // more than an expect's 5 s.
  await expect(toast(a, 'Picture edited')).toBeVisible({ timeout: 10_000 });
  // Still the card being written, with one picture, now square.
  await expect(card.getByLabel('Title')).toHaveValue('Receipt');
  await expect(card.getByTestId('attachment')).toHaveCount(1);
  await expect.poll(ratio).toBeCloseTo(1, 1);

  // Undo: the original again; edited once more, and that one is added.
  await toast(a, 'Picture edited').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(ratio).toBeCloseTo(1.5, 1);
  await card.getByRole('button', { name: 'Open tap.png' }).click();
  await viewer.getByRole('button', { name: 'Edit picture' }).click();
  await editor.getByRole('button', { name: 'Crop' }).click();
  await editor.getByRole('button', { name: 'Square' }).click();
  await editor.getByTestId('image-editor-save').click();
  await expect(editor).toHaveCount(0);
  // As above: not before its toast (before: the ratio polled 5 s from Save, q5IEtoQs).
  await expect(toast(a, 'Picture edited')).toBeVisible({ timeout: 10_000 });
  await expect.poll(ratio).toBeCloseTo(1, 1);
  await card.getByLabel('Title').click({ position: { x: 6, y: 8 } });
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);

  await tasks(a).filter({ hasText: 'Receipt' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  // Shown once it's uploaded (the row says "Uploading" meanwhile).
  await expect(detail.getByTestId('attachment')).toHaveCount(1, { timeout: 10_000 });
  await detail.getByRole('button', { name: 'Open tap.png' }).click();
  const added = await shown(a, 'tap.png');
  expect([added.width, added.height]).toEqual([400, 400]);
  await ctx.close();
});
