import { expect, type Page, type Route } from '@playwright/test';
import {
  account,
  fromMore,
  loginScreen,
  openSettings,
  setUp,
  settingsTab,
  tasks,
  test,
} from './helpers';

/**
 * What stands before a request to a model (bVpLkmST, behind the ask developer flag): the consent
 * per place, and again for a shared list it didn't name; "What was sent"; a key that goes only to
 * the address it was typed for; all of it gone at logout. The model is Ollama on this computer,
 * answered here (Playwright answers before anything leaves).
 */
const row = (page: Page, title: string) => tasks(page).filter({ hasText: title });

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

/** The model set up in this device's storage once (a reload or logout doesn't set it up again) */
const withOllama = (page: Page) =>
  page.addInitScript(() => {
    localStorage.setItem('ensydo:ask', 'true');
    localStorage.setItem('ensydo:meaning-on', 'false');
    if (sessionStorage.getItem('e2e-model')) return;
    sessionStorage.setItem('e2e-model', '1');
    localStorage.setItem(
      'ensydo:ai-model',
      JSON.stringify({ provider: 'ollama', base: 'http://localhost:11434/v1', model: 'm' }),
    );
  });

/** Answers Ollama's address (both its names) with `answer`, past the browser's preflights */
const answering = (page: Page, answer: (route: Route) => Promise<void>) =>
  page.route(/^http:\/\/(localhost|127\.0\.0\.1):11434\/v1\//, (route) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: cors })
      : answer(route),
  );

const steps = (route: Route, ...names: string[]) =>
  route.fulfill({
    headers: cors,
    json: { choices: [{ message: { content: JSON.stringify({ steps: names }) } }] },
  });

const suggest = async (page: Page, title: string) => {
  await row(page, title).getByTestId('task-title').click();
  await expect(page.getByTestId('task-detail').getByLabel('Title', { exact: true })).toHaveValue(
    title,
  );
  await fromMore(page, 'more-steps');
};

// @feature:ask.consent @feature:ask.sent-log
test('nothing goes to a model before a yes; a shared list it didn’t name asks again; what was sent is listed and cleared', async ({
  page,
  browser,
}, info) => {
  test.skip(info.project.name !== 'chromium', 'desktop: the side panel and Settings dialog');
  const stamp = Date.now();
  const ben = await (await browser.newContext()).newPage();
  await setUp(ben, `e2e-ask-ben-${stamp}`);
  await withOllama(page);
  const sent: string[] = [];
  await answering(page, (route) => {
    sent.push(route.request().postData() ?? '');
    return steps(route, 'First step');
  });
  await setUp(page, `e2e-ask-safe-${stamp}`, async (s) => {
    await s.tasks(s.inbox, [{ title: 'Plan party' }]);
    const trip = await s.list('Trip', { tasks: [{ title: 'Book train' }, { title: 'Pack bags' }] });
    await s.share(trip, ben);
  });
  const drafts = page.getByTestId('step-drafts');
  const consent = drafts.getByTestId('ask-consent');

  // Cancelled: nothing went, and it asks again
  await suggest(page, 'Plan party');
  await expect(consent).toBeVisible();
  await expect(consent.getByTestId('ask-consent-shared')).toHaveCount(0);
  await consent.getByTestId('ask-consent-cancel').click();
  await expect(drafts).toHaveCount(0);
  expect(sent).toHaveLength(0);
  await fromMore(page, 'more-steps');
  await consent.getByTestId('ask-consent-send').click();
  await expect(drafts.getByTestId('step-draft')).toHaveText(['First step']);
  expect(sent).toHaveLength(1);

  // A task of a shared list: asked again, naming it
  await page.getByTestId('list').filter({ hasText: 'Trip' }).click();
  await suggest(page, 'Book train');
  await expect(consent.getByTestId('ask-consent-shared')).toContainText('Trip');
  expect(sent).toHaveLength(1);
  await consent.getByTestId('ask-consent-send').click();
  await expect(drafts.getByTestId('step-draft')).toHaveText(['First step']);
  // …and named once is enough
  await suggest(page, 'Pack bags');
  await expect(drafts.getByTestId('step-draft')).toHaveText(['First step']);
  expect(sent).toHaveLength(3);

  await openSettings(page);
  await settingsTab(page, 'Assist');
  const entries = page.getByTestId('ai-sent-entry');
  await expect(entries).toHaveCount(3);
  await entries.first().getByRole('button', { name: 'Show what was sent' }).click();
  await expect(page.getByTestId('ai-sent-request')).toContainText('Task: Pack bags');
  await page.getByTestId('ai-sent-clear').click();
  await expect(page.getByTestId('ai-sent-none')).toBeVisible();
});

// @feature:tasks.suggest-steps
test('Suggest steps can be stopped while it waits: the request ends and nothing is left', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium', 'desktop: the side panel');
  await withOllama(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let first = true;
  await answering(page, async (route) => {
    if (!first) return steps(route, 'Second try');
    first = false;
    await held;
    // (Its page has let go of it by now)
    await steps(route, 'Too late').catch(() => {});
  });
  await setUp(page, `e2e-ask-stop-${Date.now()}`, (s) =>
    s.tasks(s.inbox, [{ title: 'Plan party' }]),
  );
  const drafts = page.getByTestId('step-drafts');
  await suggest(page, 'Plan party');
  await drafts.getByTestId('ask-consent-send').click();
  const ended = page.waitForEvent('requestfailed', (r) => r.url().includes(':11434/'));
  await expect.poll(() => first).toBe(false);
  await drafts.getByTestId('steps-stop').click();
  await ended;
  await expect(drafts).toHaveCount(0);
  release();
  // Asked again, only the new answer shows
  await fromMore(page, 'more-steps');
  await expect(drafts.getByTestId('step-draft')).toHaveText(['Second try']);
});

// @feature:ask.model-settings
test('a model’s key goes only to the address it was typed for, and logging out leaves no key, model or consent', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium', 'desktop: the Settings dialog');
  await page.addInitScript(() => localStorage.setItem('ensydo:ask', 'true'));
  const asked: { host: string; auth: string | undefined }[] = [];
  await answering(page, (route) => {
    const req = route.request();
    asked.push({ host: new URL(req.url()).hostname, auth: req.headers()['authorization'] });
    return route.fulfill({ headers: cors, json: { data: [{ id: 'llama-test' }] } });
  });
  const user = `e2e-ask-key-${Date.now()}`;
  await setUp(page, user);
  await openSettings(page);
  await settingsTab(page, 'Assist');
  await page.getByTestId('ai-provider').click();
  await page.getByTestId('ai-provider-ollama').click();
  const key = page.getByTestId('ai-key');
  const address = page.getByTestId('ai-address');
  const dots = '••••••••';
  await key.fill('home-token');
  await page.getByTestId('ai-load').click();
  await expect(page.getByTestId('ai-model-pick')).toHaveText(/llama-test/);
  await page.getByTestId('ai-save').click();
  await expect(page.getByTestId('ai-status')).toContainText('Ollama');
  await expect(key).toHaveAttribute('placeholder', dots);
  await page.getByTestId('ai-load').click();
  await expect.poll(() => asked.length).toBe(2);
  expect(asked).toEqual(Array(2).fill({ host: 'localhost', auth: 'Bearer home-token' }));

  // Another address: no key stored for it, none sent
  await address.fill('http://127.0.0.1:11434/v1');
  await expect(key).not.toHaveAttribute('placeholder', dots);
  await page.getByTestId('ai-load').click();
  await expect.poll(() => asked.length).toBe(3);
  expect(asked[2]).toEqual({ host: '127.0.0.1', auth: undefined });
  // Looking for one sends none either
  await page.getByTestId('ai-find').click();
  await expect.poll(() => asked.length).toBe(4);
  expect(asked[3]!.auth).toBeUndefined();
  // A token of its own there, and the first address keeps its own
  await key.fill('second-token');
  await page.getByTestId('ai-save').click();
  await expect(key).toHaveAttribute('placeholder', dots);
  await address.fill('http://localhost:11434/v1');
  await expect(key).toHaveAttribute('placeholder', dots);

  // Remove, with another provider picked meanwhile: every address' key goes, the saved model's
  // (127.0.0.1) and the other's
  await page.getByTestId('ai-provider').click();
  await page.getByTestId('ai-provider-openai').click();
  await page.getByTestId('ai-remove').click();
  await page.getByTestId('ai-provider').click();
  await page.getByTestId('ai-provider-ollama').click();
  await expect(key).toBeVisible();
  await page.getByTestId('ai-load').click();
  await expect.poll(() => asked.length).toBe(5);
  expect(asked[4]).toEqual({ host: 'localhost', auth: undefined });
  await address.fill('http://127.0.0.1:11434/v1');
  await page.getByTestId('ai-load').click();
  await expect.poll(() => asked.length).toBe(6);
  expect(asked[5]).toEqual({ host: '127.0.0.1', auth: undefined });
  await address.fill('http://localhost:11434/v1');

  // Set up again, then logged out: the next person here finds nothing of it
  await key.fill('home-token');
  await page.getByTestId('ai-save').click();
  await expect(key).toHaveAttribute('placeholder', dots);
  await page.evaluate(() =>
    localStorage.setItem(
      'ensydo:ai-consent',
      JSON.stringify({ 'ollama http://localhost:11434': { at: '2026-12-28', shared: [] } }),
    ),
  );
  await page.keyboard.press('Escape');
  await account(page, 'Log out');
  await expect(loginScreen(page)).toBeVisible();
  const left = () =>
    page.evaluate(async () => ({
      model: JSON.parse(localStorage.getItem('ensydo:ai-model') ?? 'null') as unknown,
      consent: JSON.parse(localStorage.getItem('ensydo:ai-consent') ?? '{}') as unknown,
      dbs: (await indexedDB.databases()).map((d) => d.name).filter((n) => n?.endsWith('-ai')),
    }));
  expect(await left()).toEqual({ model: null, consent: {}, dbs: [] });
});
