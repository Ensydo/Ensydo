import { expect, type Locator, type Page } from '@playwright/test';
import { setUp, tasks, test } from './helpers';

/**
 * A larger text size set in the browser (bOl5nuCD): the layout goes to the one with room for the
 * text, all of it at once, and nothing needed is cut off.
 */
async function textSize(page: Page, px: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.setFontSizes', { fontSizes: { standard: px, fixed: px } });
}
const box = async (l: Locator) => (await l.boundingBox())!;
/** All of its text shows: not cut short, and inside the window */
async function whole(page: Page, l: Locator) {
  await expect(l).toBeInViewport({ ratio: 1 });
  expect(await l.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
}
const list = async (page: Page, who: string) => {
  await setUp(page, `e2e-large-${who}-${Date.now()}`, async (s) => {
    s.open(await s.list('Household', { tasks: ['Paint wall', 'Buy milk'] }));
  });
};

// @feature:views.phone-bar
test('a narrow window with large text is a phone’s: its bar goes to the other places', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 800, height: 900 } })).newPage();
  await list(a, 'window');
  await expect(a.getByTestId('nav-bar')).toHaveCount(0);
  await textSize(a, 24);
  // (The browser's setting is there from the start; set by the test, it doesn't tell the page)
  await a.reload();
  await expect(a.getByTestId('nav-bar')).toBeVisible();
});

// @feature:calendar.views
test('a phone at 200 % text: the names and the buttons of a list, a task, the calendar and Routines show whole', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
  await list(a, 'phone');
  await textSize(a, 32);
  await whole(a, a.locator('[data-page-title]'));

  await tasks(a).first().getByTestId('task-title').click();
  const place = a.getByTestId('detail-place');
  await expect(place).toBeVisible();
  const actions = a.locator('[data-quick-actions]');
  await expect
    .poll(
      async () => (await box(place)).y + (await box(place)).height <= (await box(actions)).y + 1,
    )
    .toBe(true);
  await expect(actions).toBeInViewport({ ratio: 1 });

  await a.goto('/calendar');
  await whole(a, a.getByTestId('calendar-title'));
  for (const id of ['calendar-today', 'calendar-layers-button', 'view-options', 'calendar-plan'])
    await expect(a.getByTestId(id)).toBeInViewport({ ratio: 1 });

  await a.goto('/routines');
  await whole(a, a.locator('[data-page-title]'));
  await expect(a.getByTestId('view-options')).toBeInViewport({ ratio: 1 });
});

// @feature:settings.text-size
test('the app’s own text size adds to the browser’s, it doesn’t replace it', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await list(a, 'setting');
  const rem = () =>
    a.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
  await a.evaluate(() => (document.documentElement.dataset.text = 'large'));
  expect(await rem()).toBe(17);
  await textSize(a, 32);
  await expect.poll(rem).toBe(34);
});

// @feature:views.sidebar
test('a wide window with large text: the sidebar is as much wider, its edge follows the mouse', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 1700, height: 950 } })).newPage();
  await list(a, 'sidebar');
  await textSize(a, 32);
  await a.reload();
  const edge = a.getByTestId('sidebar-resize');
  await expect(edge).toBeVisible();
  const side = a.locator('[data-slot=sidebar-container]');
  const width = async () => (await box(side)).width;
  const before = await width();
  expect(before).toBeGreaterThan(500);
  const at = await box(edge);
  const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
  await a.mouse.move(x, y);
  await a.mouse.down();
  await a.mouse.move(x + 100, y, { steps: 8 });
  await a.mouse.up();
  await expect.poll(width).toBe(before + 100);
  // Kept as at the normal size, so it isn't wider still the next time.
  await a.reload();
  await expect.poll(width).toBe(before + 100);
});

// @feature:views.sidebar
test('the outline before the app loads has the app’s sidebar, at any text size', async ({
  browser,
}) => {
  const c = await browser.newContext({
    viewport: { width: 1700, height: 950 },
    serviceWorkers: 'block',
  });
  const a = await c.newPage();
  await list(a, 'outline');
  let go = () => {};
  let held = Promise.resolve();
  await a.route('**/*.js', async (r) => {
    await held;
    await r.continue();
  });
  for (const [browserPx, own, kept] of [
    [16, 'normal', 300],
    [16, 'xlarge', 270],
    [20, 'normal', 290],
    [32, 'normal', 270],
    [32, 'large', 400],
  ] as const) {
    await textSize(a, browserPx);
    await a.evaluate(
      ([own, kept]) => {
        localStorage.setItem('ensydo:text-size', JSON.stringify(own));
        localStorage.setItem('ensydo:sidebar-w', JSON.stringify(kept));
      },
      [own, kept] as const,
    );
    held = new Promise((done) => (go = done));
    await a.reload({ waitUntil: 'commit' });
    const outline = a.locator('#boot-shell .bs-side');
    await expect(outline).toBeVisible();
    const before = (await box(outline)).width;
    go();
    const side = a.locator('[data-slot=sidebar-container]');
    await expect(side).toBeVisible();
    expect((await box(side)).width, `${browserPx} px, ${own}, ${kept}`).toBe(before);
  }
});
