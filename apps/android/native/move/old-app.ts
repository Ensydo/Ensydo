/**
 * The Capacitor app on the emulator, filled as a person would: for move.sh, which then updates it
 * to the native app. Drives the released APK's WebView (WebView debugging is always on on the
 * emulator's userdebug system).
 *
 *   node old-app.ts sign-in <email>      logs in and waits for the first sync (ENSYDO_PASSWORD)
 *                                        (`--asked`: until it asks about the tasks made here before)
 *   node old-app.ts start-local          Get started: tasks on this phone only
 *   node old-app.ts add <title>...       new tasks in the Inbox
 *                                        ("typed => shown" when what's typed isn't its whole title)
 *   node old-app.ts write <title>        a new task typed and not added
 *   node old-app.ts log-out              out of the account, or of the profile on this phone only: it stays there
 *   node old-app.ts attach <title> <file>   a file on that task
 *   node old-app.ts sees <title>...      fails unless the app shows them
 *   node old-app.ts settle               passes its requests on until it has fetched everything
 *   node old-app.ts at <what>            where to tap for it, in its view's pixels ("540,1406"):
 *                                        a place or list of Browse by its name, `tick` the first
 *                                        task's check box, `search` the search field, open and empty
 *   node old-app.ts looks <name>         its main screens in the window as it is now, as old-<name>-<screen>.png
 *   node old-app.ts update               takes the update it offers in the account menu: its page opens
 *   node old-app.ts no-update            fails if it offers one
 *   node old-app.ts gone                 fails if anyone's tasks or session are still in its storage
 *
 * The released app allows no plain http, and the test server speaks nothing else: while this
 * runs, it passes the page's requests on to SMOKE_HOST_SERVER itself. After it, the app is
 * offline, so what `add` leaves behind hasn't been synced (`--online` passes them on there and in
 * `sees` too). OLD_SERVER is another address of the server: one with https, which the app reaches by itself.
 */
import { basename } from 'node:path';
import { _android, type AndroidWebView, type Page } from '@playwright/test';

const PKG = 'com.ensydo.app';
/** As the phone calls the server (move.sh's `adb reverse`); the page's requests to it end here. */
const PHONE_SERVER = process.env.OLD_SERVER ?? 'http://localhost:8080';
const HOST_SERVER = process.env.SMOKE_HOST_SERVER ?? 'http://127.0.0.1:8080';
const OUT = process.env.OUT ?? '.';

const all = process.argv.slice(2);
const online = all.includes('--online');
const asked = all.includes('--asked');
const [what, ...rest] = all.filter((a) => a !== '--online' && a !== '--asked');

/** Until its first tap: then a lost connection to the emulator (adb's drops now and then) ends it with
 *  this code, and move.sh may simply start it again. */
const LOST_BEFORE_START = 75;
let started = false;
process.on('uncaughtException', (e) => {
  console.error(e);
  const lost = /has been closed|device offline|ECONNRESET|socket hang up/i.test(String(e));
  process.exit(lost && !started ? LOST_BEFORE_START : 1);
});
// adb dropping while the page below is waited for throws nothing: node just has nothing left to wait for (13).
process.on('exit', () => {
  if (process.exitCode === 13 && !started) process.exitCode = LOST_BEFORE_START;
});

const say = (text: string) => console.log(`old app: ${text}`);

const [device] = await _android.devices();
if (!device) throw new Error('no emulator');
const shell = async (cmd: string) => (await device.shell(cmd)).toString().trim();
const old =
  Number(await shell('getprop ro.build.version.sdk')) < 26 && !(await shell(`pidof ${PKG}`));
// (Not with `monkey`: it lets go of the rotation, and a phone on its side stood up again.)
// (Android 8 and 9 never answer -W when the browser it opened was closed under it.)
await Promise.race([
  device.shell(
    `am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${PKG}/.MainActivity`,
  ),
  new Promise((r) => setTimeout(r, 45_000)),
]);
// Android 7 gets no WebView as new as the app wants, so it says so instead of starting, and never finishes
// loading: past that with a tap, as a person would.
for (let i = 0; old && i < 40; i++) {
  await shell('uiautomator dump /data/local/tmp/old.xml');
  const link = /text="open it anyway"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(
    await shell('cat /data/local/tmp/old.xml'),
  );
  if (link) {
    // The end of the link: it runs over two lines, with nothing of it in their middle.
    await shell(`input tap ${Number(link[1]) + 60} ${Number(link[4]) - 25}`);
    say('opened anyway, on a WebView too old for it');
    break;
  }
  await new Promise((r) => setTimeout(r, 2000));
}
// (By its process: Android 7's `ps` doesn't tell Playwright whose it is.)
// (Asked again each time: it may only be starting, or have started anew.)
let web: AndroidWebView | undefined;
for (let i = 0; !web; i++) {
  const pid = await shell(`pidof ${PKG}`);
  try {
    if (!pid) throw new Error('the old app is not running');
    const socketName = `webview_devtools_remote_${pid}`;
    web = await device.webView({ socketName }, { timeout: 15_000 });
  } catch (e) {
    if (i < 6) {
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }
    const there = 'grep devtools_remote /proc/net/unix; ps | grep ensydo; ps -A | grep ensydo';
    console.error(`its process: ${pid}\n${await shell(there)}`);
    throw e;
  }
}
say(`its WebView is there (${web.pid()})`);
// It waits for the page's load event without a limit of its own, and never sees one when the app
// shows "Please update Android System WebView" in its place.
const page = await Promise.race([
  web.page(),
  new Promise<never>((_, no) => {
    const late = () => no(new Error("the old app's page didn't load; is the WebView too old?"));
    setTimeout(late, 90_000).unref();
  }),
]);
page.setDefaultTimeout(60_000);
say(`at ${page.url()}`);

/** When the page last asked the server for something. */
const traffic = { last: 0 };
async function passOn(p: Page) {
  if (PHONE_SERVER.startsWith('https:')) return;
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Page.setBypassCSP', { enabled: true });
  await p.route(`${PHONE_SERVER}/**`, async (route) => {
    const r = route.request();
    traffic.last = Date.now();
    // (Asking for the headers fails too when the app is closed with a request still on its way.)
    try {
      const headers = await r.allHeaders();
      for (const h of ['host', 'connection', 'content-length', 'accept-encoding'])
        delete headers[h];
      const body = r.postDataBuffer();
      const res = await fetch(r.url().replace(PHONE_SERVER, HOST_SERVER), {
        method: r.method(),
        headers,
        body: body ? new Uint8Array(body) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
      const answer = Object.fromEntries(res.headers);
      for (const h of ['content-encoding', 'content-length', 'transfer-encoding']) delete answer[h];
      answer['access-control-allow-origin'] ??= 'https://localhost';
      await route.fulfill({
        status: res.status,
        headers: answer,
        body: Buffer.from(await res.arrayBuffer()),
      });
    } catch {
      await route.abort().catch(() => {});
    }
  });
}

/** The Inbox, from wherever the app opened. */
async function inbox() {
  await page.getByTestId('fab-add').waitFor();
  if ((await page.getByRole('heading', { level: 1 }).first().textContent())?.trim() === 'Inbox')
    return;
  await page.getByTestId('fab-go').click();
  await page.getByText('Inbox', { exact: true }).last().click();
}

let at = '';
const title = (t: string) => page.getByText(t, { exact: true }).first();

try {
  const getStarted = page.getByRole('button', { name: 'Get started' });
  const first =
    what === 'sign-in'
      ? page.getByTestId('start-login').or(page.locator('#email')).first()
      : what === 'start-local' || what === 'gone'
        ? getStarted
        : // (A wide window has a sidebar and no +.)
          page.getByTestId(what === 'looks' ? 'task-title' : 'fab-add').first();
  // On an older WebView than it wants it says so first, with a link past that (Android 7 gets no newer one).
  const anyway = page.locator('a.open:visible');
  await first.or(anyway).first().waitFor();
  if (await anyway.isVisible()) await anyway.click();
  await first.waitFor();
  started = true;
  if (what === 'sign-in') {
    await passOn(page);
    // Straight after a log-out it's at the log-in already.
    if (!(await page.locator('#email').isVisible())) await page.getByTestId('start-login').click();
    const server = page.locator('#server');
    const change = page.getByTestId('login-server-change');
    // Another server is behind More ways, or a button of its own when it's the only way there is.
    const other = page.getByTestId('other-server');
    const more = page.getByRole('button', { name: 'More ways to log in' });
    await server.or(change).or(other).or(more).first().waitFor();
    if (await more.isVisible()) await more.click();
    if (!(await server.isVisible())) await change.or(other).first().click();
    await server.fill(PHONE_SERVER);
    await page.locator('#email').fill(rest[0]!);
    await page.locator('#password').fill(process.env.ENSYDO_PASSWORD!);
    await page.locator('#password').press('Enter');
    await page.waitForFunction(() => !!localStorage.getItem('ensydo:me'));
    if (asked) {
      // Left unanswered, as somebody does who closes the app there.
      await page.getByTestId('local-tasks').waitFor({ timeout: 180_000 });
    } else {
      await inbox();
      await title('Task from the CLI').waitFor({ timeout: 180_000 });
    }
  } else if (what === 'start-local') {
    await getStarted.click();
    await inbox();
  } else if (what === 'add') {
    if (online) await passOn(page);
    await inbox();
    for (const wanted of rest) {
      const [t = '', shown = t] = wanted.split(' => ');
      await page.getByTestId('fab-add').click();
      const card = page.getByTestId('new-task-sheet').or(page.getByTestId('new-task-card')).first();
      await card.getByLabel('Title').fill(t);
      await card.getByLabel('Title').press('Enter');
      await card.waitFor({ state: 'hidden' });
      await title(shown).waitFor();
    }
  } else if (what === 'write') {
    await inbox();
    await page.getByTestId('fab-add').click();
    const card = page.getByTestId('new-task-sheet').or(page.getByTestId('new-task-card')).first();
    await card.getByLabel('Title').fill(rest[0]!);
  } else if (what === 'log-out') {
    await inbox();
    await page.getByTestId('fab-places').click();
    await page.getByTestId('nav-menu-places').getByTestId('sidebar-account').click();
    await page.getByTestId('account-sheet').getByTestId('logout').click();
    // An account's asks first.
    const ask = page.getByRole('alertdialog');
    const start = page.locator('#email').or(page.getByTestId('start-go')).or(getStarted).first();
    await start.or(ask).first().waitFor();
    if (await ask.isVisible()) await ask.getByRole('button', { name: 'Log out' }).click();
    await start.waitFor();
  } else if (what === 'update' || what === 'no-update') {
    // Its question to the server is on its way since the start.
    const sheet = page.getByTestId('account-sheet');
    // Still there when somebody comes back from the browser.
    if (!(await sheet.isVisible())) {
      const offers = page.waitForTimeout(15_000);
      await inbox();
      await offers;
      await page.getByTestId('fab-places').click();
      await page.getByTestId('nav-menu-places').getByTestId('sidebar-account').click();
    }
    await sheet.getByTestId('logout').waitFor();
    const run = sheet.getByTestId('update-run');
    if (what === 'update') {
      await run.waitFor();
      await device.screenshot({ path: `${OUT}/old-app-offers.png` });
      await run.click();
    } else {
      if (await run.isVisible()) throw new Error('it offers an update');
      await device.screenshot({ path: `${OUT}/old-app-offers-none.png` });
    }
  } else if (what === 'attach') {
    await inbox();
    // Get started's guide points at the first task, and lies over the ones below it.
    const guide = page.getByTestId('guide');
    const shown = await guide.waitFor({ timeout: 5000 }).then(
      () => true,
      () => false,
    );
    if (shown) {
      await guide.getByRole('button', { name: 'Skip' }).click();
      await guide.waitFor({ state: 'hidden' });
    }
    await page.getByTestId('task-title').filter({ hasText: rest[0]! }).first().click();
    await page.getByTestId('attach-input').first().setInputFiles(rest[1]!);
    await title(basename(rest[1]!)).waitFor();
    // The task's card lies over the page's buttons, also at the next start: one Escape ends the
    // typing, the next closes it.
    const add = page.getByTestId('fab-add');
    for (let i = 0; i < 4 && !(await add.isVisible()); i++) {
      await page.keyboard.press('Escape');
      await add.waitFor({ timeout: 3000 }).catch(() => {});
    }
    await add.waitFor();
  } else if (what === 'sees') {
    if (online) await passOn(page);
    await inbox();
    for (const t of rest) await title(t).waitFor();
  } else if (what === 'settle') {
    await passOn(page);
    traffic.last = Date.now();
    const until = Date.now() + 240_000;
    while (Date.now() - traffic.last < 12_000 && Date.now() < until) await page.waitForTimeout(500);
  } else if (what === 'at') {
    let target;
    if (rest[0] === 'tick') {
      target = page.locator('main').getByRole('checkbox', { name: 'Mark as done' }).first();
    } else if (rest[0] === 'search') {
      // Pressed again, the card of Go to becomes the search.
      await page.getByTestId('fab-go').click();
      await page.getByTestId('nav-menu-go').waitFor();
      await page.getByTestId('fab-go').click();
      target = page.getByTestId('fs-input');
    } else {
      await page.getByTestId('fab-places').click();
      target = page
        .getByTestId('nav-menu-places')
        .getByTestId('all-lists-box')
        .getByRole('link', {
          name: new RegExp(`^${rest[0]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
        })
        .first();
      await target.scrollIntoViewIfNeeded();
    }
    await target.waitFor();
    await page.waitForTimeout(1000);
    const box = (await target.boundingBox())!;
    // In the view's own pixels, not a share of its height: innerHeight can count the bar below it too.
    const ratio = await page.evaluate(() => devicePixelRatio);
    const px = (css: number) => Math.round(css * ratio);
    at = `${px(box.x + box.width / 2)},${px(box.y + box.height / 2)}`;
  } else if (what === 'looks') {
    // A link of its own page, as the sidebar's are: it has one only where the window is wide.
    const go = async (path: string) => {
      await page.evaluate((href) => {
        const a = document.body.appendChild(document.createElement('a'));
        a.href = href;
        a.click();
        a.remove();
      }, path);
      await page.waitForTimeout(2500);
    };
    const look = (screen: string) =>
      device.screenshot({ path: `${OUT}/old-${rest[0]}-${screen}.png` });
    await page.waitForTimeout(4000);
    await go('/');
    await look('inbox');
    for (const [task, screen] of [
      ['Call the dentist', 'card'],
      ['Write the launch announcement', 'notes'],
    ] as const) {
      if (screen === 'notes') {
        await go('/upcoming');
        await look('upcoming');
      }
      await page.getByTestId('task-title').filter({ hasText: task }).first().click();
      await page.waitForTimeout(2500);
      await look(screen);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(800);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(1200);
    }
    for (const view of ['today', 'calendar', 'settings']) {
      await go(`/${view}`);
      await look(view);
    }
    await go('/');
  } else if (what === 'gone') {
    // Names only: it must hold nobody's any more.
    const left = await page.evaluate(async () => [
      ...(await indexedDB.databases()).map((d) => d.name!).filter((n) => n.startsWith('ensydo-')),
      ...['ensydo:me', 'ensydo:me-private', 'ensydo:token', 'ensydo:token-ks'].filter(
        (k) => localStorage.getItem(k) !== null,
      ),
    ]);
    if (left.length > 0) throw new Error(`still there: ${left.join(', ')}`);
  } else {
    throw new Error(`what is ${what}?`);
  }
  // Its writes are on the disk before the app is stopped.
  await page.waitForTimeout(3000);
  say(`${what} done`);
  // The last line, for move.sh to read.
  if (at) console.log(at);
} catch (e) {
  await page.screenshot({ path: `${OUT}/old-app-failed.png` }).catch(() => {});
  throw e;
} finally {
  await device.close();
}
// The `am start -W` above may still be waited for.
process.exit(0);
