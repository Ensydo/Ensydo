/**
 * Loads the built extension (dist) into Chromium against a test server and goes through it:
 * logging in with email and password (an account made over the e2e server's API, dev/account.ts)
 * and setting up as a password account does (the recovery key, then the optional passkey step),
 * saving an article with the popup's Save button (its text as Markdown in the description), the
 * popup's second opening on the same page, ticking it off in Today (and the web app, signed in
 * elsewhere, showing the saved page), then one-click (saved as the popup opens, Undo), the list
 * for new tasks (a typed task and a saved page go there), and after logging out, signing in with
 * the browser's session ("Continue with the browser"): signed in and unlocked. Firefox:
 * dev/smoke-firefox.ts.
 *
 *   TEST_INSTANCE=n dev/e2e-server.sh   # API on 8790 + 10·n
 *   ENSYDO_DEFAULT_SERVER=http://127.0.0.1:<port> pnpm --filter @ensydo/extension build
 *   SERVER=http://127.0.0.1:<port> pnpm --filter @ensydo/extension exec tsx dev/smoke.ts
 *
 * The page it saves is dev/article.ts's.
 */
import { chromium, expect, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { passwordAccount, PASSWORD } from './account';
import { ARTICLE, checkDescription } from './article';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const server = process.env.SERVER ?? 'http://127.0.0.1:8790';
const shots = process.env.SHOTS ?? tmpdir();
const user = `clipper-${Date.now()}`;
const email = `${user}@example.test`;
await passwordAccount(server, email);

/** The login screen's email and password, then Log in. */
async function logIn(page: Page) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByTestId('login-submit').click();
}

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'ext-')), {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
});
/** The third page's own title, to tell it from the others in a list (nfs7UDQR) */
const THREE = 'Reading list: three';
await context.route(`${server}/articles/*`, (route) =>
  route.fulfill({
    contentType: 'text/html',
    body: route.request().url().endsWith('/three')
      ? ARTICLE.replace(/<title>[^<]*<\/title>/, `<title>${THREE}</title>`)
      : ARTICLE,
  }),
);
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const id = new URL(worker.url()).host;
  const url = (page: string) => `chrome-extension://${id}/${page}`;
  const errors: string[] = [];
  const watch = (page: Page) => {
    page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
    page.on('response', (r) => {
      if (r.status() >= 400)
        errors.push(`${page.url()}: ${r.status()} ${r.request().resourceType()} ${r.url()}`);
    });
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`${page.url()}: ${m.text()}`);
    });
  };

  // Logged out, the popup says so.
  const article = await context.newPage();
  await article.goto(`${server}/articles/one`);
  const tabId = await worker.evaluate(
    async (u) => (await chrome.tabs.query({ url: u }))[0]!.id!,
    `${server}/articles/one`,
  );
  const popup = async () => {
    const p = await context.newPage();
    watch(p);
    await p.setViewportSize({ width: 400, height: 600 });
    const start = Date.now();
    await p.goto(url(`popup.html?tab=${tabId}`));
    return { p, start };
  };
  let { p } = await popup();
  await expect(p.getByRole('button', { name: 'Log in' })).toBeVisible();
  await p.close();

  // Logging in with the password, which also unlocks: straight to the new account's recovery key.
  const app = await context.newPage();
  watch(app);
  await app.goto(url('app.html'));
  await expect(app.getByLabel('Email')).toBeVisible({ timeout: 20_000 });
  await logIn(app);
  const key = (await app.getByTestId('recovery-key').textContent())!.trim();
  await app.getByTestId('rk-next').click();
  await app.getByLabel('Recovery key', { exact: true }).fill(key);
  await app.getByRole('button', { name: 'Finish setup' }).click();
  // "Log in faster next time" where the browser can make passkeys: skipped.
  const passkeyStep = app.getByTestId('passkey-step');
  const inbox = app.locator('[data-testid=list][data-inbox]').first();
  await expect(inbox.or(passkeyStep)).toBeVisible({ timeout: 20_000 });
  if (await passkeyStep.isVisible()) await passkeyStep.getByTestId('passkey-step-skip').click();
  await expect(inbox).toBeVisible();
  console.log('logged in and set up');

  // Opening the popup doesn't save; the Save button (focused: Enter) does.
  const opened = await popup();
  p = opened.p;
  await expect(p.getByRole('button', { name: /Save this page/ })).toBeFocused();
  await expect(p.getByText('Saved to Inbox')).toHaveCount(0);
  await p.screenshot({ path: join(shots, 'popup-open.png') });
  // What's queued, for the description.
  await worker.evaluate(() => {
    const g = globalThis as unknown as { queued: unknown[] };
    g.queued = [];
    chrome.storage.onChanged.addListener((changes) => {
      for (const [key, change] of Object.entries(changes))
        if (key.startsWith('q:') && change.newValue) g.queued.push(change.newValue);
    });
  });
  await p.keyboard.press('Enter');
  await expect(p.getByText('Saved to Inbox')).toBeVisible();
  const queuedBody = () =>
    worker.evaluate(
      () =>
        (globalThis as unknown as { queued: { body?: string }[] }).queued.find((q) => q.body)
          ?.body ?? '',
    );
  await expect.poll(queuedBody).not.toBe('');
  const body = await queuedBody();
  checkDescription(body);
  console.log(`description: ${body.length} characters of Markdown`);
  console.log(`popup: saved shown after ${Date.now() - opened.start} ms (page load included)`);
  await p.getByRole('button', { name: 'Tomorrow' }).click();
  await p.getByRole('button', { name: 'Today' }).click();
  // Applied and synced by the background page: in the snapshot's Today.
  const title = await article.title();
  await expect(p.getByRole('button', { name: title, exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await p.screenshot({ path: join(shots, 'popup-saved.png') });
  await p.close();

  // The app (synced from the server) has it, as a link.
  await expect(app.getByRole('link', { name: title, exact: true })).toBeVisible({
    timeout: 20_000,
  });

  // The account's web app, signed in elsewhere, has the saved page. (That it counts the
  // extension as signed in, for Get started: web e2e get-started.spec.ts, Xhk58YM4.)
  const web = await context.newPage();
  watch(web);
  await web.goto(server);
  await web.getByRole('button', { name: 'Log in or sign up' }).click();
  // The password logs in and unlocks.
  await logIn(web);
  await expect(web.getByRole('link', { name: title, exact: true })).toBeVisible({
    timeout: 20_000,
  });
  // (Its service worker would answer the test pages below with the app, at the same origin.)
  await web.evaluate(async () => {
    for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
  });
  await web.close();
  console.log('web app: signed in elsewhere, it has the saved page');

  // Again on the same page: not saved twice.
  ({ p } = await popup());
  await expect(p.getByText('Already in your tasks')).toBeVisible();
  // Ticked off in Today: gone from the next snapshot.
  await p.getByRole('checkbox', { name: 'Mark as done' }).first().click();
  await expect(p.getByRole('button', { name: title, exact: true })).toHaveCount(0, {
    timeout: 20_000,
  });
  await p.screenshot({ path: join(shots, 'popup-done.png') });
  await p.getByRole('button', { name: 'Settings' }).click();
  await expect(p.getByLabel('Page content in the description')).toBeChecked();
  await p.screenshot({ path: join(shots, 'popup-settings.png') });

  // One-click: switched on in the settings, opening the popup saves at once (a tick on the icon),
  // with Open and Undo.
  const oneClick = p.getByRole('switch', { name: /Save with one click/ });
  await expect(oneClick).not.toBeChecked();
  await oneClick.click();
  await expect
    .poll(() =>
      worker.evaluate(
        async () =>
          ((await chrome.storage.local.get('settings')).settings as { oneClick?: boolean })
            ?.oneClick,
      ),
    )
    .toBe(true);
  await p.close();
  await article.goto(`${server}/articles/two`);
  ({ p } = await popup());
  await expect(p.getByText('Saved to Inbox')).toBeVisible();
  await expect(p.getByRole('button', { name: /Save this page/ })).toHaveCount(0);
  await expect(p.getByRole('button', { name: 'Open', exact: true })).toBeVisible();
  const queuedTwo = () =>
    worker.evaluate(() =>
      (globalThis as unknown as { queued: { type: string; link?: string }[] }).queued.filter(
        (q) => q.link?.endsWith('/articles/two') || q.type === 'trash',
      ),
    );
  await expect.poll(async () => (await queuedTwo()).map((q) => q.type)).toEqual(['add']);
  await expect
    .poll(() => worker.evaluate((t) => chrome.action.getBadgeText({ tabId: t }), tabId))
    .toBe('✓');
  await p.screenshot({ path: join(shots, 'popup-one-click.png') });
  await p.getByRole('button', { name: 'Undo' }).click();
  await expect(p.getByText('Removed')).toBeVisible();
  await expect.poll(async () => (await queuedTwo()).map((q) => q.type)).toEqual(['add', 'trash']);
  console.log('one-click: saved on opening, undone');

  // The list for new tasks (nfs7UDQR): picked in the settings, a task typed into the field and a
  // page saved both go there, not to the Inbox. (One-click off again first: every opening of the
  // popup would save the page.)
  await p.getByRole('button', { name: 'Settings' }).click();
  await p.getByRole('switch', { name: /Save with one click/ }).click();
  await expect
    .poll(() =>
      worker.evaluate(
        async () =>
          ((await chrome.storage.local.get('settings')).settings as { oneClick?: boolean })
            ?.oneClick,
      ),
    )
    .toBe(false);
  await p.close();
  await app.bringToFront();
  await app.getByTestId('sidebar-new').click();
  await app.getByTestId('new-list').click();
  const editor = app.getByTestId('list-editor');
  await editor.getByLabel('Name', { exact: true }).fill('Reading');
  await editor.getByLabel('Name', { exact: true }).press('Enter');
  await expect(app.getByRole('heading', { level: 1 })).toHaveText('Reading');
  // (In the popup once the background page has written the next snapshot.)
  const readingChip = (q: Page) => q.getByRole('button', { name: 'Reading', exact: true });
  await expect(async () => {
    ({ p } = await popup());
    try {
      await p.getByRole('button', { name: 'Settings' }).click();
      await expect(readingChip(p), 'Reading is offered').toBeVisible({ timeout: 2_000 });
    } catch (e) {
      await p.close();
      throw e;
    }
  }).toPass({ timeout: 30_000 });
  await expect(p.getByText('List for new tasks')).toBeVisible();
  await readingChip(p).click();
  await expect
    .poll(() =>
      worker.evaluate(
        async () =>
          ((await chrome.storage.local.get('settings')).settings as { list?: string | null })
            ?.list ?? null,
      ),
    )
    .not.toBeNull();
  await p.screenshot({ path: join(shots, 'popup-list.png') });
  const field = p.getByPlaceholder('Add a task');
  await field.fill('Return the library books');
  await field.press('Enter');
  await expect(p.getByText('Added')).toBeVisible();
  await p.close();
  await article.goto(`${server}/articles/three`);
  ({ p } = await popup());
  await p.getByRole('button', { name: /Save this page/ }).click();
  await expect(p.getByText('Saved to Reading')).toBeVisible();
  await p.close();
  // In the app: both in Reading, neither in the Inbox.
  await app.bringToFront();
  const main = app.locator('main');
  const typed = main.getByText('Return the library books', { exact: true });
  const saved = main.getByRole('link', { name: THREE, exact: true });
  await expect(typed).toBeVisible({ timeout: 20_000 });
  await expect(saved).toBeVisible({ timeout: 20_000 });
  await inbox.click();
  await expect(app.getByRole('heading', { level: 1 })).toHaveText('Inbox');
  await expect(typed).toHaveCount(0);
  await expect(saved).toHaveCount(0);
  console.log('list for new tasks: a typed task and a saved page go there');

  // Logged out, then "Continue with the browser" (JQMouu1R): the server's /app-signin in a tab,
  // where the web app (signed in in this browser) asks; a yes signs the extension in with a
  // session of its own and the master key sealed to a key only it holds. The tab closes, the
  // extension is signed in and unlocked: no password asked, its tasks readable.
  // The background page runs into the logout, both on a slow connection: nothing of the account
  // stays or comes back (bOl5nuCD), and the login after it reads its tasks.
  const background = await context.newPage();
  await background.addInitScript(() => {
    const real = window.fetch;
    window.fetch = async (input, init) => {
      const answer = await real(input, init);
      const asked = input instanceof Request ? input.url : String(input);
      if (asked.includes('/sync/pull')) await new Promise((r) => setTimeout(r, 3_000));
      return answer;
    };
  });
  // (Not `route.fetch`: it sends the browser's cookies along, which log the web app out too.)
  const logout = `${server}/api/auth/logout`;
  await app.route(logout, async (route) => {
    await new Promise((r) => setTimeout(r, 2_000));
    await route.continue();
  });
  await app.bringToFront();
  await app.getByRole('button', { name: 'Account' }).first().click();
  // Queued by the popup and not applied by any run yet: the logout takes it along.
  await worker.evaluate(() => {
    const entry = { qid: 'late', at: Date.now(), type: 'add', title: 'Saved at the last moment' };
    return chrome.storage.local.set({ 'q:late': entry });
  });
  const leaving = app.waitForRequest(logout);
  await app.getByRole('menuitem', { name: 'Log out' }).click();
  await leaving;
  await background.goto(url('background.html')).catch(() => {}); // (it closes when it's done)
  const browserLogin = app.getByTestId('browser-login');
  await expect(browserLogin).toBeVisible({ timeout: 20_000 });
  await app.waitForTimeout(3_500); // the held answer has come
  if (!background.isClosed()) await background.close();
  const left = await app.evaluate(async () => ({
    databases: (await indexedDB.databases()).map((d) => d.name),
    snapshot: (await chrome.storage.local.get('snapshot')).snapshot ?? null,
  }));
  expect(left, 'left after logging out').toEqual({ databases: [], snapshot: null });
  await app.unroute(logout);
  await app.bringToFront();
  console.log('logged out while the background page ran: nothing left');
  await app.screenshot({ path: join(shots, 'login-browser.png') });
  const [signin] = await Promise.all([context.waitForEvent('page'), browserLogin.click()]);
  watch(signin);
  await expect(signin).toHaveURL(/\/app-signin|\/$/);
  // A fresh tab of the web app unlocks first (its key isn't kept), then asks.
  const unlock = signin.getByLabel('Password', { exact: true });
  const ask = signin.getByTestId('handoff-ask');
  await expect(unlock.or(ask)).toBeVisible({ timeout: 20_000 });
  if (await unlock.isVisible()) {
    await unlock.fill(PASSWORD);
    await signin.getByRole('button', { name: 'Unlock', exact: true }).click();
  }
  await expect(ask).toContainText('Sign in the extension?');
  await expect(ask).toContainText(`${user}@`);
  await signin.screenshot({ path: join(shots, 'handoff-ask.png') });
  await ask.getByTestId('handoff-ok').click();
  await expect.poll(() => signin.isClosed(), { timeout: 20_000 }).toBe(true);
  // Signed in and unlocked: the synced tasks show, no password asked.
  await expect(inbox).toBeVisible({ timeout: 20_000 });
  await expect(app.getByLabel('Password', { exact: true })).toHaveCount(0);
  await inbox.click();
  // The page saved and ticked off above, decrypted: the key came along.
  await app.getByRole('button', { name: /^Completed/ }).click();
  await expect(app.getByRole('link', { name: title, exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await app.screenshot({ path: join(shots, 'handoff-done.png') });
  await expect(
    app.getByText('Saved at the last moment').first(),
    'queued before logging out',
  ).toBeVisible();
  console.log('continue with the browser: signed in and unlocked');

  // A database no key opens any more, as an earlier version's logout could leave one behind
  // (bOl5nuCD): it goes and is synced anew, and is asked about when it may hold unsynced changes.
  const loseKey = (dirty: boolean) =>
    app.evaluate(async (dirty) => {
      const name = (await indexedDB.databases()).find((d) =>
        /^ensydo-[0-9a-f-]{36}$/.test(d.name!),
      );
      const open = indexedDB.open(name!.name!);
      await new Promise((r) => (open.onsuccess = r));
      const tx = open.result.transaction(['meta', 'records'], 'readwrite');
      for (const key of ['localKey', 'localKeyMk']) tx.objectStore('meta').delete(key);
      const rows = tx.objectStore('records').openCursor();
      rows.onsuccess = () => {
        const row = rows.result;
        if (!row) return;
        row.update({ ...(row.value as object), dirty });
        row.continue();
      };
      await new Promise((r) => (tx.oncomplete = r));
      open.result.close();
    }, dirty);
  for (const dirty of [false, true]) {
    await app.waitForTimeout(2_000); // (synced)
    await loseKey(dirty);
    await app.goto(url('app.html'));
    // (Where the kept master key went with it, the password is asked for first.)
    const locked = app.getByLabel('Password', { exact: true });
    const question = app.getByTestId('afresh-ok');
    await expect(locked.or(question).or(inbox)).toBeVisible({ timeout: 20_000 });
    if (await locked.isVisible()) {
      await locked.fill(PASSWORD);
      await app.getByRole('button', { name: 'Unlock', exact: true }).click();
    }
    if (dirty) await question.click({ timeout: 20_000 });
    await expect(inbox).toBeVisible({ timeout: 20_000 });
    await expect(app.getByTestId('afresh-ask')).toHaveCount(0);
    await inbox.click();
    await expect(app.getByText('Saved at the last moment').first()).toBeVisible({
      timeout: 20_000,
    });
  }
  console.log('an unreadable database: synced anew, asked first when it may hold changes');

  // The setup tab the popup opens (`app.html?setup`, 3MPPhQi0): once logged in there it closes
  // itself (and opens the popup where the browser allows). Logged out first, then the same
  // "Continue with the browser" in that tab.
  await app.getByRole('button', { name: 'Account' }).first().click();
  await app.getByRole('menuitem', { name: 'Log out' }).click();
  await expect(browserLogin).toBeVisible({ timeout: 20_000 });
  const setup = await context.newPage();
  watch(setup);
  await setup.goto(url('app.html?setup'));
  const setupLogin = setup.getByTestId('browser-login');
  await expect(setupLogin).toBeVisible({ timeout: 20_000 });
  const [signin2] = await Promise.all([context.waitForEvent('page'), setupLogin.click()]);
  watch(signin2);
  const unlock2 = signin2.getByLabel('Password', { exact: true });
  const ask2 = signin2.getByTestId('handoff-ask');
  await expect(unlock2.or(ask2)).toBeVisible({ timeout: 20_000 });
  if (await unlock2.isVisible()) {
    await unlock2.fill(PASSWORD);
    await signin2.getByRole('button', { name: 'Unlock', exact: true }).click();
  }
  await ask2.getByTestId('handoff-ok').click();
  await expect.poll(() => signin2.isClosed(), { timeout: 20_000 }).toBe(true);
  await expect.poll(() => setup.isClosed(), { timeout: 20_000 }).toBe(true);
  console.log('setup tab: closes itself once logged in');
  // Only once this device stays unlocked: the next page asks for no password again.
  await app.goto(url('app.html'));
  const again = app.getByLabel('Password', { exact: true });
  await expect(inbox.or(again)).toBeVisible({ timeout: 20_000 });
  await expect(again).toHaveCount(0);
  console.log('setup tab: the app stays unlocked after it');

  if (errors.length) console.log('console errors:\n' + errors.join('\n'));
  console.log('smoke test passed');
} finally {
  await context.close();
}
