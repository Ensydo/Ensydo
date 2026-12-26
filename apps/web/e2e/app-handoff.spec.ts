import { expect, type BrowserContext } from '@playwright/test';
import {
  appLoginSecret,
  deriveIdentity,
  newDeviceLinkKey,
  openFromDevice,
  type DeviceLinkState,
} from '@ensydo/kernel';
import {
  emailOf,
  addTask,
  ownAddress,
  reload,
  saved,
  setUp,
  tasks,
  test,
  serverCli,
} from './helpers';

/**
 * Invited friends on Android: the join page sends the invitation to the app (lib/join-link.ts),
 * and an app opened at /app-signin signs in with the browser's session (lib/app-handoff.ts).
 * The app's side runs here in Node, as native/login.ts does it.
 */

// The link's host; the test takes only its path and token.
const cli = (...args: string[]) =>
  serverCli(args, { env: { ENSYDO_APP_URL: 'http://127.0.0.1' } }).toString();

const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 16; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36';
const LATEST = { tag: 'v1.0.0', version: '1.0.0', apk: { size: 9e6 }, published: '' };

// @feature:account.app-handoff
test('on Android, an invitation signs up in the app', async ({ browser }) => {
  const to = `e2e-app-join-${Date.now()}@example.test`;
  const link = new URL(/https?:\/\/\S+\/join#token=[\w-]+/.exec(cli('invite', to))![0]);
  const token = new URLSearchParams(link.hash.slice(1)).get('token')!;
  const ctx = await browser.newContext({ userAgent: ANDROID_UA });
  // The server offers the APK.
  await ctx.route('**/api/app/latest', (r) => r.fulfill({ json: LATEST }));
  const page = await ctx.newPage();
  await page.goto(link.pathname + link.hash);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/invited you$|^You're invited$/);
  // The app gets the invitation by its own scheme; without it, the download page.
  const href = (await page.getByTestId('join-in-app').getAttribute('href'))!;
  const origin = new URL(page.url()).origin;
  expect(href).toBe(
    `intent://join?${new URLSearchParams({ server: origin, token })}#Intent;scheme=com.ensydo.app;package=com.ensydo.app;S.browser_fallback_url=${encodeURIComponent(`${origin}/android`)};end`,
  );
  // Signing up here still works.
  await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();

  // Back from the download page once it's installed: the same invitation, for the app.
  await page.goto('/android');
  await expect(page.getByTestId('android-join').getByRole('link')).toHaveAttribute('href', href);

  // Not on a computer: there, the app comes after.
  const desk = await browser.newContext();
  await desk.route('**/api/app/latest', (r) => r.fulfill({ json: LATEST }));
  const d = await desk.newPage();
  await d.goto(link.pathname + link.hash);
  await expect(d.getByTestId('join-android')).toBeVisible();
  await expect(d.getByTestId('join-in-app')).toHaveCount(0);
  await ctx.close();
  await desk.close();
});

// @feature:account.app-handoff
test('the app opened with an invitation signs up there; its login offers the browser', async ({
  browser,
}) => {
  const to = `e2e-app-join-in-${Date.now()}@example.test`;
  const link = new URL(/https?:\/\/\S+\/join#token=[\w-]+/.exec(cli('invite', to))![0]);
  const token = new URLSearchParams(link.hash.slice(1)).get('token')!;
  const ctx = await browser.newContext({ userAgent: ANDROID_UA, ...ownAddress() });
  const page = await ctx.newPage();
  await page.goto('/support');
  const origin = new URL(page.url()).origin;
  // The Android app, as far as the web code can tell (isBundled): Capacitor's global, its
  // plugins missing. No token yet; app.openedJoin kept the invitation and its server.
  await ctx.addInitScript(
    ({ server, kept }) => {
      Object.assign(globalThis, {
        Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {} },
      });
      localStorage.setItem('ensydo:server', server);
      if (kept) localStorage.setItem('ensydo:join', kept);
    },
    { server: origin, kept: token },
  );
  await page.goto('/');
  // Straight to the join screen (not the start screen), for the invited address.
  await expect(page.getByTestId('auth-sub')).toHaveText(
    `to Ensydo on ${new URL(origin).hostname}.`,
  );
  await expect(page.getByTestId('join-email')).toHaveValue(to);
  // Already in the app: no button to go to it.
  await expect(page.getByTestId('join-in-app')).toHaveCount(0);
  await page.getByLabel('Password', { exact: true }).fill('joined-in-app');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByTestId('recovery-key')).toBeVisible();
  await ctx.close();

  // The app's login: Continue with the browser, next to the password.
  const app = await browser.newContext({ userAgent: ANDROID_UA });
  await app.addInitScript((server) => {
    Object.assign(globalThis, {
      Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {} },
    });
    localStorage.setItem('ensydo:server', server);
  }, origin);
  const p = await app.newPage();
  await p.goto('/');
  // The app doesn't know yet whether its server takes new accounts: it says Log in.
  await expect(p.getByTestId('start-login')).toHaveText('Log in');
  await p.getByTestId('start-login').click();
  // The server it uses, on a line of its own; the browser on a button of its own under the
  // password where it's the only other way, else (passkeys on, as on the runners' localhost)
  // behind More ways to log in.
  await expect(p.getByTestId('login-server')).toContainText(new URL(origin).hostname);
  const browserLogin = p.getByTestId('browser-login');
  const more = p.getByTestId('more-ways-open');
  await expect(browserLogin.or(more).first()).toBeVisible();
  if (await more.isVisible()) await more.click();
  // Its own button says Continue with the browser; among the more ways, Use the browser.
  await expect(browserLogin).toHaveText(/^\s*(Continue with the browser|Use the browser\b)/);
  await app.close();
});

// @feature:account.app-handoff
test('an invitation opened in local mode asks, then opens its account, the tasks moving in (ZOF216ix, BaHoIE74)', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const to = `e2e-local-join-${Date.now()}@example.test`;
  const link = new URL(/https?:\/\/\S+\/join#token=[\w-]+/.exec(cli('invite', to))![0]);
  const ctx = await browser.newContext(ownAddress());
  const page = await ctx.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Get started' }).click();
  await addTask(page, 'Came along');
  await saved(page);

  // Asked first: Cancel leaves everything as it was, also after a reload.
  const ask = page.getByTestId('join-ask');
  const { host } = new URL(page.url());
  await page.goto(link.pathname + link.hash);
  await expect(ask).toContainText(`Join on ${host}?`);
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
  await expect(tasks(page).filter({ hasText: 'Came along' })).toBeVisible();
  await reload(page);
  await expect(tasks(page).filter({ hasText: 'Came along' })).toBeVisible();
  await expect(ask).toHaveCount(0);

  // With a yes, the invitation's form for its address, not a note pointing to Settings; Back
  // keeps the tasks here, and the app doesn't come back to it by itself.
  await page.goto(link.pathname + link.hash);
  await ask.getByTestId('join-ask-ok').click();
  await expect(page.getByTestId('join-email')).toHaveValue(to);
  await page.getByTestId('move-cancel').click();
  await expect(tasks(page).filter({ hasText: 'Came along' })).toBeVisible();
  await reload(page);
  await expect(tasks(page).filter({ hasText: 'Came along' })).toBeVisible();
  await expect(page.getByTestId('join-email')).toHaveCount(0);

  // Opened again: the account, then the tasks move in and its recovery key comes once, at the end.
  await page.goto(link.pathname + link.hash);
  await ask.getByTestId('join-ask-ok').click();
  await expect(page.getByTestId('join-email')).toHaveValue(to);
  await page.getByLabel('Password', { exact: true }).fill('joined-from-local');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Save your recovery key' })).toBeVisible({
    timeout: 30_000,
  });
  const key = (await page.getByTestId('recovery-key').textContent())!.trim();
  await page.getByTestId('rk-next').click();
  await page.getByLabel('Recovery key', { exact: true }).fill(key);
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByTestId('sync-done-back').click();
  await expect(tasks(page).filter({ hasText: 'Came along' })).toBeVisible();
  await ctx.close();
});

// @feature:account.app-handoff
test("the app signs in with the browser's session, unlocked", async ({ page, playwright }) => {
  const name = `e2e-handoff-${Date.now()}`;
  await setUp(page, name);

  // What the app's "Continue with the browser" opens (native/login.ts startHandoff).
  const { verifier, challenge } = await appLoginSecret();
  const key = await newDeviceLinkKey();
  const state = 'e2e-state-0123456789';
  await page.goto(
    `/app-signin#${new URLSearchParams({ c: challenge, s: state, k: key.publicKey })}`,
  );
  const ask = page.getByTestId('handoff-ask');
  await expect(ask).toContainText(emailOf(name));
  // The request is out of the address bar.
  expect(new URL(page.url()).hash).toBe('');
  const answer = page.waitForResponse('**/api/auth/app-handoff');
  await ask.getByTestId('handoff-ok').click();
  const { redirect, link } = (await (await answer).json()) as { redirect: string; link: string };
  const back = new URL(redirect);
  expect(back.searchParams.get('state')).toBe(state);
  expect(back.searchParams.get('link')).toBe(link);

  // The app trades the code for a session of its own, then fetches the sealed master key.
  const api = await playwright.request.newContext({ baseURL: new URL(page.url()).origin });
  const traded = await api.post('/api/auth/app-token', {
    data: { code: back.searchParams.get('code'), verifier },
  });
  expect(traded.ok()).toBe(true);
  const { token } = (await traded.json()) as { token: string };
  const auth = { headers: { authorization: `Bearer ${token}` } };
  const me = (await (await api.get('/api/me', auth)).json()) as { email: string };
  expect(me.email).toBe(emailOf(name));
  // The browser may still be sealing it when the redirect starts: the app asks again then.
  let got = { sealed: null } as DeviceLinkState;
  await expect
    .poll(async () => {
      got = (await (await api.get(`/api/links/${link}`, auth)).json()) as DeviceLinkState;
      return !!got.sealed;
    })
    .toBe(true);
  if (!got.sealed) throw new Error('no key');
  const masterKey = await openFromDevice(got.sealed, link, key);
  expect(masterKey).toHaveLength(32);
  // The account's key: its sharing identity matches (once published; just after setup it may
  // not be yet, and the app checks only when it's there, like a device link).
  if (got.identity) expect((await deriveIdentity(masterKey)).publicKey).toBe(got.identity);
  await api.dispose();

  // The browser's own session goes on.
  await page.goto('/');
  await expect(page.getByTestId('list').first()).toBeVisible();
});

test("the extension signs in with the browser's session, ending on the page it watches", async ({
  page,
}) => {
  const name = `e2e-handoff-ext-${Date.now()}`;
  await setUp(page, name);
  // What the extension's "Continue with the browser" opens (native/login.ts startHandoff).
  const { challenge } = await appLoginSecret();
  const key = await newDeviceLinkKey();
  const state = 'e2e-state-ext-0123456789';
  await page.goto(
    `/app-signin#${new URLSearchParams({ c: challenge, s: state, k: key.publicKey, t: 'extension' })}`,
  );
  const ask = page.getByTestId('handoff-ask');
  // Named as the extension, not the phone's app.
  await expect(ask).toContainText('Sign in the extension?');
  await expect(ask).toContainText(
    `The Ensydo extension in this browser gets signed in as ${name}@`,
  );
  await expect(ask.getByTestId('handoff-ok')).toHaveText('Sign in the extension');
  await ask.getByTestId('handoff-ok').click();
  // The tab goes to the server's page with the code, whose URL the extension watches and closes
  // (not the Android app's callback).
  await page.waitForURL(/\/api\/auth\/app-done\?code=/);
  const done = new URL(page.url());
  expect(done.searchParams.get('state')).toBe(state);
  expect(done.searchParams.get('link')).toBeTruthy();
});

// @feature:account.app-handoff
test('an invitation for another server asks before the app goes there (BaHoIE74)', async ({
  browser,
}) => {
  const app = await browser.newContext({ userAgent: ANDROID_UA });
  const p = await app.newPage();
  await p.goto('/support');
  const origin = new URL(p.url()).origin;
  // Nothing may be asked of the other server before a yes.
  const asked: string[] = [];
  p.on('request', (r) => {
    if (new URL(r.url()).host === 'other.example.test') asked.push(r.url());
  });
  // The app, signed out on its server, opened with a link (Capacitor's App plugin).
  await app.addInitScript((server) => {
    const url = 'https://other.example.test/join#token=abcdefghijklmnopqrstuvwxyz012345';
    Object.assign(globalThis, {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {},
        PluginHeaders: [
          {
            name: 'App',
            methods: [
              { name: 'getLaunchUrl', rtype: 'promise' },
              { name: 'addListener', rtype: 'callback' },
            ],
          },
        ],
        nativePromise: (_plugin: string, method: string) =>
          method === 'getLaunchUrl'
            ? Promise.resolve({ url })
            : Promise.reject(new Error('not in this fake')),
        nativeCallback: () => '1',
      },
    });
    localStorage.setItem('ensydo:server', server);
  }, origin);
  await p.goto('/');
  const ask = p.getByTestId('join-ask');
  // Both named: where it leads, and the server the app uses now.
  await expect(ask).toContainText('Join on other.example.test?');
  await expect(ask).toContainText(new URL(origin).host);
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(p.getByTestId('start-login')).toBeVisible();
  const kept = await p.evaluate(() => [
    localStorage.getItem('ensydo:server'),
    localStorage.getItem('ensydo:join'),
  ]);
  expect(kept).toEqual([origin, null]);
  expect(asked).toEqual([]);
  await app.close();
});

/**
 * The app on Google Play (vRcXnnYn, lib/play-invite.ts): the server says so (`androidPlay`, on for
 * app.ensydo.com only, so faked here). The Play app's install referrer is faked as
 * InstallReferrer.kt hands it over: through the Native plugin's `installReferrer`.
 */
const onPlay = async (ctx: BrowserContext) =>
  ctx.route('**/api/auth/methods', async (r) => {
    const res = await r.fetch();
    r.fulfill({ response: res, json: { ...(await res.json()), androidPlay: true } });
  });
/** The Play app on its first start, with this install referrer (it names the server itself) */
const playApp = (ctx: BrowserContext, referrer: string) =>
  ctx.addInitScript(
    ({ referrer }) => {
      Object.assign(globalThis, {
        Capacitor: {
          isNativePlatform: () => true,
          getPlatform: () => 'android',
          Plugins: {},
          // As a real plugin's header: its listeners too (else the start waits for them).
          PluginHeaders: [
            {
              name: 'Native',
              methods: [
                { name: 'installReferrer', rtype: 'promise' },
                { name: 'addListener', rtype: 'callback' },
              ],
            },
          ],
          nativePromise: (_plugin: string, method: string) =>
            method === 'installReferrer'
              ? Promise.resolve({ referrer })
              : Promise.reject(new Error('not in this fake')),
          nativeCallback: () => '1',
        },
      });
    },
    { referrer },
  );

// @feature:platform.update
test('with the app on Play, an update of our own APK still finds the APK', async ({ browser }) => {
  const ctx = await browser.newContext({ userAgent: ANDROID_UA });
  await onPlay(ctx);
  await ctx.route('**/api/app/latest', (r) => r.fulfill({ json: LATEST }));
  const page = await ctx.newPage();
  await page.goto('/android');
  await expect(page.getByTestId('android-play')).toBeVisible();
  await expect(page.getByTestId('android-download')).toHaveCount(0);
  // As the app's offer opens it (`html_url`, crates/ensydo-server/src/releases.rs).
  await page.goto('/android?apk');
  await expect(page.getByTestId('android-download')).toHaveAttribute('href', '/api/app/latest.apk');
  await expect(page.getByTestId('android-play')).toHaveCount(0);
  await ctx.close();
});

// @feature:account.app-handoff
test('on Android with the app on Play, the invitation goes through the install into the app', async ({
  browser,
}) => {
  const to = `e2e-play-join-${Date.now()}@example.test`;
  const link = new URL(/https?:\/\/\S+\/join#token=[\w-]+/.exec(cli('invite', to))![0]);
  const token = new URLSearchParams(link.hash.slice(1)).get('token')!;
  const ctx = await browser.newContext({ userAgent: ANDROID_UA });
  await onPlay(ctx);
  const page = await ctx.newPage();
  await page.goto(link.pathname + link.hash);
  const origin = new URL(page.url()).origin;
  // Two ways on: the app first, the browser beside it; no form yet, no APK anywhere.
  const getApp = page.getByTestId('join-get-app');
  await expect(getApp).toHaveText('Get the app');
  await expect(page.getByTestId('join-in-browser')).toHaveText('Continue in the browser');
  await expect(page.getByRole('button', { name: 'Create account' })).toHaveCount(0);
  // Installed already: the intent opens it on the invitation. Else Play, with a handle.
  await expect(getApp).toHaveAttribute('href', /referrer%3Densydo_invite/);
  const href = (await getApp.getAttribute('href'))!;
  expect(href).toContain(`intent://join?${new URLSearchParams({ server: origin, token })}#Intent;`);
  const fallback = decodeURIComponent(/S\.browser_fallback_url=([^;]+);/.exec(href)![1]!);
  expect(fallback).toMatch(
    /^https:\/\/play\.google\.com\/store\/apps\/details\?id=com\.ensydo\.app&/,
  );
  const referrer = new URL(fallback).searchParams.get('referrer')!;
  expect(referrer).not.toContain(token);
  expect(new URLSearchParams(referrer).get('server')).toBe(origin);

  // Continue in the browser: today's form.
  await page.getByTestId('join-in-browser').click();
  await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();
  await expect(page.getByTestId('join-in-app')).toHaveCount(0);

  // The app Play installed, on its first start: straight on the invitation, and it signs up.
  const app = await browser.newContext({ userAgent: ANDROID_UA, ...ownAddress() });
  await playApp(app, referrer);
  const p = await app.newPage();
  await p.goto('/');
  // This build knows no server of its own, so the referrer's is another one: asked first.
  await expect(p.getByTestId('join-ask')).toContainText(`Join on ${new URL(origin).host}?`);
  await p.getByTestId('join-ask-ok').click();
  await expect(p.getByTestId('join-email')).toHaveValue(to);
  await p.getByLabel('Password', { exact: true }).fill('joined-from-play');
  await p.getByRole('button', { name: 'Create account' }).click();
  await expect(p.getByTestId('recovery-key')).toBeVisible();
  await app.close();

  // On a computer the line under the form points to Play, not to an APK.
  const desk = await browser.newContext();
  await onPlay(desk);
  const d = await desk.newPage();
  const again = new URL(/https?:\/\/\S+\/join#token=[\w-]+/.exec(cli('invite', `x-${to}`))![0]);
  await d.goto(again.pathname + again.hash);
  await expect(d.getByTestId('join-android').getByRole('link')).toHaveAttribute(
    'href',
    'https://play.google.com/store/apps/details?id=com.ensydo.app',
  );
  await expect(d.getByTestId('join-get-app')).toHaveCount(0);
  await ctx.close();
  await desk.close();
});

// @feature:account.app-handoff
test('the app Play installed from a signed-in browser opens on Continue with the browser', async ({
  browser,
}) => {
  const web = await browser.newContext();
  const w = await web.newPage();
  await w.goto('/support');
  const origin = new URL(w.url()).origin;
  await web.close();
  const app = await browser.newContext({ userAgent: ANDROID_UA });
  await playApp(app, new URLSearchParams({ ensydo_from: 'web', server: origin }).toString());
  const p = await app.newPage();
  await p.goto('/');
  await p.getByTestId('join-ask-ok').click();
  // Not the start screen (Get started would make a second, empty Ensydo): Log in, the browser
  // first, on a button of its own above the password.
  await expect(p.getByTestId('login-server')).toContainText(new URL(origin).hostname);
  await expect(p.getByTestId('browser-login')).toHaveText(/Continue with the browser/);
  await app.close();
});
