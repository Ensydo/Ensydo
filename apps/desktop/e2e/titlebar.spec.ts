import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getStarted, launchOn, xDisplay } from './helpers';

/**
 * The main window's title bar (src/titlebar.ts, pFNrQfIP): the system's bar hidden, its window
 * buttons over the page's top right in a band on the desk, the page leaving the band free and
 * making it the window's handle. On X11 (Xvfb): Electron draws the buttons only on a display.
 * Windows draws its own the same way; what only a real Windows shows (Snap layouts, its button
 * styles) isn't checked here.
 */

let x: Awaited<ReturnType<typeof xDisplay>>;
let dir: string;
test.beforeAll(async () => {
  x = await xDisplay();
});
test.afterAll(() => x?.stop());
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ensydo-titlebar-'));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** The band: the page's Window Controls Overlay area, and its drag region (layout.css) */
const band = (page: Page) =>
  page.evaluate(() => {
    const wco = (navigator as Navigator & { windowControlsOverlay?: { visible: boolean } })
      .windowControlsOverlay;
    const handle = getComputedStyle(document.body, '::before') as CSSStyleDeclaration & {
      appRegion?: string;
    };
    return {
      visible: wco?.visible ?? false,
      height: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--titlebar')),
      handle: {
        region: handle.appRegion,
        width: parseFloat(handle.width),
        height: parseFloat(handle.height),
      },
      window: innerWidth,
    };
  });

/** Whatever is clickable in the band: what isn't the window's handle (no-drag) */
const clickableInBand = (page: Page, height: number) =>
  page.evaluate((height) => {
    const out: { what: string; region: string; right: number }[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('a, button, input, [role=button]')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.top >= height || r.bottom <= 0) continue;
      // (Not taking clicks: the phone sheets' scrim at rest, transparent)
      const style = getComputedStyle(el);
      if (style.pointerEvents === 'none' || style.visibility === 'hidden') continue;
      const region = (getComputedStyle(el) as CSSStyleDeclaration & { appRegion?: string })
        .appRegion!;
      out.push({
        what: el.dataset.testid ?? el.getAttribute('aria-label') ?? el.tagName,
        region,
        right: r.right,
      });
    }
    return out;
  }, height);

/** The page's colour under the buttons, as the preload reads it (titlebar-page.ts), in sRGB */
const deskColour = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector('[data-slot=sidebar-wrapper]')!;
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.fillStyle = getComputedStyle(el).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return `#${[d[0], d[1], d[2]].map((v) => v!.toString(16).padStart(2, '0')).join('')}`;
  });

/** The colour the buttons were given last (desktop.json, which the next start begins with) */
const savedColour = () => {
  try {
    return (JSON.parse(readFileSync(join(dir, 'desktop.json'), 'utf8')) as { titlebar?: string })
      .titlebar;
  } catch {
    return undefined;
  }
};

/** The main window as the screen shows it, its buttons included (a page screenshot has none) */
async function windowShot(app: ElectronApplication, name: string) {
  // (The buttons repaint on their own after a recolour, a moment after the page)
  await new Promise((done) => setTimeout(done, 1000));
  const png = await app.evaluate(async ({ BrowserWindow, desktopCapturer, screen }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.isVisible())!;
    // The screen, cut to the window (Xvfb without a window manager lists no windows)
    const display = screen.getPrimaryDisplay();
    const [source] = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: display.size,
    });
    return source!.thumbnail.crop(win.getBounds()).toPNG().toString('base64');
  });
  const file = test.info().outputPath(`${name}.png`);
  writeFileSync(file, Buffer.from(png, 'base64'));
  await test.info().attach(name, { path: file, contentType: 'image/png' });
}

const mainWindow = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.isVisible())!;
    return { bounds: win.getBounds(), maximized: win.isMaximized() };
  });

test('the window buttons sit in a band on the desk, the sidebar head beside them, the sheet under it', async () => {
  const app = await launchOn(x.display, dir);
  const first = await app.firstWindow();
  // The start screen (no account yet) keeps its card out of the band too
  await expect(first.getByTestId('start-screen')).toBeVisible();
  await windowShot(app, 'start-light');
  const page = await getStarted(app);

  const b = await band(page);
  expect(b.visible).toBe(true);
  expect(b.height).toBe(40);
  // The handle: the band, left of the buttons
  expect(b.handle).toEqual({ region: 'drag', width: expect.any(Number), height: 40 });
  expect(b.handle.width).toBeGreaterThan(b.window / 2);
  expect(b.handle.width).toBeLessThan(b.window);

  // The sheet starts under the band; the head's first row is in it, the buttons' height
  const sheet = await page.locator('[data-slot=sidebar-inset]').boundingBox();
  expect(sheet!.y).toBe(40);
  const account = await page.getByTestId('sidebar-account').boundingBox();
  expect(account!.y).toBeGreaterThanOrEqual(0);
  expect(account!.y + account!.height).toBeLessThanOrEqual(40);
  // ...and clickable: not the window's handle (the account, the bell)
  const clickable = await clickableInBand(page, 40);
  expect(clickable.map((c) => c.what)).toEqual(
    expect.arrayContaining(['sidebar-account', 'sidebar-updates']),
  );
  expect(clickable.filter((c) => c.region !== 'no-drag')).toEqual([]);
  // ...and none is under the buttons
  expect(clickable.filter((c) => c.right > b.handle.width)).toEqual([]);

  // The buttons take the desk's colour, light and dark
  const light = await deskColour(page);
  await expect.poll(savedColour).toBe(light);
  await windowShot(app, 'desktop-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveClass(/dark/);
  const dark = await deskColour(page);
  expect(dark).not.toBe(light);
  await expect.poll(savedColour).toBe(dark);
  await windowShot(app, 'desktop-dark');

  // The account menu opens under its row, clickable where it reaches into the band
  await page.getByTestId('sidebar-account').click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  expect(
    await menu.evaluate((el) => (getComputedStyle(el) as { appRegion?: string }).appRegion),
  ).toBe('no-drag');
  await page.keyboard.press('Escape');
  await app.close();
});

test("a narrow window's phone layout starts under the band", async () => {
  const app = await launchOn(x.display, dir);
  const page = await getStarted(app);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(400, 720));
  await expect(page.locator('html')).toHaveAttribute('data-glass-phone', /.*/);
  // The list's heading (its first row) under the band, nothing clickable in it but the handle
  const heading = page.getByRole('heading', { name: 'Inbox' });
  await expect.poll(async () => (await heading.boundingBox())?.y ?? 0).toBeGreaterThanOrEqual(40);
  expect((await clickableInBand(page, 40)).filter((c) => c.region !== 'no-drag')).toEqual([]);
  await windowShot(app, 'phone-light');
  await app.close();
});

/**
 * What the window manager does with the band, through real pointer events (xdotool): double-
 * click maximizes and restores, dragging moves the window, a click on the account in it still
 * opens its menu. Needs a window manager on the display (openbox); skipped without one.
 */
test('the band moves the window and maximizes it on a double-click', async () => {
  const has = (cmd: string) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;
  test.skip(!has('xdotool') || !has('openbox'), 'needs xdotool and openbox (apt)');
  const wm = spawn('openbox', [], { env: { ...process.env, DISPLAY: x.display }, stdio: 'ignore' });
  try {
    const app = await launchOn(x.display, dir);
    const page = await getStarted(app);
    const xdo = (...a: string[]) =>
      execFileSync('xdotool', a, { env: { ...process.env, DISPLAY: x.display } });
    const before = (await mainWindow(app)).bounds;
    // A spot on the band above the sheet, left of the buttons
    const at = (b: typeof before) => [String(b.x + b.width - 300), String(b.y + 20)];

    xdo('mousemove', ...at(before), 'click', '--repeat', '2', '--delay', '80', '1');
    await expect.poll(async () => (await mainWindow(app)).maximized).toBe(true);
    // The page laid out at its new size first: the band's handle is recomputed with it
    const wide = (await mainWindow(app)).bounds.width;
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(wide);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))));
    xdo(
      'mousemove',
      ...at((await mainWindow(app)).bounds),
      'click',
      '--repeat',
      '2',
      '--delay',
      '80',
      '1',
    );
    await expect.poll(async () => (await mainWindow(app)).maximized).toBe(false);

    const from = (await mainWindow(app)).bounds;
    const [sx, sy] = at(from).map(Number);
    xdo('mousemove', String(sx), String(sy), 'mousedown', '1');
    for (let i = 1; i <= 10; i++) xdo('mousemove', String(sx! - 12 * i), String(sy! + 6 * i));
    xdo('mouseup', '1');
    // (The first steps go to the drag threshold: about where the pointer went)
    await expect
      .poll(async () => {
        const b = (await mainWindow(app)).bounds;
        return b.x - from.x < -80 && b.y - from.y > 40;
      })
      .toBe(true);

    // The account in the band: a click opens its menu, it isn't the window's handle
    const box = (await page.getByTestId('sidebar-account').boundingBox())!;
    const win = (await mainWindow(app)).bounds;
    xdo(
      'mousemove',
      String(Math.round(win.x + box.x + box.width / 2)),
      String(Math.round(win.y + box.y + box.height / 2)),
      'click',
      '1',
    );
    await expect(page.getByRole('menu')).toBeVisible();
    await app.close();
  } finally {
    wm.kill();
  }
});
