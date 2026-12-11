/**
 * A saved attachment's notification opens the file (8rpuqrLN): on an emulator with the debug APK,
 * the app saves a file through its Downloads plugin (what attachments.ts `download` calls), then
 * the test taps the notification in the shade and checks the file opened in another app with its
 * URI, and that the app's own Open button (the plugin's `open`) does the same. Also that the
 * notification is private on the lock screen.
 *
 *   ANDROID_SERIAL=emulator-5584 pnpm -C apps/android test:download-notice [--skip-install]
 *
 * KEEP=1 leaves the file in Downloads, SHOT=<file.png> saves a screenshot of the shade.
 * No server needed: the plugin works before logging in. ENSYDO_TEST_APK picks the APK (default
 * test/out/ensydo-debug.apk, from test/build-debug.sh).
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { _android } from '@playwright/test';

const { values: args } = parseArgs({
  options: { 'skip-install': { type: 'boolean', default: false } },
});
const SERIAL = process.env.ANDROID_SERIAL;
if (!SERIAL) throw new Error('Set ANDROID_SERIAL to the emulator to use (adb devices)');
const PKG = 'com.ensydo.app';
const APK = process.env.ENSYDO_TEST_APK ?? join(import.meta.dirname, 'out/ensydo-debug.apk');
const NAME = `ensydo-dl-${Date.now()}.txt`;

/** The app's Downloads plugin (DownloadsPlugin.kt), as attachments.ts sees it. */
interface WithPlugin {
  Capacitor: {
    Plugins: {
      Downloads: {
        start(o: { name: string; type: string }): Promise<{ handle: string }>;
        write(o: { handle: string; data: string }): Promise<void>;
        finish(o: { handle: string; ok: boolean }): Promise<{ uri: string }>;
        open(o: { uri: string }): Promise<void>;
      };
    };
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);
let failed = 0;
function check(step: string, ok: boolean, detail = '') {
  if (!ok) failed++;
  log(`${ok ? 'PASS' : 'FAIL'} ${step}${detail ? `: ${detail}` : ''}`);
}
const adb = (...a: string[]) =>
  execFileSync('adb', ['-s', SERIAL!, ...a], { encoding: 'utf8', maxBuffer: 64 << 20 });
const sh = (cmd: string) => adb('shell', cmd);

/** The resumed activity's line and its intent (`dumpsys activity`), to see what opened. */
function resumed(): { component: string; intent: string } {
  const top = sh('dumpsys activity activities');
  const component = /topResumedActivity=ActivityRecord\{\S+ \S+ (\S+)/.exec(top)?.[1] ?? '';
  // The task's record of that activity carries its intent.
  const at = top.indexOf(`* Hist`);
  const intent =
    top
      .slice(Math.max(0, at))
      .split('\n')
      .find((l) => l.includes('Intent {') && l.includes('content://')) ?? '';
  return { component, intent };
}

/** Taps the node whose text is `text` in the current screen (uiautomator). */
async function tapText(text: string): Promise<boolean> {
  for (let i = 0; i < 10; i++) {
    sh('uiautomator dump /sdcard/ui.xml >/dev/null');
    const xml = sh('cat /sdcard/ui.xml');
    const node = new RegExp(
      `text="${text.replace(/[.]/g, '\\.')}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`,
    ).exec(xml);
    if (node) {
      const [x1, y1, x2, y2] = node.slice(1).map(Number) as [number, number, number, number];
      sh(`input tap ${(x1 + x2) >> 1} ${(y1 + y2) >> 1}`);
      return true;
    }
    await sleep(500);
  }
  return false;
}

/** The screen's text (uiautomator), WebView content included. */
function screenText(): string {
  sh('uiautomator dump /sdcard/ui.xml >/dev/null');
  return sh('cat /sdcard/ui.xml');
}

/**
 * The file shows its text in the app that opened it: through the "Open with" picker when more
 * than one app takes it (the emulator: Chrome and HTML Viewer for text/plain), HTML Viewer just
 * once. Proves the viewer may read it (the read grant on the URI).
 */
async function showsText(): Promise<boolean> {
  const screen = screenText();
  if (screen.includes('text="Just once"')) {
    // The list of apps, or the last one used offered on its own ("Open with HTML Viewer").
    if (screen.includes('text="HTML Viewer"')) await tapText('HTML Viewer');
    await sleep(500);
    await tapText('Just once');
  }
  for (let i = 0; i < 10; i++) {
    await sleep(500);
    if (screenText().includes('Paid in cash.')) return true;
  }
  return false;
}

async function main() {
  if (!args['skip-install']) {
    sh(`pm uninstall ${PKG} >/dev/null 2>&1 || true`);
    adb('install', '-r', '-g', APK);
  }
  sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS || true`);
  sh('cmd notification cancel_all >/dev/null 2>&1 || true');
  sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null`);
  const [device] = (await _android.devices()).filter((d) => d.serial() === SERIAL);
  if (!device) throw new Error(`No device ${SERIAL}`);
  const page = await (await device.webView({ pkg: PKG }, { timeout: 60_000 })).page();

  // What attachments.ts `download` does, with a small text file.
  const uri = await page.evaluate(async (name) => {
    const d = (globalThis as unknown as WithPlugin).Capacitor.Plugins.Downloads;
    const { handle } = await d.start({ name, type: 'text/plain' });
    await d.write({ handle, data: btoa('Paid in cash.\n') });
    return (await d.finish({ handle, ok: true })).uri;
  }, NAME);
  check('the plugin hands back the saved file', uri?.startsWith('content://') ?? false, uri);

  const notices = sh('dumpsys notification --noredact');
  const ours = notices.split('NotificationRecord').find((r) => r.includes(`tag=download`)) ?? '';
  check('a notification for the file', ours.includes(NAME));
  check('private on the lock screen', /vis=PRIVATE/.test(ours) && /publicVersion/i.test(ours));

  sh('cmd statusbar expand-notifications');
  await sleep(1000);
  // SHOT=<file.png>: a screenshot of the shade with it.
  if (process.env.SHOT) {
    await sleep(2000);
    writeFileSync(
      process.env.SHOT,
      execFileSync('adb', ['-s', SERIAL!, 'exec-out', 'screencap', '-p']),
    );
  }
  check('its row is in the shade', await tapText(NAME));
  await sleep(2500);
  let top = resumed();
  check(
    'a tap opens the file in another app',
    !top.component.startsWith(PKG) && top.intent.includes(uri),
    `${top.component} ${top.intent.trim()}`,
  );
  check('the viewer may read it: its text shows', await showsText());
  check(
    'the notification went with the tap',
    !sh('dumpsys notification --noredact').includes(NAME),
  );

  // The app's own note: Open.
  sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null`);
  await sleep(1500);
  await page.evaluate(
    (u) => (globalThis as unknown as WithPlugin).Capacitor.Plugins.Downloads.open({ uri: u }),
    uri,
  );
  await sleep(2500);
  top = resumed();
  check(
    'Open in the app opens it too',
    !top.component.startsWith(PKG) && top.intent.includes(uri),
    top.component,
  );
  check('and its text shows', await showsText());
  const refused = await page
    .evaluate(() =>
      (globalThis as unknown as WithPlugin).Capacitor.Plugins.Downloads.open({
        uri: 'content://media/external/downloads/1',
      }).then(
        () => 'opened',
        (e: Error) => e.message,
      ),
    )
    .catch((e: Error) => e.message);
  check("Open refuses files the app didn't save", refused !== 'opened', refused);

  if (!process.env.KEEP) sh(`content delete --uri ${uri} >/dev/null 2>&1 || true`);
  await device.close();
  log(failed ? `${failed} FAILED` : 'all passed');
  process.exit(failed ? 1 : 0);
}

await main();
