// flash.sh's main process (Electron for Windows in Wine): the built app (FLASH_DIST/main.cjs),
// then, in the dark theme, the window minimized and restored a few times, the screen grabbed
// right after each restore. Chromium shows the window's background there until the page paints
// again: white by default, the flash of aFmHElwN. Result lines to FLASH_OUT/result.txt.
import { app, BrowserWindow, desktopCapturer, screen } from 'electron';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

await import(pathToFileURL(`${process.env.FLASH_DIST}/main.cjs`).href);
const out = process.env.FLASH_OUT;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const lines = [];
const report = (line) => {
  lines.push(line);
  writeFileSync(`${out}/result.txt`, lines.join('\n') + '\n');
};

/** The window's mean brightness (0-255) on screen right now; the first grab saved as a PNG. */
async function brightness(win, name) {
  const [src] = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: screen.getPrimaryDisplay().size,
  });
  const img = src.thumbnail;
  const { width, height } = img.getSize();
  const b = win.getContentBounds();
  const px = img.toBitmap();
  let sum = 0;
  let n = 0;
  for (let y = b.y; y < Math.min(height, b.y + b.height); y += 8) {
    for (let x = b.x; x < Math.min(width, b.x + b.width); x += 8) {
      const i = (y * width + x) * 4;
      sum += (px[i] + px[i + 1] + px[i + 2]) / 3;
      n++;
    }
  }
  if (name) writeFileSync(`${out}/${name}.png`, img.toPNG());
  return Math.round(sum / n);
}

void app.whenReady().then(async () => {
  try {
    let win;
    for (let i = 0; i < 120 && !(win && !win.webContents.isLoading()); i++) {
      win = BrowserWindow.getAllWindows().find((w) => w.isVisible());
      await wait(1000);
    }
    await wait(4000);
    await win.webContents.executeJavaScript(
      `[...document.querySelectorAll('button')].find((b) => /Get started/.test(b.textContent))?.click();
       localStorage.setItem('ensydo:theme', 'dark');`,
    );
    await wait(3000);
    win.webContents.reload();
    await wait(8000);
    const page = await brightness(win, 'page');
    report(`page ${page} background ${win.getBackgroundColor()}`);
    for (let i = 0; i < 4; i++) {
      win.minimize();
      await wait(1000);
      win.restore();
      report(`restored ${await brightness(win, i ? '' : 'restored')}`);
      await wait(1000);
    }
  } catch (err) {
    report(`error ${err.stack}`);
  }
  app.exit(0);
});
