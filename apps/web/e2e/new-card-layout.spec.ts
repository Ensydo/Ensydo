import { expect, type Locator, type Page } from '@playwright/test';
import { test, clippedEdges, setUp, tasks } from './helpers';

/**
 * The bottom row's buttons on the right (left to right): their test ids and where they are,
 * from the card's right edge.
 */
async function rightRow(card: Locator) {
  return card.evaluate((root) => {
    const save = root.querySelector<HTMLElement>('[data-testid=detail-save]');
    const row = save?.parentElement;
    if (!row) return [];
    const right = root.getBoundingClientRect().right;
    return [...row.children]
      .filter((el): el is HTMLElement => el instanceof HTMLElement && el.offsetWidth > 0)
      .map((el) => ({
        id: el.dataset.testid ?? el.querySelector<HTMLElement>('[data-testid]')?.dataset.testid,
        fromRight: Math.round(right - el.getBoundingClientRect().right),
      }));
  });
}

const blur = (a: Page) => a.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

/** T over nothing: a new task's card at the list's top */
async function newCard(a: Page) {
  const card = a.getByTestId('new-task-card');
  await a.mouse.move(1, 1);
  await blur(a);
  await a.keyboard.press('t');
  await expect(card.getByLabel('Title')).toBeFocused();
  return card;
}

// (Light only: the controls and their places don't depend on the theme.)
for (const theme of ['light'] as const) {
  test(`desktop: a new task's card has an open task's controls, in the same places (${theme})`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: theme,
    });
    // Tasks open in place (a setting; tests default to the side panel).
    await ctx.addInitScript(() => localStorage.setItem('ensydo:task-details', '"inline"'));
    const a = await ctx.newPage();
    await setUp(a, `e2e-new-card-layout-${theme}-${Date.now()}`, async (s) =>
      s.open(await s.list('Project', { tasks: ['Existing'] })),
    );

    // An open task's card in place: the bottom row ends with ⋯ and Save (⤢ is up in the title
    // row; Move to is its place, at the row's start, fIfRS3I6).
    await tasks(a).filter({ hasText: 'Existing' }).getByTestId('task-title').click();
    const open = a.getByTestId('inline-detail').filter({ visible: true });
    await expect(open.getByTestId('detail-save')).toBeVisible();
    const openRow = await rightRow(open);
    expect(openRow.map((b) => b.id)).not.toContain('detail-expand');
    expect(openRow.map((b) => b.id)).toEqual(
      expect.arrayContaining(['detail-more', 'detail-save']),
    );
    await blur(a);
    await a.keyboard.press('Escape');
    await expect(open).toHaveCount(0);

    // A new task's card: the same buttons, in the same places.
    const card = await newCard(a);
    await expect(card.getByTestId('detail-save')).toBeVisible();
    expect(await rightRow(card)).toEqual(openRow);
    await a.screenshot({ path: test.info().outputPath(`new-card-${theme}.png`) });
    expect(await clippedEdges(a, '[data-testid=new-task-card]')).toEqual([]);

    // Move to on a draft: picks where it'll be added; what's written stays.
    await card.getByLabel('Title').fill('Goes to the Inbox');
    await card.getByTestId('detail-place').click();
    await a
      .getByTestId('move-menu')
      .getByTestId('move-target')
      .filter({ hasText: 'Inbox' })
      .click();
    await expect(card.getByLabel('Title')).toHaveValue('Goes to the Inbox');

    // Enlarge: into the side panel, with what's written; ⤡ brings it back, still written.
    await card.getByLabel('Title').click({ position: { x: 6, y: 8 } });
    await card.getByTestId('detail-expand').click();
    const panel = a.getByTestId('detail-panel').getByTestId('new-task-panel');
    await expect(panel.getByLabel('Title')).toHaveValue('Goes to the Inbox');
    await expect(card).toHaveCount(0);
    await expect(panel.getByTestId('detail-save')).toBeVisible();
    await expect(panel.getByTestId('detail-place')).toBeVisible();
    // (Once it has slid in.)
    await expect
      .poll(() =>
        a.getByTestId('detail-panel').evaluate((el) => el.getAnimations({ subtree: true }).length),
      )
      .toBe(0);
    await a.screenshot({ path: test.info().outputPath(`new-panel-${theme}.png`) });
    expect(await clippedEdges(a, '[data-testid=detail-panel]')).toEqual([]);
    await panel.getByLabel('Title').fill('Goes to the Inbox, enlarged');
    await panel.getByTestId('detail-inline').click();
    await expect(card.getByLabel('Title')).toHaveValue('Goes to the Inbox, enlarged');
    await expect(a.getByTestId('new-task-panel')).toHaveCount(0);

    // Save adds it, where Move to said; the card goes.
    await card.getByTestId('detail-expand').click();
    await panel.getByTestId('detail-save').click();
    await expect(a.getByTestId('new-task-panel')).toHaveCount(0);
    await expect(tasks(a).filter({ hasText: 'Goes to the Inbox' })).toHaveCount(0);

    // Save in place adds it too.
    const again = await newCard(a);
    await again.getByLabel('Title').fill('Saved in place');
    await again.getByTestId('detail-save').click();
    await expect(a.getByTestId('new-task-card')).toHaveCount(0);
    await expect(tasks(a).filter({ hasText: 'Saved in place' })).toHaveCount(1);

    await a
      .locator('[data-sidebar="menu-item"]')
      .filter({ hasText: 'Inbox' })
      .first()
      .locator('[data-sidebar="menu-button"]')
      .first()
      .click();
    await expect(tasks(a).filter({ hasText: 'Goes to the Inbox, enlarged' })).toHaveCount(1);
    await ctx.close();
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(
    `desktop: Save hovers like a primary button, a darker accent, not grey (${theme})`,
    { tag: '@visual' },
    async ({ browser }) => {
      // (Save was a ghost button painted in the accent; in dark mode the ghost's own
      // grey hover won and it went near black under the pointer.)
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        colorScheme: theme,
      });
      const a = await ctx.newPage();
      await setUp(a, `e2e-save-hover-${theme}-${Date.now()}`);
      const card = await newCard(a);
      await card.getByLabel('Title').fill('Hover me');
      const save = card.getByTestId('detail-save');
      await save.hover();
      /** A colour as the browser writes it, to compare with the button's */
      const drawn = (c: string) =>
        a.evaluate((c) => {
          const probe = document.createElement('span');
          probe.style.backgroundColor = c;
          document.body.append(probe);
          const v = getComputedStyle(probe).backgroundColor;
          probe.remove();
          return v;
        }, c);
      const hover = await drawn('var(--primary-hover)');
      await expect
        .poll(() => save.evaluate((el) => getComputedStyle(el).backgroundColor))
        .toBe(hover);
      await ctx.close();
    },
  );
}

test(
  'desktop: an open card in place has ⤢ at the top right of its title row, not in the bottom row',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(() => localStorage.setItem('ensydo:task-details', '"inline"'));
    const a = await ctx.newPage();
    const long = 'A title long enough to wrap onto a second line in a card in place, '.repeat(3);
    await setUp(a, `e2e-expand-top-right-${Date.now()}`, async (s) =>
      s.open(await s.list('Project', { tasks: ['Short', long] })),
    );
    for (const title of ['Short', long]) {
      await tasks(a)
        .filter({ hasText: title.slice(0, 20) })
        .getByTestId('task-title')
        .click();
      const card = a.getByTestId('inline-detail').filter({ visible: true });
      await expect(card.getByTestId('detail-save')).toBeVisible();
      const expand = card.getByTestId('detail-expand');
      await expect(expand).toHaveCount(1);
      const [e, c, t, foot] = await Promise.all([
        expand.boundingBox(),
        card.boundingBox(),
        card.getByLabel('Title', { exact: true }).boundingBox(),
        card.locator('[data-detail-foot]').boundingBox(),
      ]);
      // In the title row: level with the title's first line, above the bottom row, at the card's
      // right edge, and the (wrapped) title ends before it.
      expect(e!.y).toBeLessThan(t!.y + 40);
      expect(e!.y + e!.height).toBeLessThan(foot!.y);
      expect(c!.x + c!.width - (e!.x + e!.width)).toBeLessThan(24);
      expect(t!.x + t!.width).toBeLessThanOrEqual(e!.x + 1);
      expect(await clippedEdges(a, '[data-testid=inline-detail]')).toEqual([]);
      await blur(a);
      await a.keyboard.press('Escape');
      await expect(card).toHaveCount(0);
    }
    await ctx.close();
  },
);

test("desktop: a new task whose place isn't in the list comes once, over the page (0eO9TSnX)", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  const errors: string[] = [];
  a.on('pageerror', (e) => errors.push(e.message));
  await setUp(a, `e2e-new-card-once-${Date.now()}`, async (s) =>
    s.open(await s.list('Project', { tasks: ['Existing'] })),
  );
  // The card's mark isn't there yet when T looks for it once, so the card goes over the page
  // instead: it was made twice then, and two with one key crashed the page.
  await a.evaluate(() => {
    const was = document.querySelector.bind(document);
    document.querySelector = ((q: string) => {
      if (!q.includes('data-new-task-mark')) return was(q);
      document.querySelector = was;
      return null;
    }) as typeof document.querySelector;
  });
  const card = await newCard(a);
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute('data-floating', 'true');
  await a.keyboard.type('Once');
  await a.keyboard.press('Enter');
  await expect(tasks(a).filter({ hasText: 'Once' })).toHaveCount(1);
  expect(errors).toEqual([]);
  await ctx.close();
});
