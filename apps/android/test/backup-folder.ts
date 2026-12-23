/** Throwaway: which files stay in the backup folder across versions and installs (yxQN6s9Q). */
import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { _android, type Page } from '@playwright/test';

const { EMAIL, PASSWORD, APKS, OUT } = process.env as Record<string, string>;
const PKG = 'com.ensydo.app';
const DIR = '/sdcard/Documents';
const adb = (...a: string[]) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 64 << 20, timeout: 120_000 });
const sh = (c: string) => adb('shell', c);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function log(s: string) {
  const t = `${new Date().toISOString().slice(11, 19)} ${s}`;
  console.log(t);
  appendFileSync(`${OUT}/log.txt`, `${t}\n`);
}
function check(what: string, ok: boolean, detail = '') {
  if (!ok) failed++;
  log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`);
}
const shot = (n: string) =>
  writeFileSync(
    `${OUT}/${n}.png`,
    execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20, timeout: 60_000 }),
  );

/** name -> checksum of every file in the folder */
function files(): Map<string, string> {
  const out = sh(`cd ${DIR} && md5sum ./* 2>/dev/null || true`);
  return new Map(
    out
      .split('\n')
      .filter(Boolean)
      .map((l) => [l.slice(34).trim().replace(/^\.\//, ''), l.slice(0, 32)]),
  );
}
const show = (m: Map<string, string>) => [...m.keys()].sort().join(', ') || '(empty)';
const lost = (a: Map<string, string>, b: Map<string, string>) =>
  [...a].filter(([n, sum]) => b.get(n) !== sum).map(([n]) => n);
const added = (a: Map<string, string>, b: Map<string, string>) =>
  [...b.keys()].filter((n) => !a.has(n)).sort();

/** Taps the first node on screen whose text is one of these (any case); false if none came. */
async function tapText(words: string[], tries = 20): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    let xml = '';
    try {
      xml = sh('uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; cat /sdcard/ui.xml');
    } catch {
      // Not idle yet
    }
    for (const w of words)
      for (const m of xml.matchAll(/<node [^>]*>/g)) {
        const text = /text="([^"]*)"/.exec(m[0])?.[1] ?? '';
        const b = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(m[0]);
        if (!b || text.toLowerCase() !== w.toLowerCase()) continue;
        sh(`input tap ${((+b[1]! + +b[3]!) / 2) | 0} ${((+b[2]! + +b[4]!) / 2) | 0}`);
        return true;
      }
    await sleep(1000);
  }
  return false;
}

let device: Awaited<ReturnType<typeof _android.devices>>[number] | undefined;
/** What never answers (a web view that went away) counts as failed. */
const within = <T>(ms: number, what: string, p: Promise<T>): Promise<T> =>
  Promise.race([
    p,
    sleep(ms).then(() => {
      throw new Error(`${what}: no answer in ${ms / 1000} s`);
    }),
  ]);
async function open(): Promise<Page> {
  for (let i = 0; ; i++) {
    try {
      await within(10_000, 'close', device?.close() ?? Promise.resolve()).catch(() => {});
      sh(`am force-stop ${PKG}`);
      await sleep(2000);
      sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1`);
      await sleep(12_000);
      // Android 35's web view is older than the new version wants: 'open it anyway' on its page, for this start.
      if (process.env.API === '35' && version() === 'new') {
        shot(`anyway-${Date.now() % 1e6}`);
        sh('input tap 843 1361');
        await sleep(8000);
      }
      [device] = await within(20_000, 'devices', _android.devices());
      const view = await within(40_000, 'web view', device!.webView({ pkg: PKG }, { timeout: 35_000 }));
      const page = await within(30_000, 'page', view.page());
      await within(15_000, 'evaluate', page.evaluate(() => document.readyState));
      // The emulator's web view is older than the new version wants; it lasts for this start (sessionStorage).
      const anyway = page.locator('a.open');
      if (await within(15_000, 'visible', anyway.isVisible())) {
        log('the page about an old web view: opening anyway');
        await anyway.click({ timeout: 15_000 });
        await sleep(8000);
      }
      if (await within(15_000, 'visible', anyway.isVisible())) throw new Error('still the page about an old web view');
      log(`open: ${await within(15_000, 'evaluate', page.evaluate(() => location.pathname))}`);
      return page;
    } catch (e) {
      log(`open, try ${i + 1}: ${String(e).split('\n')[0]}`);
      shot(`open-${Date.now() % 1e6}`);
      if (i === 5) throw e;
    }
  }
}
async function login(page: Page) {
  const start = page.getByTestId('start-login');
  await page.locator('#email').or(start).first().waitFor({ timeout: 90_000 });
  if (await start.isVisible()) await start.click();
  await page.locator('#email').fill(EMAIL!);
  await page.locator('#password').fill(PASSWORD!);
  await page.locator('#password').press('Enter');
  await page.waitForFunction(() => !!localStorage.getItem('ensydo:me'), null, { timeout: 90_000 });
  await sleep(8000);
}
/** Settings, Backup: a fresh load of the page, as after a cold start. */
async function backupPage(page: Page) {
  await page.evaluate(() => {
    location.href = '/settings/backup';
  });
  await page.getByTestId('backup-folder').waitFor({ timeout: 60_000 });
}
async function pickFolder(page: Page, name: string) {
  await page.getByRole('button', { name: 'Choose folder' }).click();
  await sleep(3000);
  shot(`${name}-picker`);
  if (!(await tapText(['Use this folder']))) throw new Error('no "Use this folder"');
  if (!(await tapText(['Allow']))) throw new Error('no "Allow"');
  await done(page);
}
async function done(page: Page) {
  await page.getByTestId('backup-done').waitFor({ timeout: 90_000 });
  await sleep(1500);
}
async function backUp(page: Page) {
  await page.getByRole('button', { name: 'Back up now' }).click();
  // The last run's line goes when a new one starts.
  await page
    .getByTestId('backup-done')
    .waitFor({ state: 'detached', timeout: 5000 })
    .catch(() => {});
  await done(page);
}
function install(apk: string) {
  log(`install ${apk}: ${adb('install', '-r', `${APKS}/${apk}.apk`).trim().split('\n').pop()}`);
  // (Its question would cover the folder's.)
  sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
}
const version = () => /versionName=(\S+)/.exec(sh(`dumpsys package ${PKG}`))?.[1];
const plant = (n: string) => sh(`echo "another phone's ${n}" > "${DIR}/${n}"`);
const minute = () => sleep(61_000 - (Date.now() % 60_000));

async function main() {
  if (process.env.PART === 'second') return second();
  // 1. 0.709.0 in use, with the folder; a file of another phone shows what it did (the bug).
  install('old');
  let page = await open();
  await login(page);
  plant('ensydo-backup-2025-01-01-0800.zip');
  await backupPage(page);
  await pickFolder(page, 'old');
  await minute();
  await backUp(page);
  await minute();
  await backUp(page);
  const old = files();
  log(`0.709.0 after three backups: ${show(old)}`);
  check(
    "control: 0.709.0 deletes another phone's file (the bug is there)",
    !old.has('ensydo-backup-2025-01-01-0800.zip'),
  );
  check('0.709.0 keeps its last two', old.size === 2, String(old.size));

  // 2. More that isn't this app's: another phone's, an older one's, and a file of another name.
  plant('ensydo-backup-2025-02-02-0800.zip');
  plant('ensydo-backup-2026-12-01-0900.zip');
  plant('holiday.txt');
  const before = files();
  log(`before the update: ${show(before)}`);

  // 3. The update over it.
  sh(`am force-stop ${PKG}`);
  install('new');
  check('updated', version() === 'new', version());
  page = await open();
  await sleep(15_000);
  check(
    'the update and its first start delete nothing',
    !lost(before, files()).length,
    show(files()),
  );
  await backupPage(page);
  await page.getByRole('button', { name: 'Back up now' }).waitFor({ timeout: 30_000 });
  shot('updated');
  const runs: string[][] = [];
  for (let i = 1; i <= 3; i++) {
    await minute();
    await backUp(page);
    const now = files();
    runs.push(added(before, now));
    check(
      `new version, backup ${i}: everything from before stays`,
      !lost(before, now).length,
      `lost: ${lost(before, now).join(', ') || 'none'}; its own: ${runs.at(-1)!.join(', ')}`,
    );
  }
  check(
    'its own old ones are tidied up: two left after three',
    runs[2]!.length === 2,
    runs.map((r) => r.length).join(', '),
  );
  check(
    'the two left are the newest',
    runs[2]!.includes(runs[1]!.at(-1)!) && runs[2]!.at(-1)! > runs[1]!.at(-1)!,
  );

  // 4. A cold start between backups keeps the count.
  sh(`am force-stop ${PKG}`);
  page = await open();
  await sleep(5000);
  await backupPage(page);
  await minute();
  await backUp(page);
  check(
    'after a restart: still two of its own, the rest untouched',
    added(before, files()).length === 2 && !lost(before, files()).length,
    show(files()),
  );

}
/** 5. A second phone: a fresh install that picks the folder the first phone's files are in. */
async function second() {
  plant('ensydo-backup-2025-02-02-0800.zip');
  plant('ensydo-backup-2026-12-23-1200.zip');
  plant('ensydo-backup-2026-12-23-1201.zip');
  plant('holiday.txt');
  const first = files();
  log(`the first phone's: ${show(first)}`);
  install('new');
  const page = await open();
  await login(page);
  await backupPage(page);
  await pickFolder(page, 'second');
  for (let i = 2; i <= 4; i++) {
    await minute();
    await backUp(page);
  }
  const after = files();
  log(`the second phone after four backups: ${show(after)}`);
  shot('second');
  check(
    "the first phone's files stay",
    !lost(first, after).length,
    `lost: ${lost(first, after).join(', ') || 'none'}`,
  );
  check(
    'the second phone keeps two of its own',
    added(first, after).length === 2,
    added(first, after).join(', '),
  );

  // 6. The newest is a whole backup.
  const newest = added(first, after).at(-1)!;
  adb('pull', `${DIR}/${newest}`, `${OUT}/newest.zip`);
  log(execFileSync('unzip', ['-t', `${OUT}/newest.zip`], { encoding: 'utf8' }));
}
main()
  .catch((e) => {
    failed++;
    log(`FAIL stopped: ${e}`);
    try {
      shot('stopped');
      sh('uiautomator dump /sdcard/ui.xml >/dev/null 2>&1');
      adb('pull', '/sdcard/ui.xml', `${OUT}/stopped.xml`);
    } catch {
      // Nothing more to see
    }
  })
  .finally(() => {
    log(failed ? `${failed} failed` : 'all passed');
    process.exit(failed ? 1 : 0);
  });
