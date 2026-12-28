import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, addTask } from './helpers';

// ZxXsCbuv: new tasks landed on top, so "Book hotel", "Pack bags friday", "Check train times"
// typed one after another read in reverse. They go to the end of their list or section now, and
// the card they're written in opens there (far down the list: floating, the list scrolled there once it's added, HsQVRTru).

const titles = (a: Page) => a.locator('main').getByTestId('task-title');
const inSection = (a: Page, name: string) =>
  a
    .locator('main [data-section-id]')
    .filter({ has: a.locator('[data-section-heading]', { hasText: name }) })
    .getByTestId('task-title');

// @feature:tasks.add-again
test('desktop: tasks typed one after another keep their order, in the list and in a section', async ({
  page: a,
}) => {
  await setUp(a, `e2e-add-order-${Date.now()}`, async (s) => {
    const trip = await s.list('Trip', {
      sections: ['Packing'],
      tasks: ['Renew passport', { title: 'Socks', section: 'Packing' }],
    });
    s.open(trip);
  });
  await expect(titles(a)).toHaveText(['Renew passport', 'Socks']);

  // T with nothing under the pointer: after the list's tasks without a section.
  for (const t of ['Book hotel', 'Pack bags', 'Check train times']) await addTask(a, t);
  await expect(titles(a)).toHaveText([
    'Renew passport',
    'Book hotel',
    'Pack bags',
    'Check train times',
    'Socks',
  ]);

  // A section's Add a task: at its end.
  for (const t of ['Charger', 'Sunscreen']) {
    await a.getByRole('button', { name: 'Add a task to Packing' }).click();
    await a.keyboard.type(t);
    await a.keyboard.press('Enter');
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  }
  await expect(inSection(a, 'Packing')).toHaveText(['Socks', 'Charger', 'Sunscreen']);

  // Still so after a reload (the order is stored, not just shown).
  await a.reload();
  await expect(titles(a)).toHaveText([
    'Renew passport',
    'Book hotel',
    'Pack bags',
    'Check train times',
    'Socks',
    'Charger',
    'Sunscreen',
  ]);
});

// @feature:tasks.add
test('phone: + far down a long list writes the task in a floating card, the list still, and scrolls to it once added (HsQVRTru)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 760 },
  });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-add-order-phone-${Date.now()}`, async (s) => {
    await s.tasks(
      s.inbox,
      Array.from({ length: 40 }, (_, i) => ({ title: `Task ${i + 1}` })),
    );
  });
  await expect(tasks(a)).toHaveCount(40);
  await expect(titles(a).filter({ hasText: /^Task 40$/ })).not.toBeInViewport();
  const list = a.locator('main .overflow-y-auto').first();
  const scrolled = () => list.evaluate((el) => el.scrollTop);

  const card = a.getByTestId('new-task-card');
  const before = await scrolled();
  await a.getByTestId('fab-add').tap();
  // Over the page, not in place at the list's end: the list stays where it was until it's added
  // (it glided there as + was tapped, and again as the keyboard came, OTaOkWs8).
  await expect(card.getByLabel('Title')).toBeFocused();
  await expect(card).toHaveAttribute('data-floating');
  await expect(card).toBeInViewport();
  for (let i = 0; i < 4; i++) {
    expect(await scrolled()).toBe(before);
    await a.waitForTimeout(150);
  }
  await card.getByLabel('Title').fill('Book hotel');
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  // Added: its row, the list's last, scrolled into view.
  await expect(titles(a).last()).toHaveText('Book hotel');
  await expect(titles(a).last()).toBeInViewport();
  // The list's end in view now: the next one is written where it goes.
  await a.getByTestId('fab-add').tap();
  await expect(card.getByLabel('Title')).toBeFocused();
  await expect(card).toBeInViewport();
  await card.getByLabel('Title').fill('Pack bags');
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  await expect(titles(a).last()).toHaveText('Pack bags');
  await expect(titles(a).last()).toBeInViewport();
  await expect(titles(a)).toHaveText([
    ...Array.from({ length: 40 }, (_, i) => `Task ${i + 1}`),
    'Book hotel',
    'Pack bags',
  ]);
  await ctx.close();
});

// @feature:tasks.add
test('phone: a list of over 100 tasks, its end not built yet: it still scrolls to a task added there (5Pc6Ajlu)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 760 },
  });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-add-order-far-${Date.now()}`, async (s) => {
    await s.tasks(
      s.inbox,
      Array.from({ length: 130 }, (_, i) => ({ title: `Task ${i + 1}` })),
    );
  });
  // Over 100 rows, those far down are an empty box until they come near (WindowedRows).
  await expect(a.locator('main [data-rows-hidden]').last()).toBeAttached();

  const card = a.getByTestId('new-task-card');
  await a.getByTestId('fab-add').tap();
  await expect(card.getByLabel('Title')).toBeFocused();
  await expect(card).toHaveAttribute('data-floating');
  await card.getByLabel('Title').fill('Book hotel');
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  await expect(titles(a).filter({ hasText: /^Book hotel$/ })).toBeInViewport();
  // The list's end in view now: the next one is written where it goes.
  await a.getByTestId('fab-add').tap();
  await expect(card.getByLabel('Title')).toBeFocused();
  await expect(card).not.toHaveAttribute('data-floating');
  await ctx.close();
});
