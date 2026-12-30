import { expect, type Browser, type Page } from '@playwright/test';
import {
  test,
  setUp,
  anotherDevice,
  tasks,
  toast,
  addTask,
  withServiceWorker,
  fromMore,
} from './helpers';

/**
 * Drawings as attachments (XHNK3oSe): started from the
 * paperclip (desktop: ⋯ → Attach → Drawing; phones: the paperclip's sheet), Excalidraw full
 * screen, saved when it closes (the arrow, Escape, Back) with Undo, a picture tile with a pen
 * badge among the files; saved offline, it goes up once online; edits made apart are merged.
 */

/** The open editor's elements (not deleted), by type */
const shapes = (page: Page) =>
  page.evaluate(() => {
    const api = (
      globalThis as {
        drawingApi?: { getSceneElements(): readonly { type: string }[] };
      }
    ).drawingApi;
    return (api?.getSceneElements() ?? []).map((e) => e.type).sort();
  });

/** Draws a shape with Excalidraw's own tool key and a drag across its canvas */
async function draw(page: Page, key: 'r' | 'o' | 'd', at: number) {
  const editor = page.getByTestId('drawing-editor');
  await expect(editor.locator('canvas.interactive')).toBeVisible();
  const before = (await shapes(page)).length;
  const box = (await editor.locator('canvas.interactive').boundingBox())!;
  await page.keyboard.press(key);
  const x = box.x + box.width * at;
  const y = box.y + box.height * 0.4;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 50, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => shapes(page).then((s) => s.length)).toBe(before + 1);
}

/** The editor open with the scene loaded */
async function opened(page: Page) {
  await expect(page.getByTestId('drawing-editor').locator('canvas.interactive')).toBeVisible();
  await expect.poll(() => page.evaluate(() => 'drawingApi' in globalThis)).toBe(true);
}

/** Desktop: ⋯ → Drawing */
async function newDrawing(page: Page) {
  await page.getByTestId('task-detail').getByTestId('detail-more').click();
  await page.getByTestId('attach-drawing').click();
  await opened(page);
}

/** Another device of the same account, unlocked */
async function secondDevice(browser: Browser, user: string) {
  const b = await (await browser.newContext()).newPage();
  await anotherDevice(b, user);
  return b;
}

// @feature:attachments.drawing
test('a drawing: started from the paperclip, saved on close, a picture tile, edited with Undo, saved offline (XHNK3oSe)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  // Nothing goes to another server (Excalidraw's CDN fonts, its libraries, Excalidraw+), and the
  // app's CSP lets the editor run.
  const outside: string[] = [];
  const refused: string[] = [];
  const host = new URL(test.info().project.use.baseURL!).host;
  a.on('request', (r) => {
    const url = new URL(r.url());
    if (url.protocol.startsWith('http') && url.host !== host) outside.push(r.url());
  });
  a.on('console', (msg) => {
    if (/Content Security Policy/i.test(msg.text())) refused.push(msg.text());
  });
  await setUp(a, `e2e-draw-${Date.now()}`);
  await addTask(a, 'Fix the leak');
  await tasks(a).filter({ hasText: 'Fix the leak' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');

  // New: Escape first deselects what was just drawn, then closes and saves.
  await newDrawing(a);
  await draw(a, 'r', 0.3);
  await expect(a.getByTestId('drawing-state')).toHaveText('Saves when you close');
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('drawing-editor')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('drawing-editor')).toHaveCount(0);
  await expect(toast(a, 'Drawing attached')).toBeVisible();
  // Escape went to the editor only: the details are still open.
  await expect(detail).toBeVisible();
  const tile = detail.getByRole('button', { name: 'Open Drawing.excalidraw' });
  await expect(tile).toBeVisible();
  await expect(tile.getByTestId('drawing-badge')).toBeVisible();
  // The tile shows the drawing itself.
  const preview = tile.getByTestId('drawing-preview');
  await expect(preview).toBeVisible();
  const first = await preview.evaluate((img: HTMLImageElement) => img.src);
  expect(first).toMatch(/^blob:/);

  // Edit: the arrow saves, Undo puts the version before back.
  await tile.click();
  await opened(a);
  expect(await shapes(a)).toEqual(['rectangle']);
  await draw(a, 'o', 0.6);
  // The edited one takes the other's place at once: never two tiles of one drawing on the way.
  const most = await detail.evaluateHandle((el) => {
    const seen = { tiles: 0 };
    const count = () => {
      const now = el.querySelectorAll('[data-testid="drawing-badge"]').length;
      seen.tiles = Math.max(seen.tiles, now);
    };
    count();
    new MutationObserver(count).observe(el, { childList: true, subtree: true });
    return seen;
  });
  await a.getByTestId('drawing-back').click();
  await expect(a.getByTestId('drawing-editor')).toHaveCount(0);
  await expect(toast(a, 'Drawing saved')).toBeVisible();
  await expect(detail.getByTestId('drawing-badge')).toHaveCount(1);
  const src = () => preview.evaluate((img: HTMLImageElement) => img.src);
  await expect.poll(src).not.toBe(first);
  const edited = await src();
  expect(await most.evaluate((seen) => seen.tiles)).toBe(1);
  await toast(a, 'Drawing saved').getByRole('button', { name: 'Undo' }).click();
  // The version before is back, with its picture.
  await expect.poll(src).not.toBe(edited);
  await expect(detail.getByTestId('drawing-badge')).toHaveCount(1);
  await tile.click();
  await opened(a);
  expect(await shapes(a)).toEqual(['rectangle']);

  // Offline: kept on this device, up once online.
  await ctx.setOffline(true);
  await draw(a, 'd', 0.6);
  await a.getByTestId('drawing-back').click();
  await expect(toast(a, 'Offline: the drawing stays on this device')).toBeVisible();
  await expect(detail.getByTestId('attachment-uploading')).toBeVisible();
  // Reopened meanwhile, it's the version waiting here.
  await tile.click();
  await opened(a);
  expect(await shapes(a)).toEqual(['diamond', 'rectangle']);
  await a.getByTestId('drawing-back').click();
  await ctx.setOffline(false);
  await expect(toast(a, 'Drawing saved')).toBeVisible({ timeout: 15_000 });
  await expect(detail.getByTestId('attachment-uploading')).toHaveCount(0);
  await expect(detail.getByTestId('drawing-badge')).toHaveCount(1);
  await tile.click();
  await opened(a);
  expect(await shapes(a)).toEqual(['diamond', 'rectangle']);
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('drawing-editor')).toHaveCount(0);
  expect(outside).toEqual([]);
  expect(refused).toEqual([]);
  await ctx.close();
});

// @feature:attachments.drawing
test('a drawing edited on two devices at once keeps both edits, as one drawing (XHNK3oSe)', async ({
  browser,
}) => {
  const user = `e2e-draw-two-${Date.now()}`;
  const a = await (await browser.newContext()).newPage();
  await setUp(a, user);
  await addTask(a, 'Floor plan');
  await tasks(a).filter({ hasText: 'Floor plan' }).getByTestId('task-title').click();
  await newDrawing(a);
  await draw(a, 'r', 0.3);
  await a.getByTestId('drawing-back').click();
  await expect(toast(a, 'Drawing attached')).toBeVisible();

  const b = await secondDevice(browser, user);
  await tasks(b).filter({ hasText: 'Floor plan' }).getByTestId('task-title').click();
  const tileOf = (p: Page) =>
    p.getByTestId('task-detail').getByRole('button', { name: 'Open Drawing.excalidraw' });

  // Both open the same version; b saves first, a after, without having seen b's.
  await tileOf(a).click();
  await opened(a);
  await tileOf(b).click();
  await opened(b);
  await draw(b, 'o', 0.6);
  await b.getByTestId('drawing-back').click();
  await expect(toast(b, 'Drawing saved')).toBeVisible();
  await draw(a, 'd', 0.6);
  // a hears of b's version (live sync) while still drawing; give it a moment, then save.
  await a.waitForTimeout(1500);
  await a.getByTestId('drawing-back').click();
  await expect(toast(a, 'Drawing saved')).toBeVisible();

  for (const p of [a, b]) {
    await expect(p.getByTestId('task-detail').getByTestId('drawing-badge')).toHaveCount(1, {
      timeout: 15_000,
    });
  }
  await tileOf(a).click();
  await opened(a);
  expect(await shapes(a)).toEqual(['diamond', 'ellipse', 'rectangle']);
});

// @feature:attachments.drawing
test('a desktop draws into a new task and into a comment being written, sent along with it (wVmBOEc3)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-draw-new-${Date.now()}`, (s) => s.tasks(s.inbox, ['Anchor']));

  // A new task written in place: ⋯ → Attach → Drawing, kept with its files until it's added.
  await tasks(a).filter({ hasText: 'Anchor' }).getByTestId('task-title').hover();
  await a.keyboard.press('t');
  const card = a.getByTestId('new-task-card');
  await card.getByLabel('Title').fill('Floor plan');
  await card.getByTestId('detail-more').click();
  await a.getByTestId('attach-drawing').click();
  await opened(a);
  await draw(a, 'r', 0.3);
  await a.getByTestId('drawing-back').click();
  await expect(a.getByTestId('drawing-editor')).toHaveCount(0);
  await expect(card.getByTestId('drawing-badge')).toHaveCount(1);
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Floor plan' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  const tile = detail.getByRole('button', { name: 'Open Drawing.excalidraw' });
  await expect(tile.getByTestId('drawing-badge')).toBeVisible();
  await tile.click();
  await opened(a);
  expect(await shapes(a)).toEqual(['rectangle']);
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('drawing-editor')).toHaveCount(0);

  // A comment: its paperclip offers Files or Drawing; the drawing goes with the comment.
  await fromMore(a, 'add-comment');
  const bar = detail.getByTestId('comment-bar');
  await bar.getByTestId('comment-attach').click();
  await a.getByTestId('comment-attach-drawing').click();
  await opened(a);
  await draw(a, 'o', 0.5);
  await a.keyboard.press('Escape');
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('drawing-editor')).toHaveCount(0);
  await expect(bar.getByTestId('comment-file')).toHaveCount(1);
  await bar.getByLabel('Add a comment').fill('Where the table goes');
  await bar.getByRole('button', { name: 'Send comment' }).click();
  const comment = detail.getByTestId('comments').getByTestId('comment');
  await expect(comment.getByTestId('comment-body')).toHaveText('Where the table goes');
  await expect(comment.getByTestId('drawing-badge')).toHaveCount(1);
  // The task's own drawing is still the only one on the task.
  await expect(detail.getByTestId('drawing-badge')).toHaveCount(2);
  await comment.getByRole('button', { name: /^Open Drawing/ }).click();
  await opened(a);
  expect(await shapes(a)).toEqual(['ellipse']);
  await a.keyboard.press('Escape');
  await ctx.close();
});

/** What's kept on the device under `key` (the start of it) while an editor is open */
const kept = (page: Page, key: string) =>
  page.evaluate(async (key) => {
    let n = 0;
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((done, failed) => {
        const r = indexedDB.open(name!);
        r.onsuccess = () => done(r.result);
        r.onerror = () => failed(r.error);
      });
      if (db.objectStoreNames.contains('drafts'))
        n += await new Promise<number>((done) => {
          const r = db.transaction('drafts').objectStore('drafts').getAllKeys();
          r.onsuccess = () => done(r.result.filter((k) => String(k).startsWith(key)).length);
        });
      db.close();
    }
    return n;
  }, key);

/** The tab's page killed, as by a phone, and the app opened in another */
async function killed(page: Page) {
  const ctx = page.context();
  const next = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const crashed = page.waitForEvent('crash');
  void cdp.send('Page.crash').catch(() => {});
  await crashed;
  await page.close();
  await next.goto('/');
  return next;
}

// @feature:attachments.drawing
test('a drawing whose page is reloaded or killed with the editor open is still there (bYlq1O45)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  let a = await ctx.newPage();
  await setUp(a, `e2e-draw-open-${Date.now()}`, (s) => s.tasks(s.inbox, ['Floor plan']));
  const detail = () => a.getByTestId('task-detail');
  const tile = () => detail().getByRole('button', { name: 'Open Drawing.excalidraw' });
  const openTask = async () => {
    await expect(tasks(a).filter({ hasText: 'Floor plan' })).toBeVisible();
    if (!(await detail().count()))
      await tasks(a).filter({ hasText: 'Floor plan' }).getByTestId('task-title').click();
  };

  // A new one, reloaded
  await openTask();
  await newDrawing(a);
  await draw(a, 'r', 0.3);
  await expect.poll(() => kept(a, 'drawing-open:')).toBe(1);
  await a.reload();
  await openTask();
  await expect(tile()).toHaveCount(1);
  await tile().click();
  await opened(a);
  expect(await shapes(a)).toEqual(['rectangle']);

  // Drawn on, and killed
  await draw(a, 'o', 0.6);
  await expect.poll(() => kept(a, 'drawing-open:')).toBe(1);
  a = await killed(a);
  await openTask();
  await expect.poll(() => kept(a, 'drawing')).toBe(0);
  await expect(detail().getByTestId('drawing-badge')).toHaveCount(1);
  await tile().click();
  await opened(a);
  expect(await shapes(a)).toEqual(['ellipse', 'rectangle']);
  await a.getByTestId('drawing-back').click();
  await expect(a.getByTestId('drawing-editor')).toHaveCount(0);
  await ctx.close();
});

// @feature:attachments.drawing
test('a new task’s drawing is still there after the page was killed with the editor open (bYlq1O45)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  let a = await ctx.newPage();
  await setUp(a, `e2e-draw-open-new-${Date.now()}`, (s) => s.tasks(s.inbox, ['Anchor']));
  const card = () => a.getByTestId('new-task-card');
  await tasks(a).filter({ hasText: 'Anchor' }).getByTestId('task-title').hover();
  await a.keyboard.press('t');
  await card().getByLabel('Title').fill('Floor plan');
  await card().getByTestId('detail-more').click();
  await a.getByTestId('attach-drawing').click();
  await opened(a);
  await draw(a, 'r', 0.3);
  await expect.poll(() => kept(a, 'new:drawing')).toBe(1);
  a = await killed(a);
  await tasks(a).filter({ hasText: 'Anchor' }).getByTestId('task-title').hover();
  await a.keyboard.press('t');
  await expect(card().getByLabel('Title')).toHaveValue('Floor plan');
  await expect(card().getByTestId('drawing-badge')).toHaveCount(1);
  await ctx.close();
});

// @feature:attachments.drawing
test('phones start a drawing from the ⋯ sheet’s Drawing, and Back saves it (XHNK3oSe)', async ({
  browser,
}) => {
  const phone = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
  });
  const p = await phone.newPage();
  await setUp(p, `e2e-draw-phone-${Date.now()}`, (s) => s.tasks(s.inbox, [{ title: 'Sketch' }]));
  await tasks(p).filter({ hasText: 'Sketch' }).getByTestId('task-title').tap();
  const sheet = p.getByTestId('task-sheet');
  await sheet.getByTestId('detail-more').tap();
  // (The ⋯'s Drawing tile, beside Attach since xwLID0Cr: Attach goes straight to the files.)
  await p.getByTestId('more-sheet').getByTestId('attach-drawing').tap();
  await opened(p);
  await draw(p, 'r', 0.3);
  await p.goBack();
  await expect(p.getByTestId('drawing-editor')).toHaveCount(0);
  await expect(toast(p, 'Drawing attached')).toBeVisible();
  // Back closed only the editor.
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('drawing-badge')).toHaveCount(1);
  await phone.close();
});

// @feature:attachments.drawing
test('on a phone the comment paperclip offers tiles, Drawing among them (Eph3UIMY)', async ({
  browser,
}) => {
  const phone = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
  });
  const p = await phone.newPage();
  await setUp(p, `e2e-attach-tiles-${Date.now()}`, (s) => s.tasks(s.inbox, [{ title: 'Sketch' }]));
  await tasks(p).filter({ hasText: 'Sketch' }).getByTestId('task-title').tap();
  const sheet = p.getByTestId('task-sheet');
  await sheet.getByTestId('detail-more').tap();
  await p.getByTestId('more-sheet').getByTestId('add-comment').tap();
  await sheet.getByTestId('comment-bar').getByTestId('comment-attach').tap();
  const tiles = p.getByTestId('attach-source-sheet').getByTestId('attach-source-tiles');
  await expect(tiles).toBeVisible();
  // Tiles side by side (a column of rows would stack them), Files and Drawing both there.
  const files = await tiles.getByTestId('attach-files').boundingBox();
  const drawing = await tiles.getByTestId('attach-drawing').boundingBox();
  expect(drawing!.y).toBeCloseTo(files!.y, 0);
  expect(drawing!.x).toBeGreaterThan(files!.x + files!.width / 2);
  await tiles.getByTestId('attach-drawing').tap();
  await opened(p);
  await phone.close();
});

test('the service worker leaves the later files (the drawing editor, Mermaid) out of its install and caches them when the page asks (XHNK3oSe)', async ({
  browser,
}) => {
  const ctx = await browser.newContext(withServiceWorker);
  const a = await ctx.newPage();
  await setUp(a, `e2e-draw-sw-${Date.now()}`);
  /** The later files (dev/later-files.ts wrote them into the worker) and how many are cached */
  const cached = () =>
    a.evaluate(async () => {
      await navigator.serviceWorker.ready;
      const sw = await (await fetch('/service-worker.js')).text();
      const literal = /"(\[\\"\/_app.*?\])"/.exec(sw)?.[1] ?? '[]';
      const later = JSON.parse(JSON.parse(`"${literal}"`) as string) as string[];
      let n = 0;
      for (const f of later) if (await caches.match(f)) n++;
      const font = !!(await caches.match('/excalidraw/fonts/Virgil/Virgil-Regular.woff2'));
      return { n, of: later.length, font };
    });
  // Installed: the app's own files are cached, none of the later ones (the page asks for those
  // only a minute in).
  await expect.poll(() => a.evaluate(async () => (await caches.keys()).length)).toBeGreaterThan(0);
  await a.evaluate(() => navigator.serviceWorker.ready);
  const before = await cached();
  expect(before.of).toBeGreaterThan(100);
  expect(before).toMatchObject({ n: 0, font: false });
  await a.evaluate(async () =>
    (await navigator.serviceWorker.ready).active?.postMessage({ type: 'later' }),
  );
  await expect
    .poll(cached, { timeout: 90_000 })
    .toEqual({ n: before.of, of: before.of, font: true });
  await ctx.close();
});
