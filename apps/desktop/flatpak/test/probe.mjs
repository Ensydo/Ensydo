// Drives the Flatpak (inside.sh) over its debugging port. PHASE=first: Get started, the shortcut,
// a task through quick add, the FileChooser asked for. PHASE=after (updated, started again): the
// task is still there and a backup goes into the picked folder.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const require = createRequire(`${process.env.DESKTOP}/package.json`);
const { chromium } = require('@playwright/test');
const title = `Added on ${process.env.OUT}`;
const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const context = browser.contexts()[0];
const main = async () => {
  for (let i = 0; i < 60; i++) {
    const p = context
      .pages()
      .find((p) => p.url().startsWith('app://local/') && !p.url().endsWith('/quick-add'));
    if (p) return p;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('no app window');
};
const page = await main();

/** The task's row text in the main window's Inbox, or null. Not read from IndexedDB: the device's
 * storage is sealed (local-crypto.ts), so the titles there are ciphertext. */
async function saved(t) {
  const row = page.getByTestId('task').filter({ hasText: t }).first();
  try {
    await row.waitFor({ state: 'attached', timeout: 15000 });
  } catch {
    return null;
  }
  // Tags show as an icon named by them.
  const tags = await row
    .getByTestId('task-tags')
    .getAttribute('aria-label', { timeout: 1000 })
    .catch(() => null);
  return `${(await row.textContent())?.replace(/\s+/g, ' ').trim()} ${tags ?? ''}`.trim();
}

/** A backup into the folder set, through the calls the web app's backup.ts makes. */
async function backup() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const name = `ensydo-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.zip`;
  await page.evaluate(async (name) => {
    const f = window.ensydoDesktop.backupFolder;
    const { handle } = await f.create({ name, owner: 'probe' });
    await f.write({ handle, data: btoa('backup') });
    await f.close({ handle });
  }, name);
  console.log('WROTE', name);
}

if (process.env.PHASE === 'first') {
  // A headless compositor paints no frames: no clicks that wait for them, no screenshots.
  await page.getByRole('button', { name: 'Get started' }).dispatchEvent('click');
  await page.getByTestId('list').first().waitFor();
  await new Promise((r) => setTimeout(r, 3000));
  console.log('INFO', JSON.stringify(await page.evaluate(() => window.ensydoDesktop.info())));
  const opened = context.waitForEvent('page', {
    predicate: (p) => p.url().endsWith('/quick-add'),
    timeout: 15000,
  });
  console.log('TRIGGER', execSync(process.env.TRIGGER, { encoding: 'utf8', shell: '/bin/bash' }));
  const quick = await opened;
  console.log('QUICK window opened');
  const field = quick.getByTestId('desktop-quick-add-field');
  await field.fill(`${title} tomorrow #portal`);
  await field.press('Enter');
  await new Promise((r) => setTimeout(r, 2000));
  // The headless compositor never paints a frame, so requestAnimationFrame never runs and the
  // open list doesn't redraw (desktop.spec.ts checks that it does). Started again, the main window
  // reads what the quick-add window sealed: the same storage key (the keyring) in both.
  await page.reload();
  const row = await saved(title);
  console.log('SAVED', JSON.stringify(row));
  if (!row?.includes('Tags: portal')) process.exit(3);
  // Settings › Backup › Change folder: the chooser comes through the FileChooser portal. Nobody
  // answers it here; inside.sh reads the portal's log.
  console.log(
    'FOLDER',
    JSON.stringify(await page.evaluate(() => window.ensydoDesktop.backupFolder.folder())),
  );
  await backup();
  page.evaluate(() => window.ensydoDesktop.backupFolder.choose()).catch(() => undefined);
  await new Promise((r) => setTimeout(r, 3000));
} else {
  const row = await saved(title);
  console.log('STILL THERE', JSON.stringify(row));
  if (!row) process.exit(4);
  const folder = await page.evaluate(() => window.ensydoDesktop.backupFolder.folder());
  console.log('FOLDER', JSON.stringify(folder));
  // Settings shows where the picked folder really is (the Documents portal's host path), not the
  // document portal path the app writes to.
  if (folder.name !== process.env.SHOWN) {
    console.log(
      `SHOWN ${JSON.stringify(folder.name)}, expected ${JSON.stringify(process.env.SHOWN)}`,
    );
    process.exit(5);
  }
  await backup();
}
await browser.close().catch(() => undefined);
process.exit(0);
