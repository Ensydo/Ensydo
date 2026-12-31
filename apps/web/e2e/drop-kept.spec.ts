import { expect, type Browser, type Page } from '@playwright/test';
import { held, type Held } from './held';
import { anotherDevice, saved, setUp, settled, syncNow, tasks, test } from './helpers';
import type { Seeder } from './seed';

// What a drop saves is one write: it's there whole after the page goes away right behind it,
// without a connection, and next to what another device changed in the same tasks meanwhile.

const row = (page: Page, title: string) => tasks(page).filter({ hasText: title });

const TRIP = async (s: Seeder) =>
  s.open(
    await s.list('Trip', {
      sections: ['Before', 'There'],
      tasks: [
        { title: 'Tickets', section: 'Before' },
        { title: 'Passport', section: 'Before' },
        { title: 'Museum', section: 'There' },
        { title: 'Harbour', section: 'There' },
      ],
    }),
  );

/** Drags the row `title` to just above `onto`'s and lets go once it's in that section */
async function drop(page: Page, title: string, onto: string) {
  await settled(page);
  const sectionOf = (t: string, dragged = false) =>
    row(page, t)
      .and(page.locator(dragged ? '[data-dragging]' : '*'))
      .first()
      .evaluate((el) => el.closest('[data-section-id]')?.getAttribute('data-section-id'));
  const goal = await sectionOf(onto);
  const from = (await row(page, title).getByTestId('task-title').boundingBox())!;
  const x = from.x + 10;
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, from.y + from.height / 2 + 10, { steps: 3 });
  let steps = 12;
  await expect(async () => {
    const to = (await row(page, onto).first().boundingBox())!;
    await page.mouse.move(x, to.y - to.height * 0.2, { steps });
    steps = 4;
    await settled(page);
    expect(await sectionOf(title, true)).toBe(goal);
  }).toPass();
  await page.mouse.up();
}

/** Each task's section as the core holds it */
const sections = (h: Held) => Object.fromEntries(h.tasks.map((t) => [t.title, t.section]));
const titles = (page: Page) => tasks(page).getByTestId('task-title').allTextContents();

async function device(browser: Browser) {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  return { ctx, page: await ctx.newPage() };
}

// @feature:tasks.drag-reorder @feature:tasks.instant-edits
test('several tasks dropped into another section, then at once a reload: all of them are there', async ({
  page,
}) => {
  await setUp(page, `e2e-drop-cut-${Date.now()}`, TRIP);
  await expect(tasks(page)).toHaveCount(4);
  await row(page, 'Passport').click({ modifiers: ['ControlOrMeta'] });
  await row(page, 'Tickets').click({ modifiers: ['ControlOrMeta'] });
  await drop(page, 'Tickets', 'Harbour');
  await page.reload();
  await expect(tasks(page)).toHaveCount(4);
  expect(sections(await held(page))).toEqual({
    Harbour: 'There',
    Museum: 'There',
    Passport: 'There',
    Tickets: 'There',
  });
  // Together, in the order they had.
  const order = (await titles(page)).map((t) => t.trim());
  expect(order.indexOf('Passport') - order.indexOf('Tickets')).toBe(1);
});

// @feature:tasks.drag-reorder @feature:sync.merge @feature:offline.use
test('a task dropped offline on one device keeps what another device changed in it, on both', async ({
  browser,
}) => {
  const user = `e2e-drop-two-${Date.now()}`;
  const a = await device(browser);
  await setUp(a.page, user, TRIP);
  const b = await device(browser);
  await anotherDevice(b.page, user);
  await b.page.getByTestId('list').filter({ hasText: 'Trip' }).click();
  await expect(tasks(b.page)).toHaveCount(4);

  await a.ctx.setOffline(true);
  await drop(a.page, 'Tickets', 'Museum');
  await saved(a.page);
  // B, which hasn't seen that: Tickets is urgent, and Harbour moved to the other section.
  await row(b.page, 'Tickets').click({ button: 'right' });
  await b.page.getByRole('menuitemradio', { name: 'High' }).click();
  await drop(b.page, 'Harbour', 'Passport');
  await saved(b.page);
  await syncNow(b.page);

  await a.ctx.setOffline(false);
  await syncNow(a.page);
  await syncNow(b.page);
  for (const { page } of [a, b]) {
    await expect
      .poll(async () => sections(await held(page)))
      .toEqual({ Harbour: 'Before', Museum: 'There', Passport: 'Before', Tickets: 'There' });
    expect((await held(page)).tasks.find((t) => t.title === 'Tickets')?.priority).toBe(3);
  }
  // Both show the same order.
  await expect.poll(async () => (await titles(a.page)).join()).toBe((await titles(b.page)).join());
  for (const { ctx } of [a, b]) await ctx.close();
});
