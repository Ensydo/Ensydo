import { expect, type Locator } from '@playwright/test';
import { test, addTask, setUp, tasks } from './helpers';

/** Just after the title's text, on its last line (further right is outside the title, cVjkjxNx) */
const afterText = (title: Locator) =>
  title.evaluate((e) => {
    const r = document.createRange();
    r.selectNodeContents(e);
    const rects = [...r.getClientRects()];
    const last = rects[rects.length - 1]!;
    const box = e.getBoundingClientRect();
    return { x: last.right - box.left + 4, y: (last.top + last.bottom) / 2 - box.top };
  });

const URL =
  'https://docs.google.com/spreadsheets/d/1Ph7NQixWC4dWWMlOJ6KHnL4gHQyNZdSqb6_EQ4TZesw/edit?gid=350547864#gid=350547864';

// A title with a link is edited as it's shown: the link stays its text (its address only in the
// link's menu), so the title doesn't grow when clicked into and shrink again when left. It did:
// the click on the date button that left it landed outside the shrunken card and closed it
// (FasfJFiE).
test('a link in the title: editing it keeps the link as its text, and a button below still works', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-title-links-${Date.now()}`);
  // In place, as on a phone.
  await a.evaluate(() => localStorage.setItem('ensydo:task-details', '"inline"'));
  await a.reload();
  await addTask(a, `[Finance Timeline](${URL})`);
  await tasks(a)
    .filter({ hasText: 'Finance Timeline' })
    .click({ position: { x: 400, y: 10 } });
  const card = a.getByTestId('inline-detail');
  const title = card.locator('[data-detail-title]');
  // Left for the description, then clicked into again after the link (the usual way).
  await card.getByRole('textbox', { name: 'Description' }).click();
  const before = (await title.boundingBox())!;
  await title.click({ position: await afterText(title) });
  await expect(title).toBeFocused();

  // The date button below: its editor opens, the card stays.
  await card.getByRole('button', { name: 'When', exact: true }).click();
  await expect(a.getByTestId('when-type')).toBeVisible();
  await expect(card).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('when-type')).toHaveCount(0);

  // Typed into, the link stays its text and the title its height.
  await title.click({ position: await afterText(title) });
  await a.keyboard.press('End');
  await a.keyboard.type(' review');
  await expect(title).toHaveText('Finance Timeline review');
  expect((await title.boundingBox())!.height).toBe(before.height);

  // Saved as Markdown, the link as it was.
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  const row = tasks(a).filter({ hasText: 'Finance Timeline' });
  await expect(row.getByTestId('task-title')).toHaveText('Finance Timeline review');
  await expect(row.getByTestId('title-link')).toHaveAttribute('href', URL);

  // Typed before the link: the link stays one.
  await row.click({ position: { x: 400, y: 10 } });
  await title.click({ position: await afterText(title) });
  await expect(title).toBeFocused();
  await a.keyboard.press('Home');
  await a.keyboard.type('Check ');
  await expect(title).toHaveText('Check Finance Timeline review');
  await expect(title.getByTestId('title-link')).toHaveAttribute('href', URL);
  await ctx.close();
});

// Desktop: the mouse resting on a link in the details shows its menu (open, copy, edit, remove);
// moved away, it goes (x7t4QVhJ).
test('a link in the details: resting the mouse on it shows its menu', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-link-hover-${Date.now()}`);
  await a.evaluate(() => localStorage.setItem('ensydo:task-details', '"inline"'));
  await a.reload();
  await addTask(a, 'Read [the docs](https://example.com/docs)');
  await tasks(a)
    .filter({ hasText: 'Read' })
    .click({ position: { x: 400, y: 10 } });
  const card = a.getByTestId('inline-detail');
  const menu = a.getByTestId('link-menu');

  await card.getByTestId('detail-title').getByTestId('title-link').hover();
  await expect(menu).toContainText('https://example.com/docs');
  await expect(menu.getByRole('button', { name: 'Edit link' })).toBeVisible();
  // Over to the menu: it stays, and its buttons work.
  await menu.getByRole('button', { name: 'Copy link' }).hover();
  await a.waitForTimeout(500);
  await expect(menu).toBeVisible();
  await a.mouse.move(1200, 700);
  await expect(menu).toHaveCount(0);

  // A link in the description too.
  const description = card.getByRole('textbox', { name: 'Description' });
  await description.click();
  await a.keyboard.type('See https://example.com/more ');
  await expect(description.locator('a')).toHaveAttribute('href', 'https://example.com/more');
  await description.locator('a').hover();
  await expect(menu).toContainText('https://example.com/more');
  await a.mouse.move(1200, 700);
  await expect(menu).toHaveCount(0);
  await ctx.close();
});

// Desktop: a click on a link in the details opens it, right as the mouse gets there, and with its
// menu shown too; the menu (open, copy, edit, remove) shows for the mouse resting on it a moment
// (200 ms; 8soyYMrN). The click opens the link, not the menu.
test('a link in the details: a click opens it, resting the mouse shows its menu soon', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.route('https://example.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Docs</title>' }),
  );
  const a = await ctx.newPage();
  await setUp(a, `e2e-link-click-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  await a.evaluate(() => localStorage.setItem('ensydo:task-details', '"inline"'));
  await a.reload();
  await addTask(a, 'Read [the docs](https://example.com/docs)');
  await tasks(a)
    .filter({ hasText: 'Read' })
    .click({ position: { x: 400, y: 10 } });
  const card = a.getByTestId('inline-detail');
  const menu = a.getByTestId('link-menu');
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'mouse');
  const opens = async (link: Locator, href: string) => {
    const popup = a.waitForEvent('popup', { timeout: 10_000 });
    await link.click();
    const page = await popup;
    await expect(page).toHaveURL(href);
    await page.close();
    await expect(menu).toHaveCount(0);
  };
  /** From the mouse arriving on `link` to its menu showing, in ms */
  const rest = async (link: Locator) => {
    await a.mouse.move(1200, 700);
    await expect(menu).toHaveCount(0);
    await link.evaluate((el) => {
      const w = window as unknown as { arrived?: number; shown?: number };
      w.arrived = w.shown = undefined;
      el.addEventListener('pointerover', () => (w.arrived ??= performance.now()), { once: true });
      const seen = new MutationObserver(() => {
        if (!document.querySelector('[data-testid="link-menu"]')) return;
        w.shown = performance.now();
        seen.disconnect();
      });
      seen.observe(document.body, { childList: true, subtree: true });
    });
    await link.hover();
    await expect(menu).toBeVisible();
    return a.evaluate(() => {
      const w = window as unknown as { arrived: number; shown: number };
      return w.shown - w.arrived;
    });
  };

  // The title's link: clicked as the mouse arrives, it opens; rested on, its menu shows.
  const title = card.getByTestId('detail-title').getByTestId('title-link');
  await opens(title, 'https://example.com/docs');
  await expect(card.getByTestId('detail-title')).toHaveText('Read the docs');
  const titleRest = await rest(title);
  expect(titleRest).toBeGreaterThanOrEqual(190);
  expect(titleRest).toBeLessThan(390);
  // With its menu shown, a click still opens it (and the menu goes).
  await opens(title, 'https://example.com/docs');

  // The same in the description.
  const description = card.getByRole('textbox', { name: 'Description' });
  // At its corner: a press on the link soon after, where the field was pressed, is a double
  // click to ProseMirror (it picks the word).
  await description.click({ position: { x: 4, y: 4 } });
  // Typed once it has the focus, and the text checked before its link: under a full run's load
  // the link was once missing, with nothing saying where the typing went (p5ZqjONM).
  await expect(description).toBeFocused();
  await a.keyboard.type('See https://example.com/more ');
  await expect(description).toHaveText('See https://example.com/more ');
  const more = description.locator('a[href="https://example.com/more"]');
  await expect(more).toBeVisible();
  await opens(more, 'https://example.com/more');
  await expect(description).toHaveText('See https://example.com/more ');
  const moreRest = await rest(more);
  expect(moreRest).toBeLessThan(390);
  await opens(more, 'https://example.com/more');
  await ctx.close();
});
