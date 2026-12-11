import { expect, type Page, type Route } from '@playwright/test';
import { decodeWire, encodeWire } from '@ensydo/core/wire';
import { test, setUp, anotherDevice, tasks } from './helpers';

/**
 * Holds the page's pulls while `hold.on`: they wait for `hold.release`, then go through (or fail
 * like a dropped connection with `hold.fail`). One route for the whole test.
 */
async function holdPulls(page: Page) {
  let open!: () => void;
  const hold = {
    on: true,
    fail: false,
    released: new Promise<void>((r) => (open = r)),
    release() {
      hold.on = false;
      open();
    },
  };
  await page.route('**/api/sync/pull', async (route: Route) => {
    if (hold.fail) return route.abort('internetdisconnected');
    if (hold.on) await hold.released;
    if (hold.fail) return route.abort('internetdisconnected');
    await route.continue();
  });
  return hold;
}

async function seeded(browser: import('@playwright/test').Browser, user: string) {
  const a = await (await browser.newContext()).newPage();
  await setUp(a, user, async (s) => {
    await s.tasks(s.inbox, [{ title: 'Water the plants' }]);
  });
  await expect(tasks(a)).toHaveCount(1);
}

test("a new device's first sync says it's getting the tasks instead of an empty screen", async ({
  browser,
}) => {
  const user = `e2e-first-sync-${Date.now()}`;
  await seeded(browser, user);

  const b = await (await browser.newContext()).newPage();
  const hold = await holdPulls(b);
  const opened = anotherDevice(b, user);
  const first = b.getByTestId('first-sync');
  await expect(first).toBeVisible({ timeout: 15_000 });
  await expect(first).toContainText('Getting your tasks');

  hold.release();
  await opened;
  await expect(first).toHaveCount(0);
  await expect(tasks(b).filter({ hasText: 'Water the plants' })).toBeVisible();
});

test('phone: a first sync that can\'t reach the server says so, and "Try again" brings the tasks', async ({
  browser,
}) => {
  const user = `e2e-first-sync-off-${Date.now()}`;
  await seeded(browser, user);

  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
  });
  const b = await ctx.newPage();
  const hold = await holdPulls(b);
  const opened = anotherDevice(b, user).catch(() => {});
  const first = b.getByTestId('first-sync');
  await expect(first).toBeVisible({ timeout: 15_000 });
  await expect(first).toContainText('Getting your tasks');

  hold.fail = true;
  hold.release();
  await expect(first).toHaveAttribute('data-state', 'offline', { timeout: 15_000 });
  await expect(first).toContainText("Can't reach the server");

  hold.fail = false;
  await first.getByRole('button', { name: 'Try again' }).click();
  await expect(first).toHaveCount(0, { timeout: 15_000 });
  await expect(tasks(b).filter({ hasText: 'Water the plants' })).toBeVisible();
  await opened;
});

test('a first sync that has brought the lists but not their tasks shows only its status, centred, with nothing to add yet', async ({
  browser,
}) => {
  const user = `e2e-first-sync-part-${Date.now()}`;
  const a = await (await browser.newContext()).newPage();
  await setUp(a, user, async (s) => {
    await s.list('Work', { tasks: ['Water the plants'] });
  });

  const b = await (await browser.newContext()).newPage();
  // The first page comes through saying more is waiting; the next one never comes.
  let pulls = 0;
  await b.route('**/api/sync/pull', async (route: Route) => {
    if (++pulls > 1) return new Promise<void>(() => {});
    const res = await route.fetch();
    const page = decodeWire(new Uint8Array(await res.body())) as { more: boolean };
    page.more = true;
    await route.fulfill({ response: res, body: Buffer.from(encodeWire(page)) });
  });
  void anotherDevice(b, user).catch(() => {});
  const first = b.getByTestId('first-sync');
  await expect(first).toContainText('Still getting your tasks', { timeout: 15_000 });
  await expect(b.getByRole('link', { name: 'Work' }).first()).toBeVisible();

  // Not the Inbox as if it were empty, nor its +.
  await expect(b.getByTestId('empty-list')).toHaveCount(0);
  await expect(b.getByTestId('header-add')).toHaveCount(0);
  // The spinner on its own row below the text, both in the middle of the pane (the status fills
  // the pane in the view's place).
  const text = (await first.getByText('Still getting your tasks').boundingBox())!;
  const spin = (await b.getByTestId('first-sync-spinner').boundingBox())!;
  const pane = (await first.boundingBox())!;
  expect(spin.y).toBeGreaterThanOrEqual(text.y + text.height);
  for (const box of [text, spin])
    expect(Math.abs(box.x + box.width / 2 - (pane.x + pane.width / 2))).toBeLessThan(2);
  expect(text.y).toBeGreaterThan(pane.y + pane.height / 4);
});
