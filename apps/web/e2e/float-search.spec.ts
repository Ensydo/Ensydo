import { expect, type CDPSession, type Locator } from '@playwright/test';
import { setUp, test, touchAgain } from './helpers';

/**
 * The floating search on phones : Go to tapped shows the
 * recents and the field; tapped again, that part comes loose from the bar as the search, in the
 * same place, and finds places, lists, tags and tasks. Its field is at its top, no grip; swiped down, it goes like a sheet.
 */

type Point = { x: number; y: number };

function finger(cdp: CDPSession) {
  let t = Date.now() / 1000;
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: Point, gap = 0.016) => {
    t += gap;
    return cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: p ? [{ x: p.x, y: p.y }] : [],
      timestamp: t,
    });
  };
  return {
    down: (p: Point) => send('touchStart', p, 0),
    move: (p: Point) => send('touchMove', p),
    up: () => send('touchEnd'),
  };
}

/** Where a row sits, from the screen's top, once nothing moves it any more */
async function settledTop(l: Locator) {
  await expect(l).toBeVisible();
  // (Not on a scroll timeline: the phone's scroll indicator follows the scroll, it doesn't end)
  // One cancelled as another takes its place rejects `finished`: then the next one is waited for.
  await l.evaluate(async () => {
    const moving = () =>
      document
        .getAnimations()
        .filter((a) => a.timeline instanceof DocumentTimeline && a.playState !== 'finished');
    for (let now = moving(); now.length; now = moving())
      await Promise.all(now.map((a) => a.finished.catch(() => {})));
  });
  return (await l.boundingBox())!.y;
}

// @feature:search.open-shortcut
test('phone float search: lifts in place, finds places and tags, pulls away', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(
    a,
    `e2e-float-search-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => {
      await s.tasks(s.inbox, [{ title: 'Buy stamps', tags: ['errands'] }]);
      s.open(await s.list('Groceries', { tasks: ['Milk'] }));
    },
  );
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  const f = finger(await ctx.newCDPSession(a));
  const go = a.getByTestId('fab-go');
  const bar = a.getByTestId('nav-bar');

  // Go to tapped: the recents and the field in the bar's card.
  await go.tap();
  const card = a.getByTestId('nav-menu-go');
  await expect(card.getByTestId('nav-search')).toBeVisible();
  const fieldInCard = await settledTop(card.getByTestId('nav-search'));

  // Tapped again: the search, its field where the card had it (pressing search twice must not change how the top of
  // the card is laid out), the field
  // focused for typing, the bar out of the way.
  await go.tap();
  const search = a.getByTestId('fs-float');
  const input = a.getByTestId('fs-input');
  await expect(search).toBeVisible();
  await expect(input).toBeFocused();
  await expect(bar).toBeHidden();
  // (The field's row: the input sits inside it.)
  const field = input.locator('xpath=ancestor::label[1]');
  expect(Math.abs((await settledTop(field)) - fieldInCard)).toBeLessThan(1);

  // The app's own places by name (Upcoming must be findable).
  await a.keyboard.type('upco');
  await expect(
    search.locator('[data-testid="fs-result"][data-fs-kind="place"]', { hasText: 'Upcoming' }),
  ).toBeVisible();

  // Tags: their view.
  await input.fill('errand');
  const tag = search.locator('[data-testid="fs-result"][data-fs-kind="tag"]', {
    hasText: 'errands',
  });
  await expect(tag).toBeVisible();
  await tag.tap();
  await expect(search).toBeHidden();
  await expect(a).toHaveURL(/errands/);
  await expect(bar).toBeVisible();

  // The field at the card's top: nothing of the card above it.
  await go.tap();
  await go.tap();
  await expect(search).toBeVisible();
  await settledTop(field);
  const fieldBox = (await field.boundingBox())!;
  const below = search.locator(
    '[data-testid=nav-recent], [data-testid=nav-recent-task], [data-testid=fs-result]',
  );
  await expect(below.first()).toBeVisible();
  for (const el of await below.all())
    expect((await el.boundingBox())!.y).toBeGreaterThanOrEqual(fieldBox.y + fieldBox.height - 1);
  await expect(a.getByTestId('fs-grip')).toHaveCount(0);

  // Swiped down from its top (no grip): it goes, and the bar is back.
  const fb = (await field.boundingBox())!;
  const from = { x: fb.x + fb.width / 2, y: fb.y + 4 };
  await f.down(from);
  for (let i = 1; i <= 10; i++) await f.move({ x: from.x, y: from.y + i * 30 });
  await f.up();
  await expect(search).toBeHidden();
  await expect(input).toBeHidden();
  await expect(bar).toBeVisible();

  await ctx.close();
});
