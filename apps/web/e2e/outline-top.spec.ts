import { expect } from '@playwright/test';
import { test, setUp } from './helpers';

/**
 * A list with sections and no tasks outside them starts with its first heading (no Add a task row
 * or empty room above it) (RI8CBGaz). (The outline beside it, lined up with that
 * heading, went with the islands, BOuZt1bm.)
 */

test('desktop: the list starts with its first heading', { tag: '@visual' }, async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 2600, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-outline-top-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Plan', {
        sections: ['Backlog', 'Doing'],
        tasks: [
          { title: 'Write the notes', section: 'Backlog' },
          { title: 'Ship it', section: 'Doing' },
        ],
      }),
    ),
  );
  const heading = a.getByTestId('section-name').first();
  await expect(heading).toHaveText('Backlog');

  // Nothing above the first heading: the tasks without a section take no room, no Add a task.
  const loose = a.locator('main [data-add-group]:not([data-section-id])');
  const first = a.locator('main [data-add-group][data-section-id]').first();
  expect(
    Math.abs((await first.boundingBox())!.y - (await loose.boundingBox())!.y),
  ).toBeLessThanOrEqual(0.5);
  const head = (await heading.boundingBox())!;
  for (const row of await a.locator('main [data-add-row]').all())
    expect((await row.boundingBox())!.y).toBeGreaterThan(head.y);

  await ctx.close();
});
