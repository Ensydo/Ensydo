import { expect, type Locator, type Page } from '@playwright/test';
import {
  test,
  fromMore,
  saved,
  setUp,
  tasks,
  toast,
  newList,
  addTask,
  downloadText,
  syncNow,
  signedInOnly,
  unlock,
} from './helpers';

// @feature:attachments.add @feature:attachments.download-share @feature:attachments.remove
test('attachments: attach, see, download, remove with Undo, drop, move along to another list', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-files-${Date.now()}`);
  await newList(a);
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Other');
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await a.getByTestId('list').filter({ hasText: 'Inbox' }).click();
  await addTask(a, 'Receipt');
  await tasks(a).filter({ hasText: 'Receipt' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');

  // Big enough to zoom into.
  const png = Buffer.from(
    await a.evaluate(async () => {
      const canvas = new OffscreenCanvas(2400, 1600);
      const g = canvas.getContext('2d')!;
      g.fillStyle = '#4a8';
      g.fillRect(0, 0, 2400, 1600);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
    }),
    'base64',
  );
  const notes = Buffer.from('Paid in cash.\n'.repeat(5000));
  await expect(detail.getByTestId('attach-input')).toHaveCount(1);
  await detail.getByTestId('attach-input').setInputFiles([
    { name: 'photo.png', mimeType: 'image/png', buffer: png },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: notes },
  ]);
  const items = detail.getByTestId('attachment');
  await expect(items).toHaveCount(2);
  // The picture is shown as a thumbnail made on this device; full size in the viewer. (Just
  // attached, it shows from its own bytes until the thumbnail is made and takes their place,
  // hb4sVXgG: read once, it was 2400, or 0 mid-swap, on a busy runner; 7uZQ9v7e.)
  const thumb = detail.getByRole('img', { name: 'photo.png' });
  await expect(thumb).toBeVisible();
  await expect
    .poll(() => thumb.evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : 0)), {
      timeout: 15_000,
    })
    .toBe(360);
  // Full screen, zoomable, with Download; Escape closes only the viewer.
  await detail.getByRole('button', { name: 'Open photo.png' }).click();
  const viewer = a.locator('.pswp');
  await expect(viewer.getByRole('img', { name: 'photo.png' })).toBeVisible();
  expect(
    await viewer
      .getByRole('img', { name: 'photo.png' })
      .evaluate((img: HTMLImageElement) => img.naturalWidth),
  ).toBe(2400);
  // Zoom's icon is a + until zoomed in, then a − (bekZmSxz: the app's line icons); with a mouse
  // the actions are at the top, without names.
  // (A straight line has no width: Playwright never calls it visible, so its display.)
  const plusBar = viewer.locator('.pswp__button--zoom .pswp__zoom-icn-bar-v');
  await expect(plusBar).not.toHaveCSS('display', 'none');
  await expect(viewer.locator('.pswp__action-label')).toHaveCount(0);
  await viewer.getByRole('button', { name: 'Zoom' }).click();
  await expect(viewer).toHaveClass(/pswp--zoomed-in/);
  await expect(plusBar).toHaveCSS('display', 'none');
  const [pic] = await Promise.all([
    a.waitForEvent('download'),
    viewer.getByRole('button', { name: 'Download' }).click(),
  ]);
  expect(pic.suggestedFilename()).toBe('photo.png');
  await a.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(detail).toBeVisible();
  // A text file opens as text (vTZ504EZ); its Download saves it, decrypted to what was attached.
  await detail.getByRole('button', { name: 'Open notes.txt' }).click();
  await expect(a.getByTestId('viewer-text')).toContainText('Paid in cash.');
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('file-viewer')).toHaveCount(0);
  await expect(detail).toBeVisible();
  const file = await downloadText(a, detail, 'notes.txt');
  expect(file.suggestedFilename()).toBe('notes.txt');
  // The app says so too (8rpuqrLN), besides the browser's own download bar.
  await expect(toast(a, 'Downloaded: notes.txt')).toBeVisible();
  const { readFile } = await import('node:fs/promises');
  expect((await readFile((await file.path())!)).equals(notes)).toBe(true);

  // Removing it can be undone.
  await items
    .filter({ hasText: 'notes.txt' })
    .getByRole('button', { name: 'Remove attachment' })
    .click();
  await expect(items).toHaveCount(1);
  await toast(a, 'Attachment removed').getByRole('button', { name: 'Undo' }).click();
  await expect(items).toHaveCount(2);

  // Files dropped onto the details are attached too.
  await detail.evaluate((el) => {
    const dt = new DataTransfer();
    dt.items.add(new File(['dropped'], 'dropped.txt', { type: 'text/plain' }));
    el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true }));
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true }));
  });
  await expect(items).toHaveCount(3);

  // After a reload they're still there (from the server, or this device's copy).
  await a.reload();
  await expect(detail.getByRole('img', { name: 'photo.png' })).toBeVisible();

  // Moving the task takes its files along.
  const was = await tasks(a).filter({ hasText: 'Receipt' }).getAttribute('data-task-id');
  // The move copies the files on the server (held here), then stores its copy (a new ID): closed
  // in between, the task is still whole in its old list (mpSMH99I).
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  const copies = (url: URL) => /\/files\/[^/]+\/copy$/.test(url.pathname);
  const copying = a.waitForRequest((r) => r.method() === 'POST' && copies(new URL(r.url())));
  await a.route(copies, async (route) => {
    if (route.request().method() === 'POST') await held;
    await route.fallback();
  });
  await detail.getByTestId('detail-more').click();
  await a.getByTestId('more-move').click();
  await a.getByRole('menuitem', { name: 'Other' }).click();
  await copying;
  // Meanwhile it's shown moved: gone from the Inbox, and once in the other list (UKCrFhhR: twice
  // for as long as the files took).
  await expect(tasks(a).filter({ hasText: 'Receipt' })).toHaveCount(0);
  await a.getByTestId('list').filter({ hasText: 'Other' }).click();
  await expect(tasks(a).filter({ hasText: 'Receipt' })).toHaveCount(1);
  await expect(tasks(a).filter({ hasText: 'Receipt' })).toHaveAttribute('data-task-id', was!);
  release();
  await a.unroute(copies);
  // Then as its copy, still once.
  await expect(tasks(a).filter({ hasText: 'Receipt' })).not.toHaveAttribute('data-task-id', was!);
  await expect(tasks(a).filter({ hasText: 'Receipt' })).toHaveCount(1);
  await tasks(a).filter({ hasText: 'Receipt' }).getByTestId('task-title').click();
  await expect(detail.getByTestId('attachment')).toHaveCount(3);
  await expect(detail.getByRole('img', { name: 'photo.png' })).toBeVisible();
  const moved = await downloadText(a, detail, 'notes.txt');
  expect((await readFile((await moved.path())!)).equals(notes)).toBe(true);
  // Rows mark a task with files; how many is in the mark's label.
  await a.keyboard.press('Escape');
  await expect(
    tasks(a).filter({ hasText: 'Receipt' }).getByTestId('attachment-count'),
  ).toHaveAccessibleName(/3/);

  // Comments can carry files too: picked or pasted into the field, sent with the text.
  await tasks(a).filter({ hasText: 'Receipt' }).getByTestId('task-title').click();
  await fromMore(a, 'add-comment');
  const comments = detail.getByTestId('comments');
  await detail.getByTestId('comment-bar').getByTestId('comment-attach-input').setInputFiles({
    name: 'scan.png',
    mimeType: 'image/png',
    buffer: png,
  });
  await detail
    .getByTestId('comment-bar')
    .getByLabel('Add a comment')
    .evaluate((el) => {
      const dt = new DataTransfer();
      dt.items.add(new File(['pasted'], 'pasted.txt', { type: 'text/plain' }));
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
    });
  await expect(detail.getByTestId('comment-bar').getByTestId('comment-file')).toHaveCount(2);
  // A pasted file went to the comment, not the task.
  await expect(detail.getByTestId('attachment')).toHaveCount(3);
  // So does one dropped anywhere on the details while the comment is written (DALDjTS1).
  await detail
    .getByTestId('attachment')
    .first()
    .evaluate((el) => {
      const dt = new DataTransfer();
      dt.items.add(new File(['dropped'], 'dropped-too.txt', { type: 'text/plain' }));
      el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true }));
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true }));
    });
  await expect(detail.getByTestId('comment-bar').getByTestId('comment-file')).toHaveCount(3);
  await expect(detail.getByTestId('attachment')).toHaveCount(3);
  await detail
    .getByTestId('comment-bar')
    .getByTestId('comment-file')
    .filter({ hasText: 'dropped-too.txt' })
    .getByRole('button', { name: 'Remove attachment' })
    .click();
  await expect(detail.getByTestId('comment-bar').getByTestId('comment-file')).toHaveCount(2);
  // A picked picture opens in the viewer before it's sent; Escape closes only the viewer.
  await detail.getByTestId('comment-bar').getByRole('button', { name: 'Open scan.png' }).click();
  await expect(viewer.getByRole('img', { name: 'scan.png' })).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(detail.getByTestId('comment-bar').getByTestId('comment-file')).toHaveCount(2);
  await detail.getByTestId('comment-bar').getByLabel('Add a comment').fill('Scanned it');
  await detail.getByTestId('comment-bar').getByRole('button', { name: 'Send comment' }).click();
  const comment = comments.getByTestId('comment');
  await expect(comment.getByTestId('comment-body')).toHaveText('Scanned it');
  await expect(comment.getByRole('img', { name: 'scan.png' })).toBeVisible();
  await expect(comment.getByTestId('attachment')).toHaveCount(2);
  await expect(detail.getByTestId('comment-bar').getByTestId('comment-file')).toHaveCount(0);

  // Moving the task takes the comment's files along as well.
  await detail.getByTestId('detail-more').click();
  await a.getByTestId('more-move').click();
  await a.getByRole('menuitem', { name: 'Inbox' }).click();
  await a.getByTestId('list').filter({ hasText: 'Inbox' }).click();
  await tasks(a).filter({ hasText: 'Receipt' }).getByTestId('task-title').click();
  await expect(comment.getByRole('img', { name: 'scan.png' })).toBeVisible();
  const pasted = await downloadText(a, comment, 'pasted.txt');
  expect((await readFile((await pasted.path())!)).toString()).toBe('pasted');
  await ctx.close();
});

// @feature:attachments.viewer
test('phone: pictures open full screen, pinch to zoom, swipe down to close, the sheet stays', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-viewer-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await a.getByRole('button', { name: 'Add a task' }).click();
  await a.getByTestId('new-task-sheet').getByLabel('Title').fill('Photos');
  await a.getByTestId('new-task-sheet').getByLabel('Title').press('Enter');
  await expect(tasks(a).filter({ hasText: 'Photos' })).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: string, points: { x: number; y: number }[] = []) =>
    cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: points });
  const box = (await tasks(a)
    .filter({ hasText: 'Photos' })
    .getByTestId('task-title')
    .boundingBox())!;
  await touch('touchStart', [{ x: box.x + 10, y: box.y + 5 }]);
  await touch('touchEnd');
  const sheet = a.getByTestId('task-sheet');
  await expect(sheet.getByLabel('Title')).toHaveValue('Photos');

  const png = Buffer.from(
    await a.evaluate(async () => {
      const canvas = new OffscreenCanvas(1600, 1200);
      const g = canvas.getContext('2d')!;
      g.fillStyle = '#48a';
      g.fillRect(0, 0, 1600, 1200);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
    }),
    'base64',
  );
  await sheet.getByTestId('attach-input').setInputFiles([
    { name: 'one.png', mimeType: 'image/png', buffer: png },
    { name: 'two.png', mimeType: 'image/png', buffer: png },
  ]);
  // Both up (a picture on its way shows at once, hb4sVXgG, but joins the viewer once attached)
  await expect(sheet.getByTestId('attachment')).toHaveCount(2);
  await expect(sheet.getByRole('img', { name: 'one.png' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Open one.png' }).tap();
  const viewer = a.locator('.pswp');
  await expect(viewer.getByRole('img', { name: 'one.png' })).toBeInViewport();
  await expect(viewer.locator('.pswp__counter')).toHaveText('1 / 2');

  // Two fingers apart: zoomed in.
  const pinch = async (from: number, to: number) => {
    const step = (d: number) => [
      { x: 195 - d, y: 400, id: 1 },
      { x: 195 + d, y: 400, id: 2 },
    ];
    await touch('touchStart', step(from));
    for (let i = 1; i <= 10; i++) {
      await touch('touchMove', step(from + ((to - from) * i) / 10));
      await a.waitForTimeout(16);
    }
    await touch('touchEnd');
  };
  await pinch(30, 150);
  await expect(viewer).toHaveClass(/pswp--zoomed-in/);
  await pinch(150, 20);
  await expect(viewer).not.toHaveClass(/pswp--zoomed-in/);

  // A swipe to the side shows the next one; one down closes, and the sheet is still there.
  const swipe = async (dx: number, dy: number) => {
    await touch('touchStart', [{ x: 195, y: 400 }]);
    for (let i = 1; i <= 10; i++) {
      await touch('touchMove', [{ x: 195 + (dx * i) / 10, y: 400 + (dy * i) / 10 }]);
      await a.waitForTimeout(16);
    }
    await touch('touchEnd');
  };
  await swipe(-250, 0);
  await expect(viewer.locator('.pswp__counter')).toHaveText('2 / 2');
  await swipe(0, 300);
  await expect(viewer).toHaveCount(0);
  await expect(sheet.getByLabel('Title')).toHaveValue('Photos');

  // Back closes the viewer, and only it; the next Back closes the sheet (no entry left behind).
  // (Without motion the viewer is gone at once, and Chromium makes no click of a tap right after
  // the swipe's fling: tapped again then, as a person would.)
  await expect(async () => {
    if (!(await viewer.count())) await sheet.getByRole('button', { name: 'Open one.png' }).tap();
    await expect(viewer.locator('.pswp__counter')).toHaveText('1 / 2', { timeout: 1000 });
  }).toPass();
  // Right away, while it's still fading in.
  await a.goBack();
  await expect(viewer).toHaveCount(0);
  await expect(sheet.getByLabel('Title')).toHaveValue('Photos');
  await a.goBack();
  await expect(sheet).toBeHidden();
  await ctx.close();
});

// @feature:attachments.add
test('a new task in place takes files like any task: pasted, dropped or picked, attached once added', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-draft-files-${Date.now()}`, (s) => s.tasks(s.inbox, ['Anchor']));
  // N over a task writes a new one in place.
  await tasks(a).filter({ hasText: 'Anchor' }).getByTestId('task-title').hover();
  await a.keyboard.press('t');
  const card = a.getByTestId('new-task-card');
  await card.getByLabel('Title').fill('Invoice');
  await card
    .getByTestId('draft-attach-input')
    .setInputFiles([{ name: 'invoice.txt', mimeType: 'text/plain', buffer: Buffer.from('Paid.') }]);
  // Pasted into the description, a file goes with the task too.
  await card.getByLabel('Description').click();
  await a.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['Hello'], 'pasted.txt', { type: 'text/plain' }));
    document
      .querySelector('[data-testid=new-task-card] [contenteditable=true]')!
      .dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
  });
  // Shown as an added task's are (kd9MZyzq).
  await expect(card.getByTestId('attachment')).toHaveText([/invoice\.txt/, /pasted\.txt/]);
  // Taken off again.
  await card.getByTestId('attachment').nth(1).hover();
  await card.getByTestId('attachment').nth(1).getByRole('button', { name: 'Remove' }).click();
  await expect(card.getByTestId('attachment')).toHaveText([/invoice\.txt/]);
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Invoice' }).getByTestId('task-title').click();
  await expect(a.getByTestId('task-detail').getByTestId('attachment')).toHaveText([/invoice\.txt/]);
  await ctx.close();
});

// @feature:attachments.add
test("a new task's file that isn't up yet goes up after the page was opened again (zrVb0iBW)", async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-waiting-file-${Date.now()}`, (s) => s.tasks(s.inbox, ['Anchor']));
  const upload = /\/api\/spaces\/[^/]+\/files\//;
  await ctx.route(upload, (r) => r.abort('internetdisconnected'));
  await tasks(a).filter({ hasText: 'Anchor' }).getByTestId('task-title').hover();
  await a.keyboard.press('t');
  const card = a.getByTestId('new-task-card');
  await card.getByLabel('Title').fill('Invoice');
  await card
    .getByTestId('draft-attach-input')
    .setInputFiles([{ name: 'invoice.txt', mimeType: 'text/plain', buffer: Buffer.from('Paid.') }]);
  await expect(card.getByTestId('attachment')).toHaveText([/invoice\.txt/]);
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  await saved(a);
  await syncNow(a);

  await ctx.unroute(upload);
  await a.reload();
  await tasks(a).filter({ hasText: 'Invoice' }).getByTestId('task-title').click();
  await expect(a.getByTestId('task-detail').getByTestId('attachment')).toHaveText([/invoice\.txt/]);
  await ctx.close();
});

// @feature:attachments.upload-progress
test('uploads show how far they are, for the task and for a comment', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-progress-${Date.now()}`, (s) => s.tasks(s.inbox, ['Slow upload']));
  await tasks(a).filter({ hasText: 'Slow upload' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  // A slow connection: about 4 s for 1 MB.
  const cdp = await ctx.newCDPSession(a);
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: 256 * 1024,
  });
  const big = Buffer.alloc(1024 * 1024, 7);
  await detail.getByTestId('attach-input').setInputFiles({
    name: 'big.bin',
    mimeType: 'application/octet-stream',
    buffer: big,
  });
  const bar = detail.getByTestId('attachment-uploading').getByRole('progressbar');
  await expect(bar).toBeVisible();
  await expect
    .poll(async () => Number(await bar.getAttribute('aria-valuenow')), { timeout: 10_000 })
    .toBeGreaterThan(0);
  expect(Number(await bar.getAttribute('aria-valuenow'))).toBeLessThan(100);
  await expect(detail.getByTestId('attachment')).toHaveCount(1, { timeout: 15_000 });
  await expect(detail.getByTestId('attachment-uploading')).toHaveCount(0);

  await fromMore(a, 'add-comment');
  const comments = detail.getByTestId('comments');
  await detail.getByTestId('comment-bar').getByTestId('comment-attach-input').setInputFiles({
    name: 'big2.bin',
    mimeType: 'application/octet-stream',
    buffer: big,
  });
  await detail.getByTestId('comment-bar').getByRole('button', { name: 'Send comment' }).click();
  const commentBar = detail
    .getByTestId('comment-bar')
    .getByRole('progressbar', { name: 'Uploading files' });
  await expect
    .poll(async () => Number(await commentBar.getAttribute('aria-valuenow')), { timeout: 10_000 })
    .toBeGreaterThan(0);
  await expect(comments.getByTestId('comment').getByTestId('attachment')).toHaveCount(1, {
    timeout: 15_000,
  });
  await expect(commentBar).toHaveCount(0);
  await ctx.close();
});

// wfgdxuBA: once the files were up, the comment field was emptied for whichever task was open by then:
// its draft was lost, and the sent text came back as a draft on the task it was sent on.
// @feature:comments.draft @feature:attachments.upload-progress
test("a comment's files still uploading while another task is opened leave that task's draft alone", async ({
  page: a,
}) => {
  await setUp(a, `e2e-comment-files-switch-${Date.now()}`, (s) =>
    s.tasks(s.inbox, ['Sent here', 'Written there']),
  );
  const detail = a.getByTestId('task-detail');
  const input = detail.getByRole('textbox', { name: 'Add a comment' });
  const open = async (title: string) => {
    await tasks(a).filter({ hasText: title }).getByTestId('task-title').click();
    await expect(detail.getByLabel('Title', { exact: true })).toHaveValue(title);
  };
  // The upload held until let go.
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await a.route('**/api/spaces/*/files/*', async (route) => {
    if (route.request().method() === 'PUT') await held;
    await route.fallback();
  });

  await open('Sent here');
  await fromMore(a, 'add-comment');
  await detail.getByTestId('comment-attach-input').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('notes'),
  });
  await input.fill('With a file');
  await detail.getByRole('button', { name: 'Send comment' }).click();
  await expect(detail.getByRole('progressbar', { name: 'Uploading files' })).toBeVisible();

  await open('Written there');
  await fromMore(a, 'add-comment');
  await input.fill('Half a thought');
  release();

  await open('Sent here');
  await expect(detail.getByTestId('comment').getByTestId('attachment')).toHaveCount(1);
  await expect(input).toHaveCount(0);
  await open('Written there');
  await expect(input).toHaveText('Half a thought');
});

// wfgdxuBA: the field had its text again, once sent, and nothing emptied it: it could be sent twice.
// @feature:comments.draft @feature:attachments.upload-progress
test("a comment whose files are up only once its task was closed and opened again isn't in the field any more (wfgdxuBA)", async ({
  page: a,
}) => {
  await setUp(a, `e2e-comment-files-reopen-${Date.now()}`, (s) => s.tasks(s.inbox, ['Sent here']));
  const detail = a.getByTestId('task-detail');
  const input = detail.getByRole('textbox', { name: 'Add a comment' });
  // The upload held until let go.
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await a.route('**/api/spaces/*/files/*', async (route) => {
    if (route.request().method() === 'PUT') await held;
    await route.fallback();
  });

  await tasks(a).getByTestId('task-title').click();
  await fromMore(a, 'add-comment');
  await detail.getByTestId('comment-attach-input').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('notes'),
  });
  await input.fill('With a file');
  await detail.getByRole('button', { name: 'Send comment' }).click();
  await expect(detail.getByRole('progressbar', { name: 'Uploading files' })).toBeVisible();
  await detail.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(detail).toHaveCount(0);

  // Not up yet: its text is still there, as the upload can fail.
  await tasks(a).getByTestId('task-title').click();
  await expect(input).toHaveText('With a file');
  release();
  await expect(detail.getByTestId('comment').getByTestId('attachment')).toHaveCount(1);
  await expect(input).toHaveCount(0);
});

// wfgdxuBA: emptying the field deleted whatever draft was kept, also a longer one from another tab.
// @feature:comments.draft @feature:attachments.upload-progress
test('a comment sent with files leaves what another tab added to its text meanwhile (wfgdxuBA)', async ({
  page: a,
}) => {
  await setUp(a, `e2e-comment-files-tabs-${Date.now()}`, (s) => s.tasks(s.inbox, ['Sent here']));
  const field = (page: Page) =>
    page.getByTestId('task-detail').getByRole('textbox', { name: 'Add a comment' });
  // The upload held until let go.
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await a.route('**/api/spaces/*/files/*', async (route) => {
    if (route.request().method() === 'PUT') await held;
    await route.fallback();
  });

  await tasks(a).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await fromMore(a, 'add-comment');
  await detail.getByTestId('comment-attach-input').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('notes'),
  });
  await field(a).fill('With a file');
  await detail.getByRole('button', { name: 'Send comment' }).click();
  await expect(detail.getByRole('progressbar', { name: 'Uploading files' })).toBeVisible();

  const b = await a.context().newPage();
  await b.goto(a.url());
  await expect(field(b)).toHaveText('With a file');
  await field(b).fill('With a file, and more');
  // Kept once it's there after a reload.
  await b.reload();
  await expect(field(b)).toHaveText('With a file, and more');

  release();
  await expect(detail.getByTestId('comment').getByTestId('attachment')).toHaveCount(1);
  await expect(field(a)).toHaveText('');
  await b.reload();
  await expect(b.getByTestId('task-detail').getByTestId('comment')).toHaveCount(1);
  await expect(field(b)).toHaveText('With a file, and more');
});

// @feature:comments.draft @feature:attachments.upload-progress
test("what's added to a comment field while files sent from it upload stays (wfgdxuBA)", async ({
  page: a,
}) => {
  await setUp(a, `e2e-comment-files-more-${Date.now()}`, (s) => s.tasks(s.inbox, ['Sent here']));
  const detail = a.getByTestId('task-detail');
  const input = detail.getByRole('textbox', { name: 'Add a comment' });
  const pick = (name: string) =>
    detail
      .getByTestId('comment-attach-input')
      .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(name) });
  // The upload held until let go.
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await a.route('**/api/spaces/*/files/*', async (route) => {
    if (route.request().method() === 'PUT') await held;
    await route.fallback();
  });

  await tasks(a).getByTestId('task-title').click();
  await fromMore(a, 'add-comment');
  await pick('first.txt');
  await input.fill('With a file');
  await detail.getByRole('button', { name: 'Send comment' }).click();
  await expect(detail.getByRole('progressbar', { name: 'Uploading files' })).toBeVisible();
  await input.fill('And another thing');
  await pick('second.txt');
  await expect(detail.getByTestId('comment-file')).toHaveCount(2);
  release();

  await expect(detail.getByTestId('comment').getByTestId('attachment')).toHaveCount(1);
  await expect(detail.getByTestId('comment-file')).toHaveCount(1);
  await expect(detail.getByTestId('comment-file')).toContainText('second');
  await expect(input).toHaveText('And another thing');
});

// hb4sVXgG: a picture showed only once it was up, and then downloaded back for its thumbnail
// (seconds on a phone's network after a share): it shows from its own bytes at once, and stays.
// @feature:attachments.upload-progress
test('a picture shows while it uploads, and stays without being downloaded back', async ({
  page: a,
}) => {
  await setUp(a, `e2e-picture-at-once-${Date.now()}`, (s) => s.tasks(s.inbox, ['Receipt']));
  await tasks(a).filter({ hasText: 'Receipt' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  const png = Buffer.from(
    await a.evaluate(async () => {
      // Wider than a thumbnail (previews.ts THUMB): what shows is the picture itself.
      const canvas = new OffscreenCanvas(800, 500);
      const g = canvas.getContext('2d')!;
      g.fillStyle = '#4a8';
      g.fillRect(0, 0, 800, 500);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
    }),
    'base64',
  );
  // The upload held until let go; downloads of files counted.
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await a.route('**/api/spaces/*/files/*', async (route) => {
    if (route.request().method() === 'PUT') await held;
    await route.fallback();
  });
  let downloads = 0;
  a.on('request', (r) => {
    if (r.method() === 'GET' && /\/api\/spaces\/[^/]+\/files\//.test(r.url())) downloads++;
  });
  await detail.getByTestId('attach-input').setInputFiles({
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: png,
  });
  const drawn = (img: Locator, width: number) =>
    img.evaluate((el: HTMLImageElement, w) => el.complete && el.naturalWidth === w, width);
  const coming = detail.getByTestId('attachment-uploading').getByRole('img', { name: 'photo.png' });
  await expect(coming).toBeVisible();
  await expect.poll(() => drawn(coming, 800)).toBe(true);
  await expect(detail.getByTestId('attachment-uploading').getByRole('progressbar')).toBeVisible();

  release();
  const tile = detail.getByTestId('attachment').getByRole('img', { name: 'photo.png' });
  await expect(tile).toBeVisible({ timeout: 15_000 });
  await expect(detail.getByTestId('attachment-uploading')).toHaveCount(0);
  // Its thumbnail, made from its own bytes: not downloaded back.
  await expect.poll(() => drawn(tile, 360)).toBe(true);
  expect(downloads).toBe(0);
});

// @feature:attachments.upload-progress
test('a task closed while its files upload shows them coming in its row (c0Z8SoSs)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-row-upload-${Date.now()}`, (s) => s.tasks(s.inbox, ['Anchor']));
  // A slow connection: about 4 s for 1 MB.
  const cdp = await ctx.newCDPSession(a);
  const slow = async () =>
    cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: 256 * 1024,
    });
  const big = {
    name: 'big.bin',
    mimeType: 'application/octet-stream',
    buffer: Buffer.alloc(1024 * 1024, 7),
  };

  // A new task with a file, added (its card closes) before the file is up.
  await tasks(a).filter({ hasText: 'Anchor' }).getByTestId('task-title').hover();
  await a.keyboard.press('t');
  const card = a.getByTestId('new-task-card');
  await card.getByLabel('Title').fill('Scan');
  await card.getByTestId('draft-attach-input').setInputFiles(big);
  await slow();
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  const row = tasks(a).filter({ hasText: 'Scan' });
  // The paperclip at once, with a quiet ring filling as it goes; then only the paperclip.
  await expect(row.getByTestId('attachment-count')).toBeVisible();
  const ring = row.getByRole('progressbar', { name: 'Uploading files' });
  await expect(ring).toBeVisible();
  await expect
    .poll(async () => Number(await ring.getAttribute('aria-valuenow')), { timeout: 10_000 })
    .toBeGreaterThan(0);
  await expect(ring).toHaveCount(0, { timeout: 15_000 });
  await expect(row.getByTestId('attachment-count')).toHaveAttribute(
    'aria-label',
    'Attachments (1)',
  );

  // A task's details closed while a file picked there goes up: the same in its row.
  await row.getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await detail.getByTestId('attach-input').setInputFiles({ ...big, name: 'big2.bin' });
  await expect(detail.getByTestId('attachment-uploading')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await expect(ring).toBeVisible();
  await expect(ring).toHaveCount(0, { timeout: 15_000 });
  await expect(row.getByTestId('attachment-count')).toHaveAttribute(
    'aria-label',
    'Attachments (2)',
  );
  await ctx.close();
});

// @feature:attachments.add
test('a file picked as its task closes still goes up (dldyHTzs)', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-pick-close-${Date.now()}`, (s) => s.tasks(s.inbox, ['Scan']));
  const row = tasks(a).filter({ hasText: 'Scan' });
  await row.getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  // Picked, and closed with Escape in the same moment: the upload's turn (after the file is read
  // and the edits before it) comes once the details are gone. It read the task from them then,
  // and "Your last change wasn't saved" took the file (a busy machine's Escape in the c0Z8SoSs
  // test).
  await detail.getByTestId('attach-input').evaluate((input: HTMLInputElement) => {
    const files = new DataTransfer();
    files.items.add(new File([new Uint8Array(64 * 1024).fill(7)], 'late.bin'));
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await expect(detail).toHaveCount(0);
  await expect(row.getByTestId('attachment-count')).toHaveAttribute(
    'aria-label',
    'Attachments (1)',
    { timeout: 15_000 },
  );
  await expect(toast(a, "wasn't saved")).toHaveCount(0);

  // The same for a comment with a file: sent, and closed in that moment.
  await row.getByTestId('task-title').click();
  await fromMore(a, 'add-comment');
  const bar = detail.getByTestId('comment-bar');
  await bar.getByTestId('comment-attach-input').setInputFiles({
    name: 'note.bin',
    mimeType: 'application/octet-stream',
    buffer: Buffer.alloc(64 * 1024, 7),
  });
  await expect(bar.getByTestId('comment-file')).toHaveCount(1);
  await bar.getByRole('button', { name: 'Send comment' }).evaluate((send: HTMLButtonElement) => {
    send.click();
    dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await expect(detail).toHaveCount(0);
  await expect(row.getByTestId('comment-count')).toHaveAttribute('aria-label', '1 comment', {
    timeout: 15_000,
  });
  await expect(toast(a, "wasn't saved")).toHaveCount(0);
  await row.getByTestId('task-title').click();
  await expect(
    detail.getByTestId('comments').getByTestId('comment').getByTestId('attachment'),
  ).toHaveCount(1);
  await ctx.close();
});

// @feature:attachments.download-share
test('a download that takes a while says so, then that it is done (8rpuqrLN)', async ({
  browser,
}) => {
  const user = `e2e-dl-note-${Date.now()}`;
  const ctxA = await browser.newContext();
  const a = await ctxA.newPage();
  await setUp(a, user, (s) => s.tasks(s.inbox, ['Manual']));
  await tasks(a).filter({ hasText: 'Manual' }).getByTestId('task-title').click();
  await a
    .getByTestId('task-detail')
    .getByTestId('attach-input')
    .setInputFiles({
      name: 'manual.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from('Read me.'),
    });
  await expect(a.getByTestId('task-detail').getByTestId('attachment')).toHaveCount(1, {
    timeout: 15_000,
  });
  await syncNow(a);

  // Another device has no copy yet: the file comes from the server, slowly.
  const ctxB = await browser.newContext({ acceptDownloads: true });
  const b = await ctxB.newPage();
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await b.route('**/api/spaces/*/files/*', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await held;
    await route.fallback();
  });
  await signedInOnly(b, user);
  await unlock(b);
  await tasks(b).filter({ hasText: 'Manual' }).getByTestId('task-title').click();
  await b.getByTestId('task-detail').getByRole('button', { name: 'Open manual.zip' }).click();
  await expect(toast(b, 'Downloading manual.zip…')).toBeVisible();
  const [file] = await Promise.all([b.waitForEvent('download'), release()]);
  expect(file.suggestedFilename()).toBe('manual.zip');
  await expect(toast(b, 'Downloaded: manual.zip')).toBeVisible();
  await expect(toast(b, 'Downloading manual.zip…')).toHaveCount(0);
  await ctxA.close();
  await ctxB.close();
});

test(
  'a white picture keeps a visible edge on the white page (Rv6bVNX1)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext();
    const a = await ctx.newPage();
    await setUp(a, `e2e-white-${Date.now()}`, (s) => s.tasks(s.inbox, ['Screenshot']));
    await tasks(a).filter({ hasText: 'Screenshot' }).getByTestId('task-title').click();
    const detail = a.getByTestId('task-detail');
    // A screenshot of a mostly white page.
    const png = Buffer.from(
      await a.evaluate(async () => {
        const canvas = new OffscreenCanvas(800, 600);
        const g = canvas.getContext('2d')!;
        g.fillStyle = '#fff';
        g.fillRect(0, 0, 800, 600);
        const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
        return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
      }),
      'base64',
    );
    await detail
      .getByTestId('attach-input')
      .setInputFiles({ name: 'white.png', mimeType: 'image/png', buffer: png });
    await expect(detail.getByRole('img', { name: 'white.png' })).toBeVisible();
    const tile = detail.getByRole('button', { name: 'Open white.png' });
    await a.mouse.move(0, 0);
    const shot = (await tile.screenshot({ animations: 'disabled' })).toString('base64');
    // Lightness of the tile's left edge and of its middle, halfway down.
    const [edge, middle] = await a.evaluate(async (b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const g = canvas.getContext('2d')!;
      g.drawImage(bitmap, 0, 0);
      const y = Math.floor(bitmap.height / 2);
      const at = (x: number) => {
        const [r, gr, bl] = g.getImageData(x, y, 1, 1).data;
        return (r! + gr! + bl!) / 3;
      };
      return [at(0), at(Math.floor(bitmap.width / 2))];
    }, shot);
    expect(middle).toBeGreaterThan(250);
    expect(middle - edge).toBeGreaterThan(12);
    await ctx.close();
  },
);

test('attaching keeps the focus and the caret in the title: picked, cancelled, pasted, dropped, desktop and phone, new and added tasks (031Mddhb)', async ({
  browser,
}) => {
  /** Writes in the title at its caret, attaches with `how`, then types on: it lands at the caret. */
  async function keeps(a: Page, root: Locator, how: (title: Locator) => Promise<void>) {
    const title = root.getByLabel('Title');
    const before = await title.inputValue();
    await title.click({ position: { x: 6, y: 8 } });
    await title.evaluate((t: HTMLTextAreaElement) => t.setSelectionRange(2, 2));
    await how(title);
    await expect(title).toBeFocused();
    await a.keyboard.type('X');
    await expect(title).toHaveValue(`${before.slice(0, 2)}X${before.slice(2)}`);
    await a.keyboard.press('Backspace');
  }
  /** The ⋯'s Attach tile (Drawing has its own since xwLID0Cr), a new task's too (wVmBOEc3) */
  const attach = async (a: Page, root: Locator) => {
    await root.getByTestId('detail-more').click();
    await a.getByTestId('attach-files').filter({ visible: true }).click();
  };
  const picked = (a: Page, root: Locator, name: string) => async () => {
    const chooser = a.waitForEvent('filechooser');
    await attach(a, root);
    await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(name) });
    await expect(root.getByTestId('attachment').filter({ hasText: name })).toBeVisible();
  };
  const cancelled = (a: Page, root: Locator) => async () => {
    const chooser = a.waitForEvent('filechooser');
    await attach(a, root);
    // The picker closed without a file.
    await (await chooser).element().evaluate((i) => i.dispatchEvent(new Event('cancel')));
  };
  const pasted = (root: Locator, name: string) => async (title: Locator) => {
    await title.evaluate((t, name) => {
      const dt = new DataTransfer();
      dt.items.add(new File([name], name, { type: 'text/plain' }));
      t.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
    }, name);
    await expect(root.getByTestId('attachment').filter({ hasText: name })).toBeVisible();
  };
  const dropped = (root: Locator, name: string) => async (title: Locator) => {
    await title.evaluate((t, name) => {
      const dt = new DataTransfer();
      dt.items.add(new File([name], name, { type: 'text/plain' }));
      t.dispatchEvent(
        new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }),
      );
      t.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, name);
    await expect(root.getByTestId('attachment').filter({ hasText: name })).toBeVisible();
  };
  /**
   * Names of their own per task (`tag`): a task added from the new-task sheet brings that sheet's
   * files along, and the same name picked again in its sheet matched two (nrAz3rgy).
   */
  async function every(a: Page, root: Locator, tag: string) {
    await keeps(a, root, picked(a, root, `${tag}-picked.txt`));
    await keeps(a, root, cancelled(a, root));
    await keeps(a, root, pasted(root, `${tag}-pasted.txt`));
    await keeps(a, root, dropped(root, `${tag}-dropped.txt`));
  }

  // Desktop: an added task in the side panel, then a new one written in place.
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-attach-focus-${Date.now()}`, (s) => s.tasks(s.inbox, ['Receipt']));
  await tasks(a).filter({ hasText: 'Receipt' }).getByTestId('task-title').click();
  await every(a, a.getByTestId('task-detail'), 'panel');
  await a.keyboard.press('Escape');
  await tasks(a).filter({ hasText: 'Receipt' }).getByTestId('task-title').hover();
  await a.keyboard.press('t');
  const card = a.getByTestId('new-task-card');
  await card.getByLabel('Title').fill('Invoice');
  await every(a, card, 'card');
  await ctx.close();

  // Phone: the new-task sheet, then an added task's sheet.
  const phone = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
  });
  const p = await phone.newPage();
  await setUp(p, `e2e-attach-focus-phone-${Date.now()}`);
  await p.getByRole('button', { name: 'Add a task' }).click();
  const sheet = p.getByTestId('new-task-sheet');
  await sheet.getByLabel('Title').fill('Photos');
  await every(p, sheet, 'new');
  await sheet.getByLabel('Title').press('Enter');
  await expect(tasks(p).filter({ hasText: 'Photos' })).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await tasks(p).filter({ hasText: 'Photos' }).getByTestId('task-title').tap();
  await every(p, p.getByTestId('task-sheet'), 'added');
  await phone.close();
});
