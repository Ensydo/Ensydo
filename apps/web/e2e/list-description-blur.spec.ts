import { expect } from '@playwright/test';
import { test, setUp } from './helpers';

// @feature:notes.list-description
test('a click outside a list’s or a board’s description takes the cursor out of it', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-desc-blur-${Date.now()}`, async (s) => {
    await s.list('Plan', { layout: 'board', tasks: ['One', 'Two'] });
    s.open(await s.list('Work', { tasks: ['One', 'Two'] }));
  });
  for (const layout of ['list', 'board'] as const)
    await test.step(`a click outside a ${layout}’s description takes the cursor out of it`, async () => {
      if (layout === 'board') {
        await a.locator('[data-sidebar=menu-button]').filter({ hasText: 'Plan' }).click();
        await expect(a.locator('h1[data-page-title]')).toHaveText(/Plan/);
      }
      const box = a.getByTestId('list-notes').getByRole('textbox');
      const heading = a.locator('h1[data-page-title]');
      const spots = {
        // Above the sidebar's foot (Support Ensydo sits at its bottom)
        sidebar: [60, 500],
        'beside the title': [
          (await heading.boundingBox())!.x + 600,
          (await heading.boundingBox())!.y,
        ],
        'far right': [1200, 400],
        'bottom right': [1200, 740],
        'main, low': [700, 700],
        'main, middle': [700, 400],
      } as const;

      const things = {
        'a task’s row': () =>
          a
            .getByTestId('task')
            .first()
            .click({ position: { x: 3, y: 3 } }),
        'a task’s checkbox': () => a.getByTestId('task').first().getByRole('checkbox').click(),
      };
      for (const [name, click] of Object.entries(things)) {
        await box.click();
        await expect(box, `${name}: focused first`).toBeFocused();
        await click();
        await expect(box, `after a click on ${name}`).not.toBeFocused();
      }
      for (const [name, [x, y]] of Object.entries(spots)) {
        await box.click();
        await expect(box, `${name}: focused first`).toBeFocused();
        await a.mouse.click(x!, y!);
        await expect(box, `after a click ${name}`).not.toBeFocused();
      }
    });
  await ctx.close();
});

// @feature:notes.list-description
test('a tap outside a list’s description on a phone takes the cursor out of it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-desc-blur-phone-${Date.now()}`, async (s) =>
    s.open(await s.list('Work', { description: 'Q3 goals', tasks: ['One'] })),
  );
  await a.setViewportSize({ width: 390, height: 844 });
  const box = a.getByTestId('list-notes').getByRole('textbox');
  await box.tap();
  await expect(box).toBeFocused();
  await a.touchscreen.tap(200, 600);
  await expect(box).not.toBeFocused();
  await ctx.close();
});
