// Drives the built desktop app inside a Wayland session (run.sh): Get started, what the app says
// about its shortcut, then TRIGGER (the shortcut or the command) must open the quick-add window,
// and the task typed there must land in the database.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const desktop = process.env.DESKTOP;
const require = createRequire(`${desktop}/package.json`);
const { _electron } = require('@playwright/test');
const out = process.env.OUT ?? 'x';
const app = await _electron.launch({
  executablePath: require('electron'),
  args: ['--no-sandbox', `${desktop}/dist/main.cjs`],
  env: { ...process.env, ENSYDO_DESKTOP_USER_DATA: '/tmp/ud' },
});
const page = await app.firstWindow();
// A headless compositor paints no frames: no clicks that wait for them, no screenshots.
await page.getByRole('button', { name: 'Get started' }).dispatchEvent('click');
await page.getByTestId('list').first().waitFor();
await new Promise((r) => setTimeout(r, 3000));
console.log('INFO', JSON.stringify(await page.evaluate(() => window.ensydoDesktop.info())));

const opened = app.waitForEvent('window', {
  predicate: (w) => w.url().endsWith('/quick-add'),
  timeout: 15000,
});
console.log('TRIGGER', execSync(process.env.TRIGGER, { encoding: 'utf8', shell: '/bin/bash' }));
const quick = await opened;
console.log('QUICK window opened');
const title = `Added on ${out}`;
const field = quick.getByTestId('desktop-quick-add-field');
await field.fill(`${title} tomorrow #portal`);
await field.press('Enter');
await new Promise((r) => setTimeout(r, 2000));
const saved = await page.evaluate(async (t) => {
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise((ok, no) => {
      const r = indexedDB.open(name);
      r.onsuccess = () => ok(r.result);
      r.onerror = no;
    });
    if (!db.objectStoreNames.contains('records')) continue;
    const all = await new Promise((ok) => {
      const r = db.transaction('records').objectStore('records').getAll();
      r.onsuccess = () => ok(r.result);
    });
    const hit = all.find((x) => x.payload?.fields?.title === t);
    if (hit) return hit.payload.fields;
  }
  return null;
}, title);
console.log('SAVED', JSON.stringify(saved));
await app.close();
process.exit(saved?.tags?.[0] === 'portal' ? 0 : 3);
