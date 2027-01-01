/**
 * dev/smoke.ts for Firefox: loads dist-firefox into a stock Firefox against a test server and goes
 * through logging in with email and password (an account made over the e2e server's API,
 * dev/account.ts) and setting up as a password account does (the recovery key), saving an article
 * from the popup (its text as Markdown), the background page syncing it (an iframe in the
 * background script's page, Firefox has no offscreen documents), the popup's second opening and
 * ticking the task off, then one-click (saved as the popup opens, Undo), and after logging out,
 * "Continue with the browser" (signed in and unlocked).
 *
 *   TEST_INSTANCE=n dev/e2e-server.sh   # API on 8790 + 10·n
 *   ENSYDO_DEFAULT_SERVER=http://127.0.0.1:<port> pnpm --filter @ensydo/extension build
 *   FIREFOX=<firefox binary> SERVER=http://127.0.0.1:<port> \
 *     pnpm --filter @ensydo/extension exec tsx dev/smoke-firefox.ts
 *
 * A stock Firefox (Playwright's own opens no extension pages): the tarball from
 * https://download.mozilla.org/?product=firefox-latest&os=linux64 unpacked anywhere.
 * WebDriver can't script extension pages in Firefox (they're privileged), so the extension's pages
 * are driven over the remote debugging protocol, like about:debugging does; web pages (the
 * article, the login) with Playwright.
 */
import { expect, firefox } from '@playwright/test';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { passwordAccount, PASSWORD } from './account';
import { ARTICLE, ARTICLE_TITLE, checkDescription } from './article';

const dist = fileURLToPath(new URL('../dist-firefox', import.meta.url));
const server = process.env.SERVER ?? 'http://127.0.0.1:8790';
const port = 6100 + Math.floor(Math.random() * 800);

type Message = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A client of Firefox's remote debugging protocol: length-prefixed JSON packets. */
function debuggerClient(port: number) {
  const socket = connect(port, '127.0.0.1');
  let buffer = Buffer.alloc(0);
  const listeners = new Set<(m: Message) => void>();
  socket.on('data', (data) => {
    buffer = Buffer.concat([buffer, data as Buffer]);
    for (;;) {
      const colon = buffer.indexOf(':');
      if (colon < 0) return;
      const length = Number(buffer.subarray(0, colon).toString());
      if (buffer.length < colon + 1 + length) return;
      const message = JSON.parse(buffer.subarray(colon + 1, colon + 1 + length).toString());
      buffer = buffer.subarray(colon + 1 + length);
      for (const listener of [...listeners]) listener(message);
    }
  });
  /** The next message matching `match` */
  const next = (match: (m: Message) => boolean) =>
    new Promise<Message>((resolve, reject) => {
      const listener = (m: Message) => {
        if (!match(m)) return;
        listeners.delete(listener);
        if (m.error) reject(new Error(`${m.error}: ${m.message}`));
        else resolve(m);
      };
      listeners.add(listener);
    });
  const send = (packet: { to: string; type: string } & Message) => {
    const json = Buffer.from(JSON.stringify(packet));
    socket.write(`${json.length}:`);
    socket.write(json);
  };
  const request = (packet: { to: string; type: string } & Message) => {
    const reply = next((m) => m.from === packet.to);
    send(packet);
    return reply;
  };
  /**
   * Evaluates `text` in a document's console. Its result comes as an event after the reply,
   * often in the same packet batch: both are watched for from the start.
   */
  const evaluate = (consoleActor: string, text: string) =>
    new Promise<Message>((resolve, reject) => {
      let id: string | undefined;
      const results = new Map<string, Message>();
      const listener = (m: Message) => {
        if (m.type === 'evaluationResult') results.set(m.resultID, m);
        else if (m.from === consoleActor && id === undefined) {
          if (m.error) {
            listeners.delete(listener);
            reject(new Error(`${m.error}: ${m.message}`));
            return;
          }
          id = m.resultID;
        }
        if (id !== undefined && results.has(id)) {
          listeners.delete(listener);
          resolve(results.get(id)!);
        }
      };
      listeners.add(listener);
      send({ to: consoleActor, type: 'evaluateJSAsync', text });
    });
  return { listeners, next, request, evaluate, close: () => socket.end() };
}

// The popup reads the page's address, which Firefox shows it after a click on the icon
// (activeTab). The test opens the popup in a tab, so a copy of the add-on may see all tabs.
const addonDir = mkdtempSync(join(tmpdir(), 'ext-ff-dist-'));
cpSync(dist, addonDir, { recursive: true });
const manifest = JSON.parse(readFileSync(join(addonDir, 'manifest.json'), 'utf8'));
manifest.permissions.push('tabs');
writeFileSync(join(addonDir, 'manifest.json'), JSON.stringify(manifest));

const context = await firefox.launchPersistentContext(mkdtempSync(join(tmpdir(), 'ext-ff-')), {
  channel: 'moz-firefox',
  executablePath: process.env.FIREFOX,
  headless: true,
  args: ['-start-debugger-server'],
  firefoxUserPrefs: {
    'devtools.debugger.remote-enabled': true,
    'devtools.debugger.remote-port': port,
    'devtools.debugger.prompt-connection': false,
    'devtools.chrome.enabled': true,
  },
});
const client = debuggerClient(port);
try {
  await client.next((m) => !!m.applicationType);
  const root = await client.request({ to: 'root', type: 'getRoot' });
  const installed = await client.request({
    to: root.addonsActor,
    type: 'installTemporaryAddon',
    addonPath: addonDir,
  });
  const { addons } = await client.request({ to: 'root', type: 'listAddons' });
  const addon = (addons as Message[]).find((a) => a.id === installed.addon.id)!;
  const watcher = await client.request({ to: addon.actor, type: 'getWatcher' });
  /** The extension's documents: the background script's page, its tabs */
  const targets: { url: string; consoleActor: string }[] = [];
  client.listeners.add((m) => {
    if (m.type === 'target-available-form') targets.push(m.target);
  });
  await client.request({ to: watcher.actor, type: 'watchTargets', targetType: 'frame' });

  const { evaluate } = client;
  let calls = 0;
  /** Runs `code` (a function's source, maybe async) in a document of the extension. */
  async function run<T>(actor: string, code: string): Promise<T> {
    const key = `__smoke${calls++}`;
    const started = await evaluate(
      actor,
      `globalThis.${key} = undefined; Promise.resolve().then(${code}).then(
        (r) => (globalThis.${key} = JSON.stringify({ r })),
        (e) => (globalThis.${key} = JSON.stringify({ e: String(e) })))`,
    );
    if (started.exception) throw new Error(started.exceptionMessage);
    for (;;) {
      const { result } = await evaluate(actor, `globalThis.${key}`);
      if (typeof result === 'string') {
        const { r, e } = JSON.parse(result);
        if (e) throw new Error(e);
        return r as T;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  async function until(actor: string, code: string, what: string, timeout = 20_000) {
    const end = Date.now() + timeout;
    while (!(await run<boolean>(actor, code))) {
      if (Date.now() > end) {
        const page = await run<string>(
          actor,
          `() => document.body?.innerText.slice(0, 1000) + '\\n' + [...document.querySelectorAll('input, button[type=submit]')].map((i) => i.id + '=' + i.value + (i.disabled ? ' (disabled)' : '')).join(', ')`,
        );
        throw new Error(`Timed out: ${what}. The page:\n${page}`);
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  async function target(match: RegExp) {
    await expect.poll(() => targets.findLast((t) => match.test(t.url))).toBeTruthy();
    return targets.findLast((t) => match.test(t.url))!.consoleActor;
  }

  const background = await target(/_generated_background_page\.html$/);
  /** Opens a page of the extension in a tab; its console */
  async function open(page: string) {
    const before = targets.length;
    await run(background, `() => chrome.tabs.create({ url: ${JSON.stringify(page)} })`);
    const name = page.replace(/[.?].*/, '');
    await expect
      .poll(() => targets.slice(before).some((t) => t.url.includes(`/${name}`)))
      .toBe(true);
    return targets.slice(before).find((t) => t.url.includes(`/${name}`))!.consoleActor;
  }
  // In the pages: a button or input by its text or label, and how Svelte sees typing.
  const helpers = `
    const text = () => document.body?.innerText ?? '';
    const button = (re) => [...document.querySelectorAll('button')].find((b) => re.test(b.textContent));
    const field = (re) => {
      const label = [...document.querySelectorAll('label')].find((l) => re.test(l.textContent));
      return label?.control ?? document.getElementById(label?.htmlFor);
    };
    const type = (el, value) => {
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    // Buttons enable once Svelte has seen the input.
    const settle = () => new Promise((r) => setTimeout(r, 100));`;
  const inPage = (body: string) => `async () => { ${helpers} ${body} }`;

  const article = await context.newPage();
  // On this page only: intercepting the context's requests holds up the tabs the extension opens.
  await article.route(`${server}/articles/*`, (route) =>
    route.fulfill({ contentType: 'text/html', body: ARTICLE }),
  );
  await article.goto(`${server}/articles/one`);
  // (A pattern with a port matches nothing in Firefox: no `url` query.)
  const tabId = await run<number>(
    background,
    `async () => (await chrome.tabs.query({})).find((t) => t.url === '${server}/articles/one').id`,
  );

  // Logged out, the popup says so.
  let popup = await open(`popup.html?tab=${tabId}`);
  await until(popup, inPage(`return !!button(/^Log in$/)`), 'the popup asks to log in');

  // Logging in with the password, which also unlocks: straight to the new account's recovery key.
  const user = `clipper-ff-${Date.now()}`;
  const email = `${user}@example.test`;
  await passwordAccount(server, email);
  const app = await open('app.html');
  await until(app, inPage(`return !!field(/^Email$/)`), 'the login screen');
  await run(
    app,
    inPage(`type(field(/^Email$/), ${JSON.stringify(email)});
      type(field(/^Password$/), ${JSON.stringify(PASSWORD)});
      await settle();
      document.querySelector('[data-testid=login-submit]').click();`),
  );
  await until(
    app,
    inPage(`return !!document.querySelector('[data-testid=recovery-key]')`),
    'the recovery key',
  );
  await run(
    app,
    inPage(`const key = document.querySelector('[data-testid=recovery-key]').textContent.trim();
      document.querySelector('[data-testid=rk-next]').click();
      await settle();
      type(field(/^Recovery key$/), key);
      await settle();
      button(/^Finish setup$/).click();`),
  );
  await until(
    app,
    inPage(`return /Inbox/.test(document.querySelector('[data-testid=list]')?.textContent ?? '')`),
    'the app after setup',
  );
  console.log('logged in and set up');

  // Saving from the popup: the article's text in the description.
  popup = await open(`popup.html?tab=${tabId}`);
  await until(popup, inPage(`return !!button(/Save this page/)`), 'the Save button');
  await run(
    popup,
    inPage(`globalThis.queued = [];
      chrome.storage.onChanged.addListener((changes) => {
        for (const [key, change] of Object.entries(changes))
          if (key.startsWith('q:') && change.newValue) globalThis.queued.push(change.newValue);
      });
      button(/Save this page/).click();`),
  );
  await until(popup, inPage(`return text().includes('Saved to Inbox')`), 'Saved');
  await until(popup, `() => globalThis.queued.some((q) => q.body)`, 'the queued page');
  const body = await run<string>(popup, `() => globalThis.queued.find((q) => q.body).body`);
  checkDescription(body);
  console.log(`description: ${body.length} characters of Markdown`);
  // Applied and synced by the background page (the iframe): in the snapshot's Today.
  await until(
    popup,
    inPage(`return !!button(new RegExp('^' + ${JSON.stringify(ARTICLE_TITLE)} + '$'))`),
    'the saved page in Today',
  );
  await until(
    background,
    `() => !document.querySelector('iframe')`,
    'the background page closing after its run',
  );
  console.log('synced by the background page');

  // Again on the same page: not saved twice. Ticked off in Today: gone from the next snapshot.
  popup = await open(`popup.html?tab=${tabId}`);
  await until(popup, inPage(`return text().includes('Already in your tasks')`), 'Already saved');
  await run(popup, inPage(`document.querySelector('[aria-label^="Mark as done"]').click()`));
  await until(
    popup,
    inPage(`return !button(new RegExp('^' + ${JSON.stringify(ARTICLE_TITLE)} + '$'))`),
    'the ticked task gone from Today',
  );

  // One-click: switched on in the settings, opening the popup saves at once (a tick on the icon).
  await run(
    popup,
    inPage(`document.querySelector('[aria-label="Settings"]').click();
      await settle();
      document.getElementById('clip-one-click').click();`),
  );
  await until(
    background,
    `async () => (await chrome.storage.local.get('settings')).settings?.oneClick === true`,
    'one-click saved in the settings',
  );
  await article.goto(`${server}/articles/two`);
  popup = await open(`popup.html?tab=${tabId}`);
  await until(popup, inPage(`return text().includes('Saved to Inbox')`), 'saved on opening');
  if (await run<boolean>(popup, inPage(`return !!button(/Save this page/)`)))
    throw new Error('the Save button showed with one-click on');
  await until(
    background,
    `async () => (await chrome.action.getBadgeText({ tabId: ${tabId} })) === '✓'`,
    'the tick on the icon',
  );
  await run(popup, inPage(`button(/^Undo$/).click()`));
  await until(popup, inPage(`return text().includes('Removed')`), 'undone');
  console.log('one-click: saved on opening, undone');

  // "Continue with the browser" (JQMouu1R): the web app signed in in this Firefox, the extension
  // logged out; one click in the web tab signs it in, unlocked (no password asked), as in Chromium.
  const web = await context.newPage();
  await web.goto(server);
  await web.getByRole('button', { name: 'Log in or sign up' }).click();
  // The password logs in and unlocks.
  await web.getByLabel('Email').fill(email);
  await web.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await web.getByTestId('login-submit').click();
  await expect(web.getByTestId('list').first()).toBeVisible({ timeout: 20_000 });

  // Logging out starts the app's page over: a new document (its own file, not "file not found").
  const beforeLogout = targets.length;
  await run(
    app,
    inPage(`const account = document.querySelector('button[aria-label^="Account"]');
      account.focus();
      account.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      const item = () => [...document.querySelectorAll('[role=menuitem]')].find((i) => /^Log out$/.test(i.textContent.trim()));
      for (let n = 0; n < 50 && !item(); n++) await settle();
      item().click();`),
  );
  await expect
    .poll(() => targets.slice(beforeLogout).find((t) => /moz-extension:/.test(t.url)), {
      timeout: 20_000,
    })
    .toBeTruthy();
  const loggedOut = targets.slice(beforeLogout).findLast((t) => /moz-extension:/.test(t.url))!;
  await until(
    loggedOut.consoleActor,
    inPage(`return !!document.querySelector('[data-testid=browser-login]')`),
    'the login screen with Continue with the browser',
  );
  const left = await run<string>(
    loggedOut.consoleActor,
    `async () => JSON.stringify({
      databases: (await indexedDB.databases()).map((d) => d.name),
      snapshot: (await chrome.storage.local.get('snapshot')).snapshot ?? null,
    })`,
  );
  expect(JSON.parse(left), 'left after logging out').toEqual({ databases: [], snapshot: null });
  console.log('logged out: nothing left');
  const [signin] = await Promise.all([
    context.waitForEvent('page'),
    run(
      loggedOut.consoleActor,
      inPage(`document.querySelector('[data-testid=browser-login]').click()`),
    ),
  ]);
  const unlock = signin.getByLabel('Password', { exact: true });
  const ask = signin.getByTestId('handoff-ask');
  await expect(unlock.or(ask)).toBeVisible({ timeout: 20_000 });
  if (await unlock.isVisible()) {
    await unlock.fill(PASSWORD);
    await signin.getByRole('button', { name: 'Unlock', exact: true }).click();
  }
  await expect(ask).toContainText('Sign in the extension?');
  await ask.getByTestId('handoff-ok').click();
  await expect.poll(() => signin.isClosed(), { timeout: 20_000 }).toBe(true);
  await until(
    loggedOut.consoleActor,
    inPage(`return /Inbox/.test(document.querySelector('[data-testid=list]')?.textContent ?? '')
      && !field(/^Password$/)`),
    'the extension signed in and unlocked',
  );
  console.log('continue with the browser: signed in and unlocked');
  console.log('Firefox smoke test passed');
} finally {
  client.close();
  await context.close();
}
