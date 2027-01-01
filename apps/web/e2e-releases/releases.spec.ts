import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { errors, expect, type Browser, type Page } from '@playwright/test';
import {
  addTask,
  anotherDevice,
  localRecords,
  saved,
  setUp,
  signedInOnly,
  syncNow,
  syncStatus,
  tasks,
  test,
  unlock,
} from '../e2e/helpers';
import { deploy, fileOf, start, stop } from './server';

// We release several times a day, while people have the app open (LvfQ3dSJ): the release before
// this one and this one, both real, take each other's place under open pages. e2e/update.spec.ts
// has what the page does about a new version, on one build made to look older.

test.afterEach(stop);

const oldRelease = /(\d+)\.(\d+)\.(\d+)$/.exec(process.env.RELEASE_OLD ?? '')?.slice(1);
/**
 * The old release is 0.`minor`.`patch` or before (without a patch: any of 0.`minor`), whose own code
 * has a bug nothing here can mend any more: by its directory's name (dev/releases-e2e.sh). One
 * without a version is held to everything.
 */
function oldUpTo(minor: number, patch = Infinity) {
  if (!oldRelease) return false;
  const [x, y, z] = oldRelease.map(Number) as [number, number, number];
  return x === 0 && (y < minor || (y === minor && z <= patch));
}

/** The last release without the fix for new tasks (wfgdxuBA): a fact about it, so it never moves on */
const LAST_WITHOUT_NEW_TASK_FIX = [729, 1] as const;

/** The scripts of a release's web app with this in them, by their names */
function scriptsWith(release: string, what: RegExp) {
  const code = join(release, 'public/_app/immutable');
  return readdirSync(code, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.js') && what.test(readFileSync(join(code, f), 'utf8')))
    .map((f) => basename(f));
}

/** Whether a release's web app has that fix: it notes a new task (kept-edits.ts, `op: 'new'`) */
const keepsNewTasks = (release: string) => scriptsWith(release, /\bop:\s*[`'"]new[`'"]/).length > 0;

/**
 * The version the page runs, as its build names itself in the page. (Not by a file's name: two
 * releases may have the same start file.)
 */
const running = (page: Page) =>
  page.evaluate(() =>
    [...document.scripts].map((s) => /version: "([^"]+)"/.exec(s.text)?.[1]).find(Boolean),
  );

/** What broke in the page: errors nobody caught, and code of its version it couldn't load */
function trouble(page: Page) {
  const found: string[] = [];
  page.on('pageerror', (e) => found.push(`error: ${e.message}`));
  page.on('response', (r) => {
    const { pathname } = new URL(r.url());
    if (pathname.startsWith('/_app/') && r.status() >= 400) found.push(`${r.status()} ${pathname}`);
  });
  return found;
}

const row = (page: Page, title: string) =>
  tasks(page).filter({ has: page.getByTestId('task-title').getByText(title, { exact: true }) });

const goTo = (page: Page, list: string) =>
  page.getByTestId('list').filter({ hasText: list }).click();

async function openCard(page: Page, title: string) {
  await row(page, title).getByTestId('task-title').click();
  return page.getByTestId('task-detail');
}

async function closeCard(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('task-detail')).toHaveCount(0);
  await saved(page);
}

const appShown = (page: Page) => expect(page.getByRole('main').first()).toBeVisible();

const synced = (page: Page) =>
  expect(syncStatus(page)).toHaveAttribute('data-state', 'synced', { timeout: 90_000 });

/**
 * A person on the old release with a list Home, its page controlled by its worker (or without one);
 * `without`: files it can't get (by their names, until `page.unrouteAll`)
 */
async function onOld(
  browser: Browser,
  user: string,
  serviceWorkers: 'allow' | 'block',
  without: string[] = [],
) {
  const ctx = await browser.newContext({ serviceWorkers });
  const page = await ctx.newPage();
  for (const file of without) await page.route(`**/${file}`, (r) => r.abort());
  await setUp(page, user, async (s) => {
    s.open(await s.list('Home', { tasks: [{ title: 'Kept', body: 'As it was' }, 'Second'] }));
  });
  if (serviceWorkers === 'allow') {
    await noLongWait(page);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, {
      timeout: 60_000,
    });
    await page.reload();
    await expect(row(page, 'Kept')).toBeVisible();
    // Up to 0.728 the page loads again when the connection goes right after its first sync
    // (wfgdxuBA). (Not without a worker: by then it has the parts whose files are to be gone.)
    if (oldUpTo(728)) await page.waitForTimeout(5000);
  }
  return page;
}

/**
 * Chromium gives a worker that's still busy five minutes before the next version's takes over, though
 * that one called skipWaiting (kMaxLameDuckTime in
 * https://github.com/chromium/chromium/blob/main/content/browser/service_worker/service_worker_registration.cc):
 * longer than a test has. The old one is stopped after 15 s here, and the run says so. A version
 * that never asks to take over still doesn't.
 */
async function noLongWait(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const versions = new Map<string, string>();
  const waits = new Map<string, NodeJS.Timeout>();
  cdp.on('ServiceWorker.workerVersionUpdated', (e) => {
    for (const { versionId, status } of e.versions) {
      versions.set(versionId, status);
      if (status !== 'installed') {
        clearTimeout(waits.get(versionId));
        waits.delete(versionId);
      } else if (!waits.has(versionId)) waits.set(versionId, setTimeout(stopOld, 15_000));
    }
  });
  const stopOld = () => {
    for (const [versionId, status] of versions) {
      if (status !== 'activated') continue;
      const said = 'the old worker was still busy after 15 s and was stopped';
      console.log(said);
      test.info().annotations.push({ type: 'busy worker', description: said });
      // (The page may be closed by now.)
      cdp.send('ServiceWorker.stopWorker', { versionId }).catch(() => {});
    }
  };
  page.on('close', () => waits.forEach((t) => clearTimeout(t)));
  await cdp.send('ServiceWorker.enable');
}

/** The page looks for a new version, as it does every half hour, and its worker takes over */
const takenOver = (page: Page) =>
  page.evaluate(async () => {
    const taken = new Promise((done) =>
      navigator.serviceWorker.addEventListener('controllerchange', done, { once: true }),
    );
    await (await navigator.serviceWorker.getRegistration())!.update();
    await taken;
  });

test('a release arriving while someone types: the page stays, takes every letter, opens its own parts, and reloads into the new one when asked (LvfQ3dSJ)', async ({
  browser,
}) => {
  await start('old');
  const user = `rel-typing-${Date.now()}`;
  const page = await onOld(browser, user, 'allow');
  const found = trouble(page);
  const before = await running(page);
  let loads = 0;
  page.on('load', () => loads++);

  const card = await openCard(page, 'Kept');
  const body = card.getByLabel('Description');
  await body.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' and typed before', { delay: 20 });
  await deploy('new', () => page.keyboard.type(' and during', { delay: 60 }));
  const taking = takenOver(page);
  // All the while the new version installs and takes over.
  let letters = '';
  for (let done = false; !done;) {
    done = await Promise.race([taking.then(() => true), page.waitForTimeout(0).then(() => false)]);
    letters += ' x';
    await page.keyboard.type(' x', { delay: 40 });
  }
  await page.keyboard.type(' and after', { delay: 20 });
  const text = `As it was and typed before and during${letters} and after`;
  await expect(body).toHaveText(text);
  await expect(body).toBeFocused();
  await closeCard(page);
  await synced(page);

  // Parts of the old version it hasn't loaded yet.
  await page.getByTestId('sidebar-account').click();
  await page.getByTestId('open-settings').click();
  await expect(page.getByRole('tab').first()).toBeVisible();
  await page.keyboard.press('Escape');
  expect(loads).toBe(0);
  expect(await running(page)).toBe(before);
  expect(found).toEqual([]);

  // Reload, in the account menu.
  await page.getByTestId('sidebar-account').click();
  const reloaded = page.waitForEvent('load');
  await page.getByTestId('update-run').click();
  await reloaded;
  await expect(row(page, 'Kept')).toBeVisible();
  expect(await running(page)).not.toBe(before);
  await expect((await openCard(page, 'Kept')).getByLabel('Description')).toHaveText(text);
  await closeCard(page);
  expect(found).toEqual([]);

  // And everywhere else.
  const other = await (await browser.newContext()).newPage();
  await anotherDevice(other, user, { synced: 15_000 });
  await goTo(other, 'Home');
  await expect((await openCard(other, 'Kept')).getByLabel('Description')).toHaveText(text);
});

test('a release arriving on a page without its worker: a part whose file is gone brings the new version, and what was being typed is there (LvfQ3dSJ)', async ({
  browser,
}) => {
  // (Those load again for a file that failed while it was only being loaded ahead, too.)
  test.skip(oldUpTo(728), 'up to 0.728 the page loads again before the calendar is asked for');
  await start('old');
  // The calendar isn't there yet at the deploy. The page loads it ahead when it's idle, and has all
  // its parts within seconds: then no file is missing, and nothing has to load again.
  const calendar = scriptsWith(process.env.RELEASE_OLD!, /calendar-month-week/);
  expect(calendar).not.toEqual([]);
  const page = await onOld(browser, `rel-gone-${Date.now()}`, 'block', calendar);
  const before = await running(page);
  let loads = 0;
  page.on('load', () => loads++);
  /** What the server answered for the calendar's script */
  const answers = new Set<number>();
  page.on('response', (r) => {
    if (calendar.some((file) => r.url().endsWith(`/${file}`))) answers.add(r.status());
  });
  const card = await openCard(page, 'Kept');
  await card.getByLabel('Description').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' and typed');
  await deploy('new');
  await page.keyboard.type(' on the way');
  expect([...answers], 'the calendar is not there yet').toEqual([]);
  expect(loads, 'nothing was asked for yet').toBe(0);
  await page.unrouteAll();
  // A part it has to load now: the old version's files for it are gone from the server. Only the one
  // click: a second one right after it takes the page elsewhere before the calendar is asked for.
  await page
    .getByRole('navigation', { name: 'Tools' })
    .getByRole('link', { name: 'Calendar' })
    .click();
  // (Counted from before the deploy; a red run says the count and the version.)
  const now = async () => ({ loads, version: await running(page).catch(() => before) });
  await expect.poll(now, { timeout: 30_000 }).not.toEqual({ loads: 0, version: before });
  expect([...answers], "the calendar's file is gone").toEqual([404]);
  await appShown(page);
  expect(await running(page)).not.toBe(before);
  // (It opens where it was last, and the calendar's sidebar has no lists.)
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Tools' })
    .getByRole('link', { name: 'Lists' })
    .click();
  await goTo(page, 'Home');
  await expect((await openCard(page, 'Kept')).getByLabel('Description')).toHaveText(
    'As it was and typed on the way',
  );
  await closeCard(page);
  await synced(page);
});

/**
 * In the page: what reached a new task's title, and the version that ran then, kept over a reload
 * (the tab's session storage).
 */
const noteTyped = () =>
  addEventListener(
    'input',
    (e) => {
      const el = e.target as HTMLTextAreaElement;
      if (!el.closest('[data-testid=new-task-card]')) return;
      const by = [...document.scripts].map((s) => /version: "([^"]+)"/.exec(s.text)?.[1]);
      sessionStorage.setItem('e2e:typed', JSON.stringify([el.value, by.find(Boolean)]));
    },
    true,
  );

test('a release arriving while two devices write and sync: each change is there once, on both (LvfQ3dSJ)', async ({
  browser,
}) => {
  if (oldUpTo(...LAST_WITHOUT_NEW_TASK_FIX)) {
    expect(keepsNewTasks(process.env.RELEASE_OLD!), 'a release with the fix is held to it').toBe(
      false,
    );
    expect(keepsNewTasks(process.env.RELEASE_NEW!), 'the fix is found where it is').toBe(true);
  }
  await start('old');
  const user = `rel-sync-${Date.now()}`;
  const a = await onOld(browser, user, 'allow');
  const b = await (await browser.newContext()).newPage();
  await noLongWait(b);
  await anotherDevice(b, user, { synced: 15_000 });
  await goTo(b, 'Home');
  const titles = ['Kept', 'Second'];
  const reloadedOn: string[] = [];
  const lost: string[] = [];
  let on = true;
  const stored = async (page: Page) =>
    (await localRecords(page)).flatMap((r) =>
      r.payload?.type === 'item' ? [(r.payload.fields as { title: string }).title] : [],
    );
  const started = (page: Page) => page.evaluate(() => performance.timeOrigin);
  for (const page of [a, b])
    await page.evaluate(noteTyped).then(() => page.addInitScript(noteTyped));
  const typed = (page: Page) =>
    page.evaluate(
      () => JSON.parse(sessionStorage.getItem('e2e:typed') ?? '[]') as [string?, string?],
    );
  const oldVersion = /version: "([^"]+)"/.exec(fileOf('old', 'index.html'))![1];
  const add = async (page: Page, title: string): Promise<void> => {
    const start = await started(page).catch(() => 0); // 0: it's loading again right now
    const added = await addTask(page, title).then(
      () => true,
      () => false,
    );
    if (added && start && (await started(page).catch(() => 0)) === start) return;
    // The page loaded again meanwhile (a file of its version was gone): the task is stored, or
    // the next new task starts with what was written of it.
    await expect(tasks(page).first()).toBeVisible({ timeout: 60_000 });
    if ((await stored(page)).includes(title)) return;
    const [text, by] = await typed(page);
    // Before the title was typed: nothing to keep.
    if (text !== title) return add(page, title);
    reloadedOn.push(title);
    await page.keyboard.press('t');
    const field = page.getByTestId('new-task-card').getByLabel('Title');
    const kept = expect(field).toHaveValue(title, { timeout: 5000 });
    // Only a release without the fix for new tasks may lose what's typed or sent right as it reloads
    // itself (0.729's code lost a title in 2 of 72 runs of this). Every later one keeps it.
    if (by !== oldVersion || !oldUpTo(...LAST_WITHOUT_NEW_TASK_FIX)) await kept;
    else
      await kept.catch(async () => {
        lost.push(title);
        await field.fill(title);
      });
    await field.press('Enter');
    await expect(page.getByTestId('new-task-card')).toHaveCount(0);
  };
  const write = async (page: Page, who: string) => {
    for (let n = 1; on; n++) {
      const title = `${who} ${n} of many`;
      titles.push(title);
      await add(page, title);
    }
  };
  const writing = Promise.all([write(a, 'Ann'), write(b, 'Ben')]);
  // Twice in a row, as on a day with several releases, back and forth: whatever was under way.
  for (const to of ['new', 'old', 'new'] as const) {
    await a.waitForTimeout(1500);
    await deploy(to, () => a.waitForTimeout(1000));
  }
  await a.waitForTimeout(1500);
  on = false;
  await writing;
  if (lost.length) console.log('lost by the old release as it reloaded:', lost.join(', '));
  if (reloadedOn.length) console.log('under way at a reload:', reloadedOn.join(', '));
  // From what's stored: a long list draws only the rows near the screen.
  const sorted = (all: string[]) => all.filter((t) => t in wanted).sort();
  const wanted = Object.fromEntries(titles.map((t) => [t, true]));
  // The device each was written on first: missing there, it was never written; else never synced.
  await saved(b);
  expect(sorted(await stored(b)).filter((t) => t.startsWith('Ben'))).toEqual(
    sorted(titles.filter((t) => t.startsWith('Ben'))),
  );
  for (const page of [a, b]) {
    await saved(page);
    await expect
      .poll(async () => sorted(await stored(page)), { timeout: 90_000 })
      .toEqual(sorted(titles));
    await synced(page);
  }
});

test('a release arriving while a picture goes up: it gets there (LvfQ3dSJ)', async ({
  browser,
}) => {
  await start('old');
  const user = `rel-file-${Date.now()}`;
  const page = await onOld(browser, user, 'allow');
  const card = await openCard(page, 'Kept');
  // Slow enough that the server goes while it's on its way.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: 200_000,
  });
  const bytes = Buffer.alloc(1_500_000, 'The minutes of the meeting.\n');
  await expect(card.getByTestId('attach-input')).toHaveCount(1);
  const going = page.waitForRequest((r) => r.method() !== 'GET' && /\/files/.test(r.url()));
  await card
    .getByTestId('attach-input')
    .setInputFiles({ name: 'minutes.txt', mimeType: 'text/plain', buffer: bytes });
  await going;
  await page.waitForTimeout(500);
  await deploy('new');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await expect(card.getByTestId('attachment')).toHaveCount(1);
  await closeCard(page);
  await synced(page);

  const other = await (await browser.newContext({ acceptDownloads: true })).newPage();
  await anotherDevice(other, user, { synced: 15_000 });
  await goTo(other, 'Home');
  const there = (await openCard(other, 'Kept')).getByTestId('attachment');
  await expect(there).toHaveCount(1, { timeout: 90_000 });
});

test("a release arriving while a page's first worker installs: it opens the new version, whole (LvfQ3dSJ)", async ({
  browser,
}) => {
  await start('old');
  const page = await (await browser.newContext()).newPage();
  await setUp(page, `rel-install-${Date.now()}`, (s) => s.tasks(s.inbox, ['Kept']));
  // (Its worker has begun to fetch the old version's files by now, some 360 of them.)
  await deploy('new');
  await expect(row(page, 'Kept')).toHaveCount(1);
  let found: string[] = [];
  for (let n = 0; n < 3; n++) {
    await page.reload();
    await expect(row(page, 'Kept')).toBeVisible();
    // (From here: the page before may still have been fetching its old parts.)
    if (!n) found = trouble(page);
    await page.waitForTimeout(2500);
  }
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.reload();
  await expect(row(page, 'Kept')).toBeVisible();
  // Opens without the server: every file it needs is in the cache, all of one version.
  await stop();
  await page.reload();
  await expect(row(page, 'Kept')).toBeVisible();
  await page.getByTestId('sidebar-account').click();
  await page.getByTestId('open-settings').click();
  await expect(page.getByRole('tab').first()).toBeVisible();
  expect(found).toEqual([]);
});

test('back to the release before, after this one has written: it opens the same data, on the same device and a new one (LvfQ3dSJ)', async ({
  browser,
}) => {
  await start('new');
  const user = `rel-back-${Date.now()}`;
  const page = await (await browser.newContext()).newPage();
  await noLongWait(page);
  const friend = await (await browser.newContext()).newPage();
  await setUp(friend, `rel-back-friend-${Date.now()}`);
  await setUp(page, user, async (s) => {
    const home = await s.list('Home', {
      sections: ['Garden'],
      tasks: [
        { title: 'Kept', body: 'As it was' },
        { title: 'Roses', section: 'Garden' },
      ],
    });
    await s.share(home, friend);
    s.open(home);
  });
  await addTask(page, 'Written by this release');
  const card = await openCard(page, 'Kept');
  await card.getByLabel('Description').fill('As this release wrote it');
  await card.getByLabel('Description').blur();
  await card
    .getByTestId('attach-input')
    .setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('Hello') });
  await expect(card.getByTestId('attachment')).toHaveCount(1);
  await closeCard(page);
  await syncNow(page);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, {
    timeout: 60_000,
  });
  const before = await running(page);
  const items = async (p: Page) =>
    (await localRecords(p)).flatMap((r) => (r.payload?.type === 'item' ? [r.id] : [])).sort();
  const written = await items(page);

  await deploy('old');
  await takenOver(page);
  await page.reload();
  await expect(row(page, 'Written by this release')).toBeVisible();
  expect(await running(page)).not.toBe(before);
  expect(await items(page)).toEqual(written);

  const other = await (await browser.newContext()).newPage();
  await signedInOnly(other, user);
  await unlock(other);
  await goTo(other, 'Home');
  for (const p of [page, other]) {
    const kept = await openCard(p, 'Kept');
    await expect(kept.getByLabel('Description')).toHaveText('As this release wrote it');
    await expect(kept.getByTestId('attachment')).toHaveCount(1);
    await closeCard(p);
  }
  await addTask(other, 'Written by the release before');
  await syncNow(other);
  for (const p of [page, friend])
    await expect(async () => {
      if (p === friend) await goTo(p, 'Home');
      await expect(row(p, 'Written by the release before')).toHaveCount(1);
    }).toPass({ timeout: 90_000 });
  await synced(page);
});

test('a page still loading as the release arrives: its files are gone, so it opens the new version (LvfQ3dSJ)', async ({
  browser,
}) => {
  // (From this release to the one before: only pages from here on know what to do. The other way
  // round is the same to them.)
  await start('new');
  const page = await onOld(browser, `rel-loading-${Date.now()}`, 'block');
  const before = await running(page);
  // Its page has come, its code hasn't: a slow connection.
  let go = () => {};
  const swapped = new Promise<void>((done) => (go = done));
  await page.route('**/_app/immutable/**', async (route) => {
    await swapped;
    await route.continue().catch(() => {});
  });
  // (No HTTP cache: the files of the version it ran are in there. A new device has none.)
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await page.reload({ waitUntil: 'commit' });
  await page.waitForTimeout(300);
  await deploy('old');
  go();
  await expect(row(page, 'Kept')).toBeVisible({ timeout: 30_000 });
  expect(await running(page)).not.toBe(before);
});

/** The page asks for the new version: done once that one's worker installed, or gave up */
const askedOnce = (page: Page) =>
  page.evaluate(async () => {
    const reg = (await navigator.serviceWorker.getRegistration())!;
    await reg.update();
    // (None: the app asked by itself a moment before, and that one is through already.)
    const worker = reg.installing;
    if (!worker) return;
    await new Promise<void>((done) => {
      const settled = () => {
        if (worker.state === 'activated' || worker.state === 'redundant') done();
      };
      worker.addEventListener('statechange', settled);
      settled();
    });
  });

/**
 * Loads the page again, and once more when that gets no answer, as a user would. Chromium (159)
 * never answers a page it asks a worker for in the 1 to 3 ms before the next version's worker
 * replaces that one: 1 to 2 of 100 loads placed there, with a page and a worker of nothing but
 * `skipWaiting` and a cached answer as well, so nothing here can help it. The next load works.
 * Each one is said, and a second one in a run fails: that would be our own worker's.
 */
let unanswered = 0;
async function loadAgain(page: Page) {
  try {
    await page.reload({ timeout: 15_000 });
  } catch (err) {
    if (!(err instanceof errors.TimeoutError)) throw err;
    unanswered++;
    const said = `a load got no answer and was asked for again (${unanswered} in this run)`;
    console.log(said);
    test.info().annotations.push({ type: 'unanswered load', description: said });
    // (Not `reload` again: it waits for the one that never ends.)
    const cdp = await page.context().newCDPSession(page);
    const loaded = page.waitForEvent('load', { timeout: 15_000 });
    await cdp.send('Page.reload');
    await loaded;
    await cdp.detach();
  }
}

/** Opened again and again, as it looks for a new version, the app runs another than `before` */
async function comesToAnother(page: Page, before: string | undefined) {
  await expect(async () => {
    await loadAgain(page);
    expect(unanswered).toBeLessThan(2);
    await expect(row(page, 'Kept')).toBeVisible();
    // Its look for a new version, 2 s after the start, and that one's install.
    await page.waitForTimeout(4000);
    expect(await running(page)).not.toBe(before);
  }).toPass({ timeout: 60_000 });
}

test("both releases answering for a moment: the new version's worker never keeps the old version's page (LvfQ3dSJ)", async ({
  browser,
}) => {
  await start('old');
  const page = await onOld(browser, `rel-both-${Date.now()}`, 'allow');
  const before = await running(page);
  await deploy('new', undefined, (path) =>
    path === '/' ? fileOf('old', 'index.html') : undefined,
  );
  await askedOnce(page);
  await deploy('new');
  await comesToAnother(page, before);
});

test('the app opened again while the new version installs: that one still has all its files, offline too (LvfQ3dSJ)', async ({
  browser,
}) => {
  await start('old');
  const page = await onOld(browser, `rel-again-${Date.now()}`, 'allow');
  const before = await running(page);
  // The install waits for one file: a phone's connection.
  let go = () => {};
  const held = new Promise<void>((done) => (go = done));
  let waiting = false;
  await deploy('new', undefined, (path) => {
    if (path !== '/favicon.svg') return;
    waiting = true;
    return held;
  });
  await page.evaluate(async () => {
    void (await navigator.serviceWorker.getRegistration())!.update();
  });
  await expect.poll(() => waiting).toBe(true);
  await page.reload();
  await expect(row(page, 'Kept')).toBeVisible();
  await page.waitForTimeout(1000);
  go();
  await comesToAnother(page, before);
  await stop();
  await page.reload();
  await expect(row(page, 'Kept')).toBeVisible();
  expect(await running(page)).not.toBe(before);
});

test('a page opened while the next version installs: the worker leaves that one its cache (LvfQ3dSJ)', async ({
  browser,
}) => {
  // This release, then itself under another version's name.
  const own = /version: "([^"]+)"/.exec(fileOf('new', 'index.html'))![1]!;
  const next = (file: string) => fileOf('new', file).replaceAll(own, `${own}-next`);
  await start('new');
  const page = await onOld(browser, `rel-next-${Date.now()}`, 'allow');
  let go = () => {};
  const held = new Promise<void>((done) => (go = done));
  let waiting = false;
  await deploy('new', undefined, (path) => {
    if (path === '/') return next('index.html');
    if (path === '/service-worker.js') return next('service-worker.js');
    if (path !== '/favicon.svg') return;
    waiting = true;
    return held;
  });
  await page.evaluate(async () => {
    void (await navigator.serviceWorker.getRegistration())!.update();
  });
  await expect.poll(() => waiting).toBe(true);
  await page.reload();
  await expect(row(page, 'Kept')).toBeVisible();
  await page.waitForTimeout(1000);
  const cached = () => page.evaluate(() => caches.keys());
  expect(await cached()).toContain(`shell-${own}-next`);
  const taken = page.evaluate(
    () =>
      new Promise<void>((done) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => done(), { once: true }),
      ),
  );
  go();
  await taken;
  // Tidied up at the next start, by the version that took over.
  await page.reload();
  await expect(row(page, 'Kept')).toBeVisible();
  await expect.poll(cached).not.toContain(`shell-${own}`);
});
