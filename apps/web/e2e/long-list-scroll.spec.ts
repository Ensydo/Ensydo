import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, withMotion } from './helpers';
import type { Seeder } from './seed';

// Scrolling to a place far down a long list on a phone. Rows out of sight are laid out at a
// placeholder's height until they come near (layout.css, content-visibility), and grow on the way.
// In a long real-world list Go to › a section stopped 1783 px short (8qlEJrtB), and a task opened
// by a link grew below the screen and closed back there (fBB2q22k). Here the titles wrap onto
// three lines, so each row grows twice its placeholder's height, as the user's do.

/** After each title: long enough to wrap onto three lines on a phone */
const LONG = 'with a longer title, as people write them, that wraps onto a second and a third line';

const SECTIONS = [
  ['Backlog', 30],
  ['Todo', 3],
  ['Doing', 12],
] as const;

/** A long list, its sections and tasks written before the app opens */
const longList = async (s: Seeder) =>
  s.open(
    await s.list('Projects', {
      sections: SECTIONS.map(([name]) => name),
      tasks: SECTIONS.flatMap(([section, n]) =>
        Array.from({ length: n }, (_, i) => ({ title: `${section} ${i + 1} ${LONG}`, section })),
      ),
    }),
  );

async function phone(browser: import('@playwright/test').Browser, user: string) {
  const ctx = await browser.newContext({ hasTouch: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => {
    if (sessionStorage.getItem('e2e-set')) return;
    sessionStorage.setItem('e2e-set', '1');
    localStorage.setItem('ensydo:phone-details', '"inline"');
  });
  await setUp(a, `${user}-${Date.now()}`, longList);
  await a.setViewportSize({ width: 432, height: 700 });
  // Fresh: no row out of sight has been drawn yet.
  await a.reload();
  await expect(tasks(a)).toHaveCount(45);
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  return { ctx, a };
}

/** The list's scroller */
const list = (a: Page) => a.locator('main .overflow-y-auto').first();

/** Waits until the list holds still */
async function still(a: Page) {
  let was = NaN;
  await expect
    .poll(async () => {
      const now = await list(a).evaluate((el) => el.scrollTop);
      const same = now === was;
      was = now;
      return same;
    })
    .toBe(true);
}

/** The jump menu's card (Te60Nzzu): the list's sections */
async function openJump(a: Page) {
  await a.getByTestId('jump-menu-button').tap();
  const menu = a.getByTestId('jump-menu');
  await expect(menu).toBeVisible();
  return menu;
}

// @feature:views.jump-menu @feature:sections.jump-outline
test('phone: the jump menu › a section far down a long list puts it at the top', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'goto-long');
  // The jump menu: the list's sections.
  const menu = await openJump(a);
  const row = menu.getByTestId('jump-section').filter({ hasText: 'Todo' });
  // (Once the menu has opened: its rows still move while it grows.)
  let was = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await row.boundingBox());
      const same = now === was;
      was = now;
      return same;
    })
    .toBe(true);
  await row.tap();
  await expect(menu).toHaveCount(0);
  await still(a);
  // Its part of the list right under the header and what sticks to the list's top.
  const off = await list(a).evaluate((el) => {
    const heading = [...el.querySelectorAll<HTMLElement>('[data-section-id]')].find((h) =>
      h.querySelector('[data-section-heading]')?.textContent?.includes('Todo'),
    )!;
    const part = heading.parentElement ?? heading;
    const stuck = el.querySelector<HTMLElement>('[data-sticky-top]')?.offsetHeight ?? 0;
    // (From where the view starts: below the glass header, the list's scroll padding.)
    const view =
      el.getBoundingClientRect().top + (parseFloat(getComputedStyle(el).scrollPaddingTop) || 0);
    return part.getBoundingClientRect().top - view - stuck;
  });
  expect(Math.abs(off)).toBeLessThan(2);
  await ctx.close();
});

test('phone: a task far down a long list opened from search opens in sight and closes there', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'link-long');
  const visible = async () => {
    const box = (await list(a).boundingBox())!;
    return { top: box.y, bottom: box.y + box.height };
  };
  await a.getByTestId('fab-go').tap();
  await a.getByTestId('nav-search').tap();
  await a.getByTestId('fs-input').fill('Doing 4');
  // Where the card is on the frames after the pick, until it rests.
  await a.evaluate(() => {
    const w = window as unknown as { cardAt: number[] };
    w.cardAt = [];
    const t0 = performance.now();
    const f = () => {
      const card = document.querySelector('[data-testid=inline-detail]');
      if (card) w.cardAt.push(card.getBoundingClientRect().top);
      if (performance.now() - t0 < 3000) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
  await a
    .getByTestId('fs-float')
    .locator('[data-testid="fs-result"][data-fs-kind="task"]')
    .filter({ hasText: 'Doing 4 with' })
    .tap();
  await expect(a.locator('[data-testid=inline-detail]')).toBeVisible();
  await a.waitForTimeout(3000);
  const { top, bottom } = await visible();
  const cardAt = await a.evaluate(() => (window as unknown as { cardAt: number[] }).cardAt);
  expect(cardAt.length).toBeGreaterThan(0);
  // In sight from its first frame, not below the screen.
  expect(cardAt[0]).toBeGreaterThan(top);
  expect(cardAt[0]).toBeLessThan(bottom - 100);
  // Closed: its row in sight, in the middle part of the list.
  await a.goBack();
  await expect(a.locator('[data-testid=inline-detail]')).toHaveCount(0);
  await still(a);
  const row = (await tasks(a).filter({ hasText: 'Doing 4 ' }).boundingBox())!;
  expect(row.y).toBeGreaterThan(top + 50);
  expect(row.y + row.height).toBeLessThan(bottom - 100);
  await ctx.close();
});

test(
  'phone: a task opened from search while the keyboard is up opens in the middle of the screen, wholly on it (TvQO8oeO)',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await phone(browser, 'search-middle');
    const H = 700;
    await a.getByTestId('fab-go').tap();
    await a.getByTestId('nav-search').tap();
    await a.getByTestId('fs-input').fill('Backlog 20 with');
    // The keyboard up while typing: the page resized for it.
    await a.setViewportSize({ width: 432, height: 400 });
    await a.waitForFunction(() => innerHeight === 400);
    await a.evaluate(() => {
      const w = window as unknown as { cardAt: [number, number][]; done: boolean };
      w.cardAt = [];
      w.done = false;
      const t0 = performance.now();
      const f = () => {
        const r = document.querySelector('[data-testid=inline-detail]')?.getBoundingClientRect();
        if (r) w.cardAt.push([r.top, r.bottom]);
        if (performance.now() - t0 < 2500) requestAnimationFrame(f);
        else w.done = true;
      };
      requestAnimationFrame(f);
    });
    await a
      .getByTestId('fs-float')
      .locator('[data-testid="fs-result"][data-fs-kind="task"]')
      .filter({ hasText: 'Backlog 20 with' })
      .tap();
    // It goes away as the result is picked, a moment later (as a keyboard's going takes a while).
    await a.waitForTimeout(100);
    await a.setViewportSize({ width: 432, height: H });
    await expect(a.locator('[data-testid=inline-detail]')).toBeVisible();
    await a.waitForFunction(() => (window as unknown as { done: boolean }).done);
    const cardAt = await a.evaluate(
      () => (window as unknown as { cardAt: [number, number][] }).cardAt,
    );
    expect(cardAt.length).toBeGreaterThan(0);
    // Never off the screen's top; at rest in the screen's middle part, not up by its top (where the
    // middle of what the keyboard left was), and wholly on the screen.
    expect(Math.min(...cardAt.map(([top]) => top))).toBeGreaterThanOrEqual(0);
    const [top, bottom] = cardAt.at(-1)!;
    expect(top).toBeGreaterThan(H * 0.3);
    expect(bottom).toBeLessThanOrEqual(H);
    await ctx.close();
  },
);

// A long real-world list (u6f80Cye): a Backlog of 157 tasks, more than a list builds at once, so
// its rows come in chunks as they near the screen (WindowedRows): those not built yet are empty
// boxes of a guessed height, and the guess is off for rows of other lengths. Titles of one to
// three lines, the short ones first, as in a real list (titles vary).
const BIG = [
  ['Doing', 6],
  ['Review', 17],
  ['Todo', 4],
  ['Backlog', 157],
  ['Backlog Longterm', 27],
  ['Later', 5],
] as const;
const titleFor = (section: string, i: number) =>
  `${section} ${i + 1} ${i < 40 ? 'short' : i % 3 === 0 ? LONG : i % 3 === 1 ? 'with a title of about two lines on a phone, as some are' : 'mid'}`;
const bigList = async (s: Seeder) =>
  s.open(
    await s.list('Projects', {
      sections: BIG.map(([name]) => name),
      tasks: BIG.flatMap(([section, n]) =>
        Array.from({ length: n }, (_, i) => ({ title: titleFor(section, i), section })),
      ),
    }),
  );

/** How far the section's part of the list is from the top of the list's view (0: right there) */
const offTop = (a: Page, name: string) =>
  list(a).evaluate((el, name) => {
    const heading = [...el.querySelectorAll<HTMLElement>('[data-section-id]')].find(
      (h) => h.querySelector('[data-testid=section-name]')?.textContent?.trim() === name,
    )!;
    const part = heading.parentElement ?? heading;
    const stuck = el.querySelector<HTMLElement>('[data-sticky-top]')?.offsetHeight ?? 0;
    const view =
      el.getBoundingClientRect().top + (parseFloat(getComputedStyle(el).scrollPaddingTop) || 0);
    return part.getBoundingClientRect().top - view - stuck;
  }, name);

// @feature:views.jump-menu @feature:sections.jump-outline
test('phone: the jump menu › one section after another in a list too big to build at once puts each at the top (u6f80Cye)', async ({
  browser,
}) => {
  // (A big list, eight glides on a throttled CPU.)
  test.slow();
  // With motion, as a user has it: the glide passes chunks being built and dropped on its way.
  const ctx = await browser.newContext({ hasTouch: true, ...withMotion });
  const a = await ctx.newPage();
  await setUp(a, `goto-big-${Date.now()}`, bigList);
  await a.setViewportSize({ width: 432, height: 700 });
  await a.reload();
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  await expect(tasks(a).first()).toBeVisible();
  // A phone's CPU: chunks come in and go while the glide is under way, not between its frames.
  const cdp = await ctx.newCDPSession(a);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  // Down past Backlog and back up, from wherever the last jump left the list. (Before the fix
  // Review, from the end, stopped 7066 px off and Backlog Longterm from Doing 5040 px short: the
  // list moving back as rows above shrank was taken for someone else's scroll. Red on the old code
  // in 2 of 3 runs: whether a frame's rows grow and shrink so as to fool it is down to timing.)
  const missed: string[] = [];
  for (const target of [
    'Later',
    'Review',
    'Backlog Longterm',
    'Todo',
    'Later',
    'Doing',
    'Backlog Longterm',
    'Review',
  ]) {
    const menu = await openJump(a);
    const row = menu
      .getByTestId('jump-section')
      .filter({ has: a.getByText(target, { exact: true }) });
    let was = '';
    await expect
      .poll(async () => {
        const now = JSON.stringify(await row.boundingBox());
        const same = now === was;
        was = now;
        return same;
      })
      .toBe(true);
    await row.tap();
    await expect(menu).toHaveCount(0);
    await still(a);
    // At the top, or as far as the list goes (the last ones can't come all the way up).
    const end = await list(a).evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
    const off = await offTop(a, target);
    if (end > 1 ? Math.abs(off) >= 2 : off <= -2) missed.push(`${target}: ${Math.round(off)} px`);
  }
  expect(missed).toEqual([]);
  await ctx.close();
});
