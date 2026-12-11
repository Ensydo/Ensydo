// Drives the installed app (inside.sh) over its debugging port. PHASE=first: Get started and a
// task through the quick-add command. PHASE=after: the task is still there.
// Wine's Chromium now and then loses a renderer (white window, "Target crashed"): the probe then
// connects again and reloads the page, which is what the app's data must survive anyway.
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(`${process.env.DESKTOP}/package.json`);
const { chromium } = require('@playwright/test');
const title = 'Survives the update';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let browser;
let context;
async function connect() {
  await browser?.close().catch(() => {});
  browser = undefined;
  for (let i = 0; !browser; i++) {
    try {
      browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
    } catch (err) {
      if (i > 90) throw err;
      await wait(1000);
    }
  }
  context = browser.contexts()[0];
}
async function main() {
  for (let i = 0; i < 120; i++) {
    const p = context
      .pages()
      .find((p) => p.url().startsWith('app://local/') && !p.url().endsWith('/quick-add'));
    if (p) return p;
    await wait(500);
  }
  throw new Error('no app window');
}
/** Runs `step` on the main window, again on a reloaded one if its renderer crashed. */
async function onMain(step) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await step(await main());
    } catch (err) {
      if (attempt === 3 || !/crashed|closed/.test(String(err))) throw err;
      console.log('RETRY', String(err).split('\n')[0]);
      await connect();
      await (await main()).reload().catch(() => {});
      await wait(3000);
    }
  }
}

const saved = (t) =>
  onMain((page) =>
    page.evaluate(async (t) => {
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
    }, t),
  );

await connect();
await main();
await wait(5000);
if (process.env.PHASE === 'first') {
  let fields = null;
  for (let attempt = 1; !fields; attempt++) {
    try {
      await onMain(async (page) => {
        const list = page.getByTestId('list').first();
        if (!(await list.isVisible())) {
          await page.getByRole('button', { name: 'Get started' }).click({ timeout: 60000 });
        }
        await list.waitFor({ timeout: 60000 });
        console.log('INFO', JSON.stringify(await page.evaluate(() => window.ensydoDesktop.info())));
      });
      const opened = context.waitForEvent('page', {
        predicate: (p) => p.url().endsWith('/quick-add'),
        timeout: 60000,
      });
      execSync(process.env.TRIGGER, { stdio: 'ignore', shell: '/bin/bash' });
      const quick = await opened;
      const field = quick.getByTestId('desktop-quick-add-field');
      await field.fill(`${title} #windows`);
      await field.press('Enter');
      for (let i = 0; i < 20 && !fields; i++) {
        await wait(500);
        fields = await saved(title);
      }
    } catch (err) {
      if (attempt === 3) throw err;
      console.log('RETRY', String(err).split('\n')[0]);
      await connect();
      await (await main()).reload().catch(() => {});
      await wait(3000);
    }
  }
  console.log('SAVED', JSON.stringify(fields));
  if (fields?.tags?.[0] !== 'windows') process.exit(3);
} else {
  const fields = await saved(title);
  console.log('FOUND', JSON.stringify(fields));
  if (!fields) process.exit(4);
}
await browser.close().catch(() => {});
process.exit(0);
