import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { build } from 'vite';
import { test } from './helpers';

/**
 * The native Android app's drawing page (Dm6amjU1; src/lib/drawing/android): the web's editor built
 * alone, as the app's WebView loads it: from its own files only, with no storage, talking over one
 * message port. The app's end of it is tested in Kotlin (DrawingSessionTest).
 */

const ORIGIN = 'https://drawing.ensydo.invalid';
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
};
let dir = '';

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'drawing-page-'));
  await build({
    configFile: fileURLToPath(new URL('../dev/drawing-page.vite.config.ts', import.meta.url)),
    build: { outDir: dir },
    logLevel: 'error',
  });
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

interface Said {
  t: string;
  id?: number;
  json?: string | null;
  /** Whether the canvas was there, and nothing about loading, as it was said */
  there?: boolean;
}

/** The page as the WebView has it, and the app's end of its port; `asked`: what it asked for that isn't its own. */
async function open(page: Page, message: Record<string, unknown>) {
  const asked: string[] = [];
  await page.unrouteAll();
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) {
      asked.push(url.href);
      return route.abort();
    }
    const path = url.pathname === '/' ? '/index.html' : url.pathname;
    try {
      const body = readFileSync(join(dir, path));
      await route.fulfill({ body, contentType: TYPES[extname(path)] ?? 'text/plain' });
    } catch {
      asked.push(url.href);
      await route.abort();
    }
  });
  // As with DOM storage off in a WebView.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get: () => null });
    Object.defineProperty(window, 'sessionStorage', { get: () => null });
  });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate((m) => {
    const w = window as unknown as { said: Said[]; app: MessagePort };
    const { port1, port2 } = new MessageChannel();
    w.said = [];
    w.app = port1;
    port1.onmessage = (e) => {
      const m = JSON.parse(e.data as string) as Said;
      if (m.t === 'opened')
        m.there =
          !!document.querySelector('canvas.interactive') &&
          !document.querySelector('.LoadingMessage');
      w.said.push(m);
    };
    window.postMessage('port', '*', [port2]);
    port1.postMessage(JSON.stringify(m));
  }, message);
  return asked;
}

const say = (page: Page, message: unknown) =>
  page.evaluate(
    (m) => (window as unknown as { app: MessagePort }).app.postMessage(m),
    typeof message === 'string' ? message : JSON.stringify(message),
  );

const said = (page: Page, t: string) =>
  page.evaluate(
    (kind) => (window as unknown as { said: Said[] }).said.filter((m) => m.t === kind),
    t,
  );

/** A rectangle drawn with Excalidraw's own key and a drag */
async function draw(page: Page) {
  const box = (await page.locator('canvas.interactive').boundingBox())!;
  await page.keyboard.press('r');
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6 + 60, box.y + box.height * 0.5 + 50, { steps: 5 });
  await page.mouse.up();
}

const types = (json: string | null | undefined) =>
  (JSON.parse(json ?? '{}') as { elements: { type: string; isDeleted?: boolean }[] }).elements
    .filter((e) => !e.isDeleted)
    .map((e) => e.type)
    .sort();

const opening = { t: 'open', json: null, theme: 'light', lang: 'en', readOnly: false };

// @feature:attachments.drawing
test('a drawing opens, is drawn on and comes back to the app, with nothing asked of anyone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 780 });
  const asked = await open(page, opening);
  await expect.poll(() => said(page, 'opened')).toHaveLength(1);
  await expect(page.locator('canvas.interactive')).toBeVisible();

  // Untouched: nothing to save.
  await say(page, { t: 'ask', id: 1 });
  await expect.poll(() => said(page, 'scene')).toEqual([{ t: 'scene', id: 1, json: null }]);

  await draw(page);
  await expect.poll(() => said(page, 'changed')).toHaveLength(1);
  // On its own, for the app to keep.
  await expect.poll(() => said(page, 'draft')).toHaveLength(1);
  await say(page, { t: 'ask', id: 2 });
  await expect.poll(() => said(page, 'scene')).toHaveLength(2);
  const file = (await said(page, 'scene'))[1]!.json;
  expect(types(file)).toEqual(['rectangle']);

  // The tools' menu has no way out of the page, nor what isn't in this build.
  await page.getByTestId('main-menu-trigger').click();
  await expect(page.getByTestId('clear-canvas-button')).toBeVisible();
  await expect(page.getByTestId('image-export-button')).toHaveCount(0);
  await expect(page.getByTestId('json-export-button')).toHaveCount(0);
  await page.locator('.App-toolbar__extra-tools-trigger').click();
  await expect(page.getByTestId('toolbar-laser')).toBeVisible();
  await expect(page.getByTestId('toolbar-embeddable').filter({ visible: true })).toHaveCount(0);
  expect(asked).toEqual([]);

  // The file it gave opens again.
  await open(page, { ...opening, json: file, theme: 'dark', lang: 'de' });
  await expect.poll(() => said(page, 'opened')).toHaveLength(1);
  await expect(page.locator('.excalidraw.theme--dark')).toBeVisible();
  await draw(page);
  await expect.poll(() => said(page, 'changed')).toHaveLength(1);
  await say(page, { t: 'ask', id: 1 });
  await expect.poll(() => said(page, 'scene')).toHaveLength(1);
  expect(types((await said(page, 'scene'))[0]!.json)).toEqual(['rectangle', 'rectangle']);
});

// @feature:attachments.drawing
test('the page says that it is open once the drawing is there, not while it loads', async ({
  page,
}) => {
  // German is loaded on its own, after the page.
  for (const lang of ['en', 'de']) {
    await open(page, { ...opening, json: drawing(), lang });
    await expect.poll(() => said(page, 'opened')).toEqual([{ t: 'opened', there: true }]);
  }
  await say(page, { t: 'ask', id: 1 });
  await expect.poll(() => said(page, 'scene')).toEqual([{ t: 'scene', id: 1, json: null }]);
});

// On an iPhone it happened: the drawing was there, and for 17 s no frame came to say so in.
// @feature:attachments.drawing
test('the page says that it is open without waiting for a frame', async ({ page }) => {
  await page.addInitScript(() => (window.requestAnimationFrame = () => 0));
  await open(page, { ...opening, json: drawing() });
  await expect.poll(() => said(page, 'opened')).toEqual([{ t: 'opened', there: true }]);
});

/** A drawing with a rectangle in it, and whatever else is `put` into it */
const drawing = (put: { elements?: object[]; files?: object } = {}) =>
  JSON.stringify({
    type: 'excalidraw',
    version: 2,
    elements: [shape('r1', 'rectangle'), ...(put.elements ?? [])],
    appState: { viewBackgroundColor: '#ffffff' },
    files: put.files ?? {},
  });
const shape = (id: string, type: string, more: object = {}) => ({
  ...{ id, type, x: 0, y: 0, width: 100, height: 80, angle: 0, seed: 1, version: 3 },
  ...{ versionNonce: 1, isDeleted: false, groupIds: [], boundElements: null, link: null },
  ...{ strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', opacity: 100 },
  ...{ strokeWidth: 2, strokeStyle: 'solid', roughness: 1, roundness: null, locked: false },
  ...more,
});

// @feature:attachments.drawing
test('a drawing opened and closed again is nothing to save, a new background is', async ({
  page,
}) => {
  await open(page, { ...opening, json: drawing() });
  await expect.poll(() => said(page, 'opened')).toHaveLength(1);
  await expect(page.locator('canvas.interactive')).toBeVisible();
  // Moved over and tapped on: Excalidraw says "changed" for these too.
  await page.mouse.move(200, 400);
  await page.mouse.click(60, 700);
  await say(page, { t: 'ask', id: 1 });
  await expect.poll(() => said(page, 'scene')).toEqual([{ t: 'scene', id: 1, json: null }]);
  expect(await said(page, 'changed')).toEqual([]);

  await page.evaluate(() =>
    (
      window as unknown as { drawingApi: { updateScene: (s: object) => void } }
    ).drawingApi.updateScene({ appState: { viewBackgroundColor: '#ffc9c9' } }),
  );
  await expect.poll(() => said(page, 'changed')).toHaveLength(1);
  await expect.poll(() => said(page, 'draft')).toHaveLength(1);
  expect((await said(page, 'draft'))[0]!.json).toContain('#ffc9c9');
});

// @feature:attachments.drawing
test('a hand that never rests still gives the app the drawing', async ({ page }) => {
  await open(page, opening);
  await expect.poll(() => said(page, 'opened')).toHaveLength(1);
  const box = (await page.locator('canvas.interactive').boundingBox())!;
  await page.keyboard.press('p');
  // Stroke after stroke, with no pause as long as the page waits for a rest.
  await expect(async () => {
    const [x, y] = [box.x + box.width * 0.5 + Math.random() * 90, box.y + 300 + Math.random() * 90];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 20, { steps: 3 });
    await page.mouse.up();
    expect(await said(page, 'draft')).toHaveLength(1);
  }).toPass({ intervals: [200], timeout: 10_000 });
});

// @feature:attachments.drawing
test('a crafted drawing reaches nothing outside, nor does a script in the page', async ({
  page,
}) => {
  const asked = await open(page, {
    ...opening,
    json: drawing({
      elements: [
        shape('i1', 'image', { fileId: 'f1', status: 'saved', scale: [1, 1] }),
        shape('f1', 'iframe', {
          customData: {
            generationData: {
              status: 'done',
              html: '<script>parent.framed = 1; fetch("https://out.example/frame")</script>',
            },
          },
        }),
        shape('e1', 'embeddable', { link: 'https://out.example/embed' }),
      ],
      files: {
        f1: { id: 'f1', mimeType: 'image/png', dataURL: 'https://out.example/a.png', created: 1 },
      },
    }),
  });
  await expect.poll(() => said(page, 'opened')).toHaveLength(1);
  await expect(page.locator('canvas.interactive')).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(0);

  // Its policy holds whatever gets into the page: no request, no code from a text, no frame.
  const tried = await page.evaluate(async () => {
    const w = window as unknown as { ran?: boolean };
    const inline = document.createElement('script');
    inline.textContent = 'window.ran = true';
    document.body.append(inline);
    const frame = document.createElement('iframe');
    frame.src = 'https://out.example/frame';
    document.body.append(frame);
    const image = (src: string) =>
      new Promise((done) => {
        const i = new Image();
        i.onload = () => done('loaded');
        i.onerror = () => done('refused');
        i.src = src;
      });
    const text = 'return 1';
    return {
      fetch: await fetch('https://out.example/f').then(
        () => 'loaded',
        () => 'refused',
      ),
      image: await image('https://out.example/i.png'),
      inline: w.ran ?? false,
      eval: (() => {
        try {
          return new Function(text)() as unknown;
        } catch {
          return 'refused';
        }
      })(),
    };
  });
  expect(tried).toEqual({ fetch: 'refused', image: 'refused', inline: false, eval: 'refused' });
  expect(asked).toEqual([]);
});

// @feature:attachments.drawing
test('a drawing only to look at gives nothing back, and a file that is none says so', async ({
  page,
}) => {
  await open(page, { ...opening, json: '{"elements":[]}', readOnly: true });
  await expect.poll(() => said(page, 'opened')).toHaveLength(1);
  await draw(page);
  await say(page, { t: 'ask', id: 1 });
  await expect.poll(() => said(page, 'scene')).toEqual([{ t: 'scene', id: 1, json: null }]);

  await open(page, { ...opening, json: 'not a drawing' });
  await expect.poll(() => said(page, 'failed')).toHaveLength(1);
});
