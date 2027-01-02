import { expect, type Page } from '@playwright/test';
import { reload, saved, settled, setUp, tasks, test } from './helpers';

// A quick drag into another section: the pointer comes onto a row at one end and stops on its other
// half. The task lands on the side the pointer stopped at, not the one it came from (2JC2PLrP).

const row = (a: Page, title: string) => tasks(a).filter({ hasText: title }).first();

/** The order the rows are shown in, from top to bottom: the dragged one where it would land (its
 * place in the list, not the copy under the pointer) */
const shown = (a: Page) =>
  a
    .locator('main [data-testid=task-title]')
    .evaluateAll((els) =>
      els.filter((e) => !e.closest('[data-dnd-dragging]')).map((e) => e.textContent.trim()),
    );

/** Drags `title` onto `onto`: reaches it at `enter` of its height, lets go at `drop`. Returns the
 * order shown right before that. */
async function quickDrag(a: Page, title: string, onto: string, enter: number, drop: number) {
  await settled(a);
  const from = (await row(a, title).getByTestId('task-title').boundingBox())!;
  const to = (await row(a, onto).boundingBox())!;
  const name = (await row(a, onto).getByTestId('task-title').boundingBox())!;
  const y = from.y + from.height / 2;
  await a.mouse.move(from.x + 10, y);
  await a.mouse.down();
  await a.mouse.move(from.x + 10, y + 8, { steps: 3 });
  await a.mouse.move(name.x + 10, to.y + to.height * enter);
  // The rows have made room, which moves the target on a board: measure it again.
  await settled(a);
  const now = (await row(a, onto).boundingBox())!;
  await a.mouse.move(name.x + 10, now.y + now.height * drop);
  await settled(a);
  const order = await shown(a);
  await a.mouse.up();
  return order;
}

for (const layout of ['list', 'board'] as const)
  // @feature:sections.manage
  test(`${layout}: a task dragged quickly into another section lands on the half of the row it’s let go on`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-drag-quick-${layout}-${Date.now()}`, async (s) => {
      const list = await s.list('Projects', {
        layout,
        sections: ['Todo', 'Doing', 'Review'],
        tasks: [
          { title: 'Kitchen', section: 'Todo' },
          { title: 'Idea', section: 'Doing' },
          { title: 'Notes', section: 'Review' },
        ],
      });
      s.open(list);
    });
    const all = a.locator('main').getByTestId('task-title');
    await expect(all).toHaveText(['Kitchen', 'Idea', 'Notes']);

    // Onto Idea from above, let go on its lower part: below it.
    expect(await quickDrag(a, 'Kitchen', 'Idea', 0.2, 0.8)).toEqual(['Idea', 'Kitchen', 'Notes']);
    await expect(all).toHaveText(['Idea', 'Kitchen', 'Notes']);
    await saved(a);
    // Onto Idea from below, let go on its upper part: above it.
    expect(await quickDrag(a, 'Notes', 'Idea', 0.8, 0.2)).toEqual(['Notes', 'Idea', 'Kitchen']);
    await expect(all).toHaveText(['Notes', 'Idea', 'Kitchen']);
    await saved(a);
    await reload(a);
    await expect(all).toHaveText(['Notes', 'Idea', 'Kitchen']);
    await ctx.close();
  });

// @feature:sections.manage
test('list: held still around the middle of a row in another section, the rows don’t jump back and forth', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-drag-middle-${Date.now()}`, async (s) => {
    const list = await s.list('Projects', {
      sections: ['Todo', 'Doing'],
      tasks: [
        { title: 'Kitchen', section: 'Todo' },
        { title: 'Idea', section: 'Doing' },
      ],
    });
    s.open(list);
  });
  await expect(a.locator('main').getByTestId('task-title')).toHaveText(['Kitchen', 'Idea']);
  await settled(a);
  const from = (await row(a, 'Kitchen').getByTestId('task-title').boundingBox())!;
  const x = from.x + 10;
  await a.mouse.move(x, from.y + from.height / 2);
  await a.mouse.down();
  await a.mouse.move(x, from.y + from.height / 2 + 8, { steps: 3 });
  const to = (await row(a, 'Idea').boundingBox())!;
  await a.mouse.move(x, to.y + to.height * 0.2);
  await settled(a);
  for (const off of [-1, 0, 1]) {
    const now = (await row(a, 'Idea').boundingBox())!;
    const y = now.y + now.height / 2 + off;
    await a.mouse.move(x, y);
    await settled(a);
    // A hand that isn't quite still: past the middle it goes over once, and then stays there.
    const orders = [await shown(a)];
    for (const shake of [1, -1, 0, 1, -1, 0]) {
      await a.mouse.move(x, y + shake);
      await a.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );
      const order = await shown(a);
      if (order.join() !== orders.at(-1)!.join()) orders.push(order);
    }
    expect(orders.length, JSON.stringify(orders)).toBeLessThanOrEqual(2);
    // Back onto the upper part, for the next one.
    const again = (await row(a, 'Idea').boundingBox())!;
    await a.mouse.move(x, again.y + again.height * 0.2);
    await settled(a);
  }
  await a.mouse.up();
  await ctx.close();
});

// @feature:sections.manage
test('board: a tall card held at its top lands by the pointer, in one jump, not by its own middle', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-drag-tall-${Date.now()}`, async (s) => {
    const list = await s.list('Projects', {
      layout: 'board',
      sections: ['Todo', 'Doing'],
      tasks: [
        { title: `Kitchen ${'with a long name '.repeat(10).trim()}`, section: 'Todo' },
        { title: 'Idea', section: 'Doing' },
      ],
    });
    s.open(list);
  });
  const all = a.locator('main').getByTestId('task-title');
  await expect(all).toHaveText([/^Kitchen/, 'Idea']);
  await settled(a);
  const from = (await row(a, 'Kitchen').getByTestId('task-title').boundingBox())!;
  const idea = (await row(a, 'Idea').boundingBox())!;
  const card = (await row(a, 'Kitchen').boundingBox())!;
  // (Its middle is below Idea's while the pointer is on Idea's upper half.)
  expect(card.y + card.height / 2 - (from.y + 6)).toBeGreaterThan(idea.height * 0.3);
  await a.mouse.move(from.x + 10, from.y + 6);
  await a.mouse.down();
  await a.mouse.move(from.x + 10, from.y + 14, { steps: 3 });
  await a.mouse.move(idea.x + 30, idea.y + idea.height * 0.3);
  await settled(a);
  await a.mouse.up();
  const doing = a.locator('main [data-testid=column]').nth(1).getByTestId('task-title');
  await expect(doing).toHaveText([/^Kitchen/, 'Idea']);
  await ctx.close();
});
