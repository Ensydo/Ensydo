import { execSync } from 'node:child_process';
import { expect, type Browser, type Page } from '@playwright/test';
import {
  test,
  setUp,
  anotherDevice,
  tasks,
  syncNow,
  saved,
  addTask,
  localRecords,
  syncStatus,
} from './helpers';

// Sync under the conditions people put it through, on every stack the suite runs on, the full
// Rust one included (rNnIhgCz): the same task edited on two devices at once, a long stretch
// offline, a big account, the server gone for a while with the app open. dogfood.spec.ts has the
// everyday paths, server-restart.spec.ts the data across a restart; sharing, attachments, a new
// device's first sync, reset and account deletion are their own specs'.

/** A device of its own; service workers blocked, as Playwright's offline mode misses theirs */
async function device(browser: Browser) {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  return { ctx, page: await ctx.newPage() };
}

/** The task row titled exactly `title` ('New 1' isn't 'New 10') */
const row = (page: Page, title: string) =>
  tasks(page).filter({ has: page.getByTestId('task-title').getByText(title, { exact: true }) });

/** Every item the device holds, by ID, as its record says: two devices in step hold the same */
async function items(page: Page): Promise<string[]> {
  return (await localRecords(page))
    .flatMap((r) => (r.payload?.type === 'item' ? [`${r.id} ${sorted(r.payload)}`] : []))
    .sort();
}

/** JSON with every object's keys in order: the same record, whatever order its fields came in */
const sorted = (value: unknown): string =>
  JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)))
      : v,
  );

/** Both devices sync until each has the other's, then hold the same items */
async function inStep(a: Page, b: Page) {
  await syncNow(a);
  await syncNow(b);
  await syncNow(a);
  await expect
    .poll(async () => {
      const [x, y] = await Promise.all([items(a), items(b)]);
      return x.join('\n') === y.join('\n');
    })
    .toBe(true);
}

async function openCard(page: Page, title: string) {
  await row(page, title).getByTestId('task-title').click();
  return page.getByTestId('task-detail');
}

async function closeCard(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('task-detail')).toHaveCount(0);
  await saved(page);
}

// @feature:sync.merge
test('the same task edited on two devices at once: titles agree, both descriptions and the done stay (rNnIhgCz)', async ({
  browser,
}) => {
  const user = `e2e-sync-same-${Date.now()}`;
  const a = await device(browser);
  await setUp(a.page, user, async (s) => {
    s.open(
      await s.list('Home', {
        tasks: [{ title: 'Paint the fence', body: 'Buy paint\n\nSand it first' }, 'Fix the tap'],
      }),
    );
  });
  const b = await device(browser);
  await anotherDevice(b.page, user);
  await b.page.getByTestId('list').filter({ hasText: 'Home' }).click();
  await expect(row(b.page, 'Paint the fence')).toBeVisible();

  // Both online, neither has seen the other's edit: the same title (one wins, on both), the
  // description's start on A and its end on B (both kept: lines apart merge). B's news of A's
  // edit waits until B has made its own (its pulls held), as when both write in the same moment;
  // B's push then finds the server ahead, and B merges.
  let letPull = () => {};
  const held = new Promise<void>((done) => (letPull = done));
  await b.ctx.route('**/api/sync/pull*', async (route) => {
    await held;
    await route.fallback().catch(() => {}); // (handled already if the page went on without it)
  });
  let card = await openCard(a.page, 'Paint the fence');
  await card.getByLabel('Title').fill('Paint the fence white');
  await card.getByLabel('Description').fill('Buy white paint\n\nSand it first');
  await card.getByLabel('Description').blur();
  await closeCard(a.page);
  card = await openCard(b.page, 'Paint the fence');
  await card.getByLabel('Title').fill('Paint the fence green');
  await card.getByLabel('Description').fill('Buy paint\n\nSand it first\n\nTwo coats');
  await card.getByLabel('Description').blur();
  await closeCard(b.page);
  await b.ctx.unroute('**/api/sync/pull*');
  letPull();
  await inStep(a.page, b.page);
  // (Renamed: by the start of its title.)
  const fence = (page: Page) => tasks(page).filter({ hasText: 'Paint the fence' });
  const title = await fence(a.page).getByTestId('task-title').textContent();
  expect(['Paint the fence white', 'Paint the fence green']).toContain(title?.trim());
  for (const { page } of [a, b]) {
    await expect(fence(page)).toHaveCount(1);
    await fence(page).getByTestId('task-title').click();
    card = page.getByTestId('task-detail');
    await expect(card.getByLabel('Description')).toContainText('Buy white paint');
    await expect(card.getByLabel('Description')).toContainText('Two coats');
    await closeCard(page);
  }

  // B offline checks off the tap A writes in meanwhile: done and the words both stay.
  await b.ctx.setOffline(true);
  await row(b.page, 'Fix the tap').getByRole('checkbox', { name: 'Mark as done' }).click();
  await expect(row(b.page, 'Fix the tap')).toHaveCount(0);
  await saved(b.page);
  card = await openCard(a.page, 'Fix the tap');
  await card.getByLabel('Description').fill('Washer is 1/2 inch');
  await card.getByLabel('Description').blur();
  await closeCard(a.page);
  await syncNow(a.page);
  await b.ctx.setOffline(false);
  await inStep(a.page, b.page);
  const tap = (await localRecords(a.page)).find(
    (r) => r.payload?.type === 'item' && r.payload.fields.title === 'Fix the tap',
  );
  expect(tap?.payload?.type === 'item' && tap.payload.fields.completedAt).toBeTruthy();
  expect(tap?.payload?.type === 'item' && tap.payload.fields.body).toContain('Washer is 1/2 inch');
  for (const { page } of [a, b]) await expect(row(page, 'Fix the tap')).toHaveCount(0);
});

// @feature:notes.list-description
test('a list’s description typed in on one device while another adds a line keeps both (xPVCgqqw)', async ({
  browser,
}) => {
  const user = `e2e-sync-list-desc-${Date.now()}`;
  const a = await device(browser);
  await setUp(a.page, user, async (s) => {
    s.open(await s.list('Home', { description: 'Keys at Mia’s', tasks: ['One'] }));
  });
  const b = await device(browser);
  await anotherDevice(b.page, user);
  await b.page.getByTestId('list').filter({ hasText: 'Home' }).click();
  const field = (page: Page) => page.getByTestId('list-notes').getByRole('textbox');
  const stored = async (page: Page) =>
    (await localRecords(page)).flatMap((r) =>
      r.payload?.type === 'list' && r.payload.fields.name === 'Home'
        ? [r.payload.fields.description ?? '']
        : [],
    )[0];
  await expect(field(b.page)).toHaveText('Keys at Mia’s');
  // B is in the field, so what A writes meanwhile gets to B but isn't shown there yet.
  await field(b.page).click();
  await field(a.page).click();
  await a.page.keyboard.press('ControlOrMeta+Home');
  await a.page.keyboard.type('Alarm is off');
  await a.page.keyboard.press('Enter');
  await field(a.page).blur();
  await expect.poll(() => stored(a.page)).toContain('Alarm is off');
  await syncNow(a.page);
  await expect.poll(() => stored(b.page)).toContain('Alarm is off');
  await expect(field(b.page)).toBeFocused();
  await b.page.keyboard.press('ControlOrMeta+End');
  await b.page.keyboard.type(' until May');
  await field(b.page).blur();
  await expect.poll(() => stored(b.page)).toContain('until May');
  await syncNow(b.page);
  await syncNow(a.page);
  for (const { page } of [a, b]) {
    await expect.poll(() => stored(page)).toBe('Alarm is off\n\nKeys at Mia’s until May');
    await expect(field(page)).toContainText('Alarm is off');
    await expect(field(page)).toContainText('Keys at Mia’s until May');
  }
});

// @feature:offline.queue
test('a long stretch offline, 50 changes, then back: the other device ends up the same (rNnIhgCz)', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const user = `e2e-sync-long-${Date.now()}`;
  const old = Array.from({ length: 20 }, (_, i) => `Old ${i + 1}`);
  const a = await device(browser);
  await setUp(a.page, user, async (s) => {
    s.open(await s.list('Errands', { sections: ['Later'], tasks: old }));
    await s.list('Home');
  });
  const b = await device(browser);
  await anotherDevice(b.page, user);
  await b.page.getByTestId('list').filter({ hasText: 'Errands' }).click();
  await expect(row(b.page, 'Old 20')).toBeVisible();

  await a.ctx.setOffline(true);
  const menu = async (title: string, ...path: string[]) => {
    await row(a.page, title).click({ button: 'right' });
    for (const name of path) {
      // A test id for the items whose label is an icon's or a key's.
      if (name.startsWith('#')) await a.page.getByTestId(name.slice(1)).click();
      else await a.page.getByRole('menuitem', { name, exact: true }).click();
    }
  };
  // 20 new, 10 done, 5 deleted, 5 to another list, 5 to a section, 5 renamed: 50 changes.
  for (let i = 1; i <= 20; i++) await addTask(a.page, `New ${i}`);
  for (let i = 1; i <= 10; i++)
    await row(a.page, `New ${i}`).getByRole('checkbox', { name: 'Mark as done' }).click();
  for (let i = 1; i <= 5; i++) await menu(`Old ${i}`, '#detail-delete');
  for (let i = 6; i <= 10; i++) await menu(`Old ${i}`, '#more-move', 'Home');
  for (let i = 11; i <= 15; i++) await menu(`Old ${i}`, '#more-expand', 'Move to section', 'Later');
  for (let i = 16; i <= 20; i++) {
    const card = await openCard(a.page, `Old ${i}`);
    await card.getByLabel('Title').fill(`Renamed ${i}`);
    await card.getByLabel('Title').blur();
    await closeCard(a.page);
  }
  await saved(a.page);

  await a.ctx.setOffline(false);
  await inStep(a.page, b.page);
  // What B shows: the open tasks of each list, once each.
  const errands = [
    ...Array.from({ length: 10 }, (_, i) => `New ${i + 11}`),
    ...Array.from({ length: 5 }, (_, i) => `Old ${i + 11}`),
    ...Array.from({ length: 5 }, (_, i) => `Renamed ${i + 16}`),
  ];
  await expect(tasks(b.page)).toHaveCount(errands.length);
  for (const title of errands) await expect(row(b.page, title)).toHaveCount(1);
  await b.page.getByTestId('list').filter({ hasText: 'Home' }).click();
  await expect(tasks(b.page)).toHaveCount(5);
});

test('a big account: 1,000 tasks reach a new device, which opens and scrolls them (rNnIhgCz)', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const user = `e2e-sync-big-${Date.now()}`;
  const a = await device(browser);
  await setUp(a.page, user, async (s) => {
    for (const name of ['Work', 'Home', 'Errands', 'Reading', 'Garden'])
      await s.list(name, {
        tasks: Array.from({ length: 200 }, (_, i) => ({
          title: `${name} ${i + 1}`,
          body: `Notes for ${name.toLowerCase()} task ${i + 1}`,
        })),
      });
  });
  const b = await device(browser);
  const started = Date.now();
  await anotherDevice(b.page, user, { synced: 60_000 });
  const firstSync = Date.now() - started;
  test
    .info()
    .annotations.push({ type: 'first sync of 1,000 tasks', description: `${firstSync} ms` });
  await expect
    .poll(async () => (await localRecords(b.page)).filter((r) => r.payload?.type === 'item').length)
    .toBeGreaterThanOrEqual(1000);

  // The last list's last task, scrolled to.
  await b.page.getByTestId('list').filter({ hasText: 'Garden' }).click();
  await expect(row(b.page, 'Garden 1').first()).toBeVisible();
  await expect(async () => {
    await b.page.mouse.move(600, 400);
    await b.page.mouse.wheel(0, 4000);
    await expect(row(b.page, 'Garden 200')).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 30_000 });

  // And it syncs on from there both ways.
  await addTask(b.page, 'Garden 201');
  await syncNow(b.page);
  await syncNow(a.page);
  await a.page.getByTestId('list').filter({ hasText: 'Garden' }).click();
  await expect(async () => {
    await a.page.mouse.move(600, 400);
    await a.page.mouse.wheel(0, 4000);
    await expect(row(a.page, 'Garden 201')).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 30_000 });
});

// @feature:offline.queue
test('the server gone for a while with the app open: it comes back by itself, nothing lost (rNnIhgCz)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const user = `e2e-sync-outage-${Date.now()}`;
  const a = await device(browser);
  await setUp(a.page, user, async (s) => {
    s.open(await s.list('Home', { tasks: ['Before'] }));
  });
  const b = await device(browser);
  await anotherDevice(b.page, user);
  await b.page.getByTestId('list').filter({ hasText: 'Home' }).click();

  // The outage. E2E_OUTAGE_CMD stops the real servers and starts them again (`<cmd> down`, then
  // `<cmd> up`: crates/dev/full-rust-stack.sh; only with this spec alone, as it cuts every other
  // test's server too); else the devices find it gone as they would: every request refused, the
  // event streams cut.
  const outage = process.env.E2E_OUTAGE_CMD;
  const down = async () => {
    if (outage) return void execSync(`${outage} down`, { stdio: 'inherit' });
    for (const { ctx } of [a, b]) {
      await ctx.route('**/api/**', (route) => route.fulfill({ status: 502, body: 'Bad Gateway' }));
      await ctx.setOffline(true);
      await ctx.setOffline(false);
    }
  };
  const up = async () => {
    if (outage) return void execSync(`${outage} up`, { stdio: 'inherit' });
    for (const { ctx } of [a, b]) await ctx.unroute('**/api/**');
  };
  await down();
  await addTask(a.page, 'During on A');
  await addTask(b.page, 'During on B');
  await saved(a.page);
  await saved(b.page);
  await up();

  // Back: neither is touched again; each gets the other's change on its own.
  for (const { page } of [a, b]) {
    for (const title of ['Before', 'During on A', 'During on B'])
      await expect(row(page, title)).toHaveCount(1, { timeout: 90_000 });
    await expect(syncStatus(page)).toHaveAttribute('data-state', 'synced', { timeout: 30_000 });
  }
});
