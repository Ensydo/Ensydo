import { expect, type CDPSession, type Locator } from '@playwright/test';
import { setUp, tasks, test, touchAgain } from './helpers';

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

// Opening, it goes where the keyboard ended last time, before that is up. None came (a hardware
// keyboard by now, or gone again before the page heard of it): it hung there, over an empty half.
// @feature:search.search
test('phone float search: no keyboard comes, and it goes down to the bar (AGvzrtMO)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(
    a,
    `e2e-float-search-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => {
      s.open(await s.list('Groceries', { tasks: ['Oat milk'] }));
    },
  );
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  const bar = a.getByTestId('nav-bar');
  const go = a.getByTestId('fab-go');
  const search = a.getByTestId('fs-float');
  const input = a.getByTestId('fs-input');
  const bottom = async () => {
    const b = (await search.boundingBox())!;
    return b.y + b.height;
  };
  await expect(bar).toBeVisible();
  const above = (await bar.boundingBox())!.y;
  // A keyboard that came once, for any field (what the page remembers of it).
  await a.evaluate(() =>
    localStorage.setItem(
      'ensydo:keyboard-resized-top',
      JSON.stringify({ width: 390, height: 844, top: 500 }),
    ),
  );
  await go.tap();
  await go.tap();
  await expect(input).toBeFocused();
  // Where the keyboard would be...
  await expect.poll(bottom).toBeLessThanOrEqual(500);
  // ...and down again as none came, still open and typed in: after 2.5 s of drawn frames, a long one
  // as at most 100 ms. Counted here as the app does, as a busy runner takes longer over them.
  await a.evaluate(
    () =>
      new Promise<void>((done) => {
        let waited = 0;
        let prev = performance.now();
        requestAnimationFrame(function wait(now) {
          waited += Math.max(0, Math.min(now - prev, 100));
          prev = now;
          if (waited < 2600) requestAnimationFrame(wait);
          else done();
        });
      }),
  );
  await expect.poll(bottom).toBeGreaterThan(700);
  expect(await bottom()).toBeLessThanOrEqual(Math.ceil(above) + 1);
  await expect(input).toBeFocused();
  await input.fill('oat');
  await expect(search.locator('[data-fs-kind="task"]', { hasText: 'Oat milk' })).toBeVisible();
  await ctx.close();
});

// The keyboard closed: with something typed the search stays with its results, with nothing typed
// it goes with it. (The page gets shorter for a phone's keyboard, as here.)
// @feature:search.search
// @feature:search.recent
test('phone float search: closing the keyboard keeps what was typed (tC557qOX)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(
    a,
    `e2e-float-search-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => {
      s.open(await s.list('Groceries', { tasks: ['Oat milk'] }));
    },
  );
  await touchAgain(a);
  /**
   * The keyboard up or away, once the page has heard of it: nobody closes one that isn't up yet.
   * (Search goes where one ended last time before it is up, so its place alone doesn't tell.)
   */
  const keyboard = async (up: boolean) => {
    const height = up ? 500 : 844;
    await a.setViewportSize({ width: 390, height });
    await a.waitForFunction((h) => innerHeight === h, height);
    await a.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
  };
  await keyboard(false);
  const go = a.getByTestId('fab-go');
  const bar = a.getByTestId('nav-bar');
  const search = a.getByTestId('fs-float');
  const input = a.getByTestId('fs-input');
  const result = search.locator('[data-fs-kind="task"]', { hasText: 'Oat milk' });
  const bottom = async () => {
    const b = (await search.boundingBox())!;
    return b.y + b.height;
  };
  /** Back takes the search's own history entry: there by then */
  const entry = () => expect(a.locator('html[data-pushing], html[data-backing]')).toHaveCount(0);
  const back = async () => {
    await entry();
    await a.evaluate(() => history.back());
  };
  const open = async () => {
    await expect(bar).toBeVisible();
    await go.tap();
    await go.tap();
    await expect(input).toBeFocused();
    await settledTop(search);
    await keyboard(true);
    // On the keyboard.
    await expect.poll(bottom).toBeLessThanOrEqual(500);
  };
  /** The browser's id of the history entry shown */
  const cdp = await ctx.newCDPSession(a);
  const shown = async () => {
    const { currentIndex, entries } = await cdp.send('Page.getNavigationHistory');
    return entries[currentIndex]!.id;
  };
  const above = (await bar.boundingBox())!.y;

  await test.step('nothing typed: it goes with the keyboard', async () => {
    await open();
    await expect(search).toBeVisible();
    await keyboard(false);
    await expect(search).toBeHidden();
  });

  await test.step('typed: the results stay, down where the bar is', async () => {
    await open();
    await input.fill('oat');
    await expect(result).toBeVisible();
    await keyboard(false);
    await expect.poll(bottom).toBeGreaterThan(700);
    // (A closing one is still there for a moment, and has let go of the bar.)
    await a.waitForTimeout(700);
    await expect(search).toBeVisible();
    await expect(bar).toBeHidden();
    await expect(input).toHaveValue('oat');
    await expect(result).toBeVisible();
    expect(await bottom()).toBeLessThanOrEqual(Math.ceil(above) + 1);
  });

  await test.step('the keyboard again, and the next Back only closes that', async () => {
    await input.tap();
    await keyboard(true);
    await expect.poll(bottom).toBeLessThanOrEqual(500);
    await entry();
    const own = await shown();
    // Android sends the page the keyboard's Back too, before the keyboard goes...
    await back();
    await keyboard(false);
    await a.waitForTimeout(700);
    await expect(result).toBeVisible();
    // (Its own entry again, not a new one: the browser's next Back skipped the whole app then.)
    await entry();
    expect(await shown()).toBe(own);
    // ...or right after.
    await input.tap();
    await keyboard(true);
    await expect.poll(bottom).toBeLessThanOrEqual(500);
    await entry();
    await a.evaluate(() => addEventListener('resize', () => history.back(), { once: true }));
    await keyboard(false);
    await a.waitForTimeout(700);
    await expect(result).toBeVisible();
    await entry();
    expect(await shown()).toBe(own);
  });

  await test.step('Back once more closes it, on the same page', async () => {
    const url = a.url();
    await back();
    await expect(search).toBeHidden();
    await expect(bar).toBeVisible();
    expect(a.url()).toBe(url);
  });

  await test.step('a window made shorter, no keyboard: the second Back closes it', async () => {
    await open();
    await input.fill('oat');
    await back();
    await a.waitForTimeout(700);
    await expect(search).toBeVisible();
    await back();
    await expect(search).toBeHidden();
    await keyboard(false);
  });

  await test.step('the phone turned: its history entry goes with it', async () => {
    const at = () => a.evaluate(() => history.state['sveltekit:metadata'].historyIndex as number);
    await entry();
    const before = await at();
    expect(before).toBeGreaterThan(0);
    await open();
    await input.fill('oat');
    await keyboard(false);
    await expect.poll(bottom).toBeGreaterThan(700);
    await entry();
    expect(await at()).toBe(before + 1);
    await a.setViewportSize({ width: 844, height: 390 });
    await expect(search).toHaveCount(0);
    await expect.poll(at).toBe(before);
    await keyboard(false);
  });

  await test.step('a notification closes it, typed or not, the keyboard up', async () => {
    const detail = a.getByTestId('task-detail');
    const id = await tasks(a).first().getAttribute('data-task-id');
    await open();
    await input.fill('oat');
    await expect(result).toBeVisible();
    await entry();
    // What the service worker posts when one is tapped.
    await a.evaluate(
      (taskId) =>
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent('message', { data: { type: 'focus', taskId } }),
        ),
      id,
    );
    await expect(detail).toBeVisible();
    await expect(search).toBeHidden();
    await keyboard(false);
    await expect(a).toHaveURL(/\/t\//);
    await back();
    await expect(detail).toBeHidden();
  });

  await test.step('a tap beside it closes it, typed or not, and a result opens', async () => {
    await open();
    await input.fill('oat');
    await expect(result).toBeVisible();
    await a.waitForTimeout(500);
    await a.getByTestId('fs-scrim').tap({ position: { x: 195, y: 20 } });
    await keyboard(false);
    await expect(search).toBeHidden();

    await open();
    await input.fill('oat');
    await keyboard(false);
    await expect.poll(bottom).toBeGreaterThan(700);
    await result.tap();
    await expect(search).toBeHidden();
  });

  await ctx.close();
});
