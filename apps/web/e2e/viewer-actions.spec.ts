import { expect, type BrowserContext, type Page } from '@playwright/test';
import { pdf } from './pdf-fixture';
import { setUp, tasks, test, touchAgain } from './helpers';

/**
 * Phones (5flV9Rrl: attachment view on mobile has the main actions (share, edit, download,
 * delete) on a bottom row with large icons, Close top right, and swipe up/down to close): the pictures' viewer and the PDF/video one both.
 */

/** A phone whose browser can share files; what it was handed is in `window.shared` */
async function phone(browser: import('@playwright/test').Browser, name: string) {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  await ctx.addInitScript(() => {
    const w = window as unknown as { shared: string[] };
    w.shared = [];
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    Object.defineProperty(navigator, 'share', {
      value: async (d: ShareData) => {
        for (const f of d.files ?? []) w.shared.push(`${f.name} ${f.type} ${f.size}`);
      },
      configurable: true,
    });
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-viewer-actions-${name}-${Date.now()}`, (s) => s.tasks(s.inbox, ['Files']));
  // (Set up with a mouse: a touch screen again, as on a phone.)
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 800 });
  await expect(tasks(a).filter({ hasText: 'Files' })).toBeVisible();
  const cdp = await ctx.newCDPSession(a);
  // (The finger's own time, `ms` a move, whatever the page takes for one.)
  let at = 0;
  const touch = (type: string, points: { x: number; y: number }[] = [], ms = 16) => {
    at = type === 'touchStart' ? Math.max(at, Date.now() / 1000) : at + ms / 1000;
    return cdp.send('Input.dispatchTouchEvent', {
      type: type as 'touchStart',
      touchPoints: points,
      timestamp: at,
    });
  };
  const box = (await tasks(a)
    .filter({ hasText: 'Files' })
    .getByTestId('task-title')
    .boundingBox())!;
  await touch('touchStart', [{ x: box.x + 10, y: box.y + 5 }]);
  await touch('touchEnd');
  const sheet = a.getByTestId('task-sheet');
  await expect(sheet.getByLabel('Title')).toHaveValue('Files');
  /** A finger from the middle of the screen, `dy` px up or down, `ms` for each of its ten moves */
  const swipe = async (dy: number, ms = 16) => {
    await touch('touchStart', [{ x: 195, y: 420 }]);
    for (let i = 1; i <= 10; i++)
      await touch('touchMove', [{ x: 195, y: 420 + (dy * i) / 10 }], ms);
    await touch('touchEnd');
  };
  return { ctx, a, sheet, swipe };
}

/** The bottom row's buttons by name, in order, and where the row and Close are */
async function layout(a: Page, root: string) {
  const row = a.locator(root).getByTestId('viewer-actions');
  await expect(row).toBeVisible();
  const names = await row
    .getByRole('button')
    .evaluateAll((bs) =>
      bs.filter((b) => (b as HTMLElement).offsetParent).map((b) => b.getAttribute('aria-label')),
    );
  const r = (await row.boundingBox())!;
  const close = (await a.locator(root).getByRole('button', { name: 'Close' }).boundingBox())!;
  return { names, row: r, close };
}

const closeDone = (ctx: BrowserContext) => ctx.close();

// @feature:attachments.viewer
test('phone: a picture full screen has its actions on a bottom row, shares, and a swipe up closes it', async ({
  browser,
}) => {
  const { ctx, a, sheet, swipe } = await phone(browser, 'pic');
  const png = Buffer.from(
    await a.evaluate(async () => {
      // (Tall, like a screenshot: 9:16)
      const canvas = new OffscreenCanvas(900, 1600);
      const g = canvas.getContext('2d')!;
      g.fillStyle = '#48a';
      g.fillRect(0, 0, 900, 1600);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
    }),
    'base64',
  );
  await sheet
    .getByTestId('attach-input')
    .setInputFiles([{ name: 'photo.png', mimeType: 'image/png', buffer: png }]);
  await sheet.getByRole('button', { name: 'Open photo.png' }).tap();
  const viewer = a.locator('.pswp');
  await expect(viewer.getByRole('img', { name: 'photo.png' })).toBeInViewport();

  // Share, Edit, Download, Remove at the bottom; Close at the top right.
  const { names, row, close } = await layout(a, '.pswp');
  expect(names).toEqual(['Share', 'Edit picture', 'Download', 'Remove attachment']);
  expect(row.y + row.height).toBeGreaterThan(800 - 60);
  expect(close.y).toBeLessThan(80);
  expect(close.x + close.width).toBeGreaterThan(390 - 60);
  // Each action's name under its icon (bekZmSxz).
  await expect(viewer.locator('.pswp__action-label')).toHaveText([
    'Share',
    'Edit',
    'Download',
    'Remove',
  ]);
  // A tall picture takes the full width up to the screen's height, under the buttons, in the
  // middle of the screen (bekZmSxz; with room kept for the bars it was 371 px wide, higher up).
  await expect
    .poll(async () => {
      const pic = (await viewer.getByRole('img', { name: 'photo.png' }).boundingBox())!;
      return [Math.round(pic.width), Math.abs(pic.y + pic.height / 2 - 400) <= 1.5];
    })
    .toEqual([390, true]);

  // Share hands the picture itself to the phone's share sheet; the viewer stays.
  await viewer.getByRole('button', { name: 'Share' }).tap();
  await expect
    .poll(() => a.evaluate(() => (window as unknown as { shared: string[] }).shared))
    .toEqual([`photo.png image/png ${png.length}`]);
  await expect(viewer).toBeVisible();

  // A swipe up closes it (down did already); the task stays open.
  await swipe(-320);
  await expect(viewer).toHaveCount(0);
  await expect(sheet.getByLabel('Title')).toHaveValue('Files');
  await closeDone(ctx);
});

// @feature:attachments.viewer
test('phone: a PDF full screen has its actions on a bottom row, and a swipe down from its first page closes it', async ({
  browser,
}) => {
  const { ctx, a, sheet, swipe } = await phone(browser, 'pdf');
  const file = pdf(3);
  await sheet
    .getByTestId('attach-input')
    .setInputFiles([{ name: 'contract.pdf', mimeType: 'application/pdf', buffer: file }]);
  await sheet.getByRole('button', { name: 'Open contract.pdf' }).tap();
  const viewer = a.getByTestId('file-viewer');
  await expect(viewer.getByTestId('pdf-page-count')).toHaveText('1 / 3');

  const { names, row, close } = await layout(a, '[data-testid=file-viewer]');
  expect(names).toEqual(['Share', 'Download', 'Remove attachment']);
  // Each with its name under it, as in the pictures' viewer (bekZmSxz).
  await expect(viewer.locator('.viewer-action-label')).toHaveText(['Share', 'Download', 'Remove']);
  expect(row.y + row.height).toBeGreaterThan(800 - 60);
  expect(close.y).toBeLessThan(80);
  expect(close.x + close.width).toBeGreaterThan(390 - 60);
  await viewer.getByRole('button', { name: 'Share' }).tap();
  await expect
    .poll(() => a.evaluate(() => (window as unknown as { shared: string[] }).shared))
    .toEqual([`contract.pdf application/pdf ${file.length}`]);

  // A swipe up scrolls its pages (it doesn't close); back at the first page, one down closes it.
  const pages = viewer.getByTestId('pdf-pages');
  await pages.evaluate((el) =>
    el.addEventListener('scrollend', () => (el.dataset.rested = ''), { once: true }),
  );
  await swipe(-300);
  await expect(viewer.getByTestId('pdf-page-count')).not.toHaveText('1 / 3');
  await expect(viewer).toBeVisible();
  // (Flicked, they glide on; put back meanwhile, they'd glide off the top again: 0eO9TSnX.)
  await expect(pages).toHaveAttribute('data-rested');
  await pages.evaluate((el) => el.scrollTo({ top: 0 }));
  await expect(viewer.getByTestId('pdf-page-count')).toHaveText('1 / 3');
  // A short, slow one glides back and stays open.
  await swipe(60, 40);
  await expect(viewer.getByTestId('viewer-content')).toHaveCSS('translate', 'none');
  await expect(viewer.getByTestId('pdf-page-count')).toHaveText('1 / 3');
  await swipe(320);
  await expect(viewer).toHaveCount(0);
  await expect(sheet.getByLabel('Title')).toHaveValue('Files');
  await closeDone(ctx);
});
