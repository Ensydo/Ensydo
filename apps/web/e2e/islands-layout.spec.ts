import { expect, type BrowserContext, type Page } from '@playwright/test';
import { clippedEdges, setUp, tasks, test } from './helpers';

/**
 * Where the list, the sidebar island and the task panel go (gjwzs0xU; lib/islands.ts placeLayout): the island at the window's left at any
 * width, the list (View options › Width) right after it (the island doesn't jump between a centred
 * list and a board); the task panel right after the list, taking the
 * free room (400 to 500 px) until resized; wider, its right edge moves out first, then the list
 * narrows from its right (it never slides). The list's scrollbar stays at the window's right edge
 * (just left of the panel while it's open), boards keep the full layout with the island at the
 * same place, and there's no room for the section outline (the header names the section).
 * That's View options › More › Alignment: Left. Centred, the default since IcS9gLDL, puts the list in the middle of the room between the island and the task panel (at
 * the window's edge) or the window's edge: the last tests here.
 */

/** View options › More › Alignment: Left, as this device's default for lists */
const LEFT_ALIGN = { 'ensydo:list-defaults': '{"align":"left"}' };

const many = Array.from({ length: 40 }, (_, i) => ({
  title: `Task ${i + 1}`,
  section: i > 5 ? 'Later' : undefined,
}));

type Edges = { left: number; right: number };
interface Seen {
  centred: boolean;
  island: Edges;
  pane: Edges;
  scroller: Edges;
  row: Edges;
  panel: Edges | null;
  outline: boolean;
  root: number;
}

/** Where things are, once the islands have laid them out */
const seen = (page: Page): Promise<Seen> =>
  page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    const edges = (sel: string): Edges | null => {
      const el = document.querySelector(sel);
      if (!el || !(el as HTMLElement).offsetWidth) return null;
      const b = el.getBoundingClientRect();
      return { left: Math.round(b.left), right: Math.round(b.right) };
    };
    const folded = !!document.querySelector('[data-state=collapsed] [data-probe=sidebar]');
    return {
      centred: document.documentElement.hasAttribute('data-islands-centred'),
      // (Folded, the icon strip it leaves: its peek zone, as wide)
      island: (folded
        ? edges('[data-testid=sidebar-peek-zone]')
        : edges('[data-slot=sidebar-container][data-probe=sidebar]'))!,
      pane: edges('[data-list-pane]')!,
      scroller: edges('[data-list-pane] [data-glass-scroller]')!,
      // (A task row's box: the list's column, rows inset in it by their own padding)
      row: edges('[data-list-pane] [data-testid=task]')!,
      panel: edges('[data-testid=detail-panel]'),
      outline: !!document.querySelector('[data-testid=section-outline]'),
      root: parseFloat(getComputedStyle(document.documentElement).fontSize),
    };
  });

const open = async (ctx: BrowserContext, user: string, prefs: Record<string, string> = {}) => {
  await ctx.addInitScript((prefs) => {
    // Once: a reload keeps what the test changed since
    if (sessionStorage.getItem('e2e-prefs')) return;
    sessionStorage.setItem('e2e-prefs', '1');
    for (const [k, v] of Object.entries(prefs)) localStorage.setItem(k, v);
  }, prefs);
  const a = await ctx.newPage();
  let board = '';
  await setUp(a, user, async (s) => {
    const b = await s.list('Board', {
      layout: 'board',
      sections: ['Todo'],
      tasks: [{ title: 'A card', section: 'Todo' }],
    });
    board = b.path;
    s.open(await s.list('Long', { sections: ['Later'], tasks: many }));
  });
  await expect(a.locator('html')).toHaveAttribute('data-islands', '');
  await expect(tasks(a).first()).toBeVisible();
  return { a, board };
};

/** View options › Width Normal: 47.5rem */
const NORMAL = 47.5;
/** The island's left edge, at most: at the window's left (its margin, a hair of shadow) */
const LEFT = 24;
/**
 * The list's sheet ends this far in from the window's right edge, at most (the redesign's G2: a
 * sheet on the desk, 10 px in; redesign.css)
 */
const SHEET_INSET = 12;

test(
  'the island at the window’s left at any width and for a board; the list right after it',
  { tag: '@visual' },
  async ({ browser }) => {
    // (Tasks open in place: no panel beside the list)
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 900 } });
    const { a, board } = await open(ctx, `e2e-islands-layout-c-${Date.now()}`, {
      ...LEFT_ALIGN,
      'ensydo:task-details': '"inline"',
    });
    let s = await seen(a);
    expect(s.centred).toBe(true);
    expect(s.panel).toBeNull();
    const list = NORMAL * s.root;
    const island = s.island;
    expect(island.left, JSON.stringify(s)).toBeLessThan(LEFT);
    expect(s.row.left).toBeGreaterThan(island.right);
    expect(s.row.left - island.right).toBeLessThan(80);
    expect(s.row.right - s.row.left).toBeCloseTo(list, -1);
    // The pane (its scrollbar) runs on to the sheet's edge by the window's, and the wheel works
    // anywhere over it
    expect(1920 - s.scroller.right).toBeGreaterThanOrEqual(0);
    expect(1920 - s.scroller.right).toBeLessThanOrEqual(SHEET_INSET);
    expect(s.outline).toBe(false);
    await a.mouse.move(1900, 500);
    await a.mouse.wheel(0, 300);
    await expect
      .poll(() => a.locator('[data-glass-scroller]').evaluate((e) => e.scrollTop))
      .toBeGreaterThan(50);

    // Wider, narrower, other list widths: the island stays where it is
    for (const [width, label] of [
      [2560, null],
      [1500, null],
      [1920, 'Narrow'],
      [1920, 'Full'],
    ] as const) {
      await a.setViewportSize({ width, height: 900 });
      if (label) await setWidth(a, label);
      s = await seen(a);
      expect(s.island, JSON.stringify({ width, label, s })).toEqual(island);
      expect(s.row.left).toBeGreaterThan(s.island.right);
    }
    expect(s.row.right - s.row.left).toBeGreaterThan(list);

    // A board keeps the full layout, the island at the same place
    await a.goto(board);
    await expect(a.getByTestId('board')).toBeVisible();
    await expect.poll(() => a.locator('html').getAttribute('data-islands-centred')).toBeNull();
    expect((await seen(a)).island).toEqual(island);
    await ctx.close();
  },
);

/** View options › Width */
async function setWidth(a: Page, label: string) {
  await a.getByTestId('view-options').click();
  await a.getByTestId('view-width').getByRole('radio', { name: label }).click();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('view-options-menu')).toBeHidden();
}

test(
  'the task panel: right of the list, inside the window; the list stays put',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 900 } });
    const { a } = await open(ctx, `e2e-islands-layout-p-${Date.now()}`, {
      ...LEFT_ALIGN,
      'ensydo:task-details': '"panel"',
    });
    const s0 = await seen(a);
    await tasks(a).filter({ hasText: 'Task 2' }).first().click();
    await expect(a.getByTestId('detail-panel')).toBeVisible();
    await expect.poll(async () => (await seen(a)).panel?.left).toBeGreaterThan(0);
    const s = await seen(a);
    // The list doesn't move for it
    expect(s.row, JSON.stringify([s0, s])).toEqual(s0.row);
    expect(s.island).toEqual(s0.island);
    expect(s.panel!.left, JSON.stringify(s)).toBeGreaterThan(s.row.right);
    expect(s.panel!.left - s.scroller.right).toBeGreaterThanOrEqual(0);
    expect(s.panel!.right).toBeLessThanOrEqual(1920);
    await ctx.close();
  },
);

test(
  'too narrow: the list narrows from its right down to 480 px; then the normal layout',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const { a } = await open(ctx, `e2e-islands-layout-n-${Date.now()}`, {
      ...LEFT_ALIGN,
      'ensydo:task-details': '"panel"',
    });
    const s0 = await seen(a);
    await tasks(a).filter({ hasText: 'Task 2' }).first().click();
    await expect(a.getByTestId('detail-panel')).toBeVisible();
    await expect.poll(async () => (await seen(a)).panel?.left).toBeGreaterThan(0);
    let s = await seen(a);
    expect(s.centred).toBe(true);
    // At the left; the panel inside the window, the list giving up its right
    expect(s.island.left).toBeLessThan(LEFT);
    expect(s.row.left).toBe(s0.row.left);
    expect(s.panel!.right).toBeLessThanOrEqual(1280);
    expect(s.panel!.left).toBeGreaterThanOrEqual(s.row.right);
    const width = s.row.right - s.row.left;
    expect(width).toBeLessThan(NORMAL * s.root - 1);
    expect(width).toBeGreaterThanOrEqual(480);
    // Narrower: no room for 480 px, the normal layout. (Below ~1000 px the task goes in place, no
    // panel beside it: 800 leaves no room for 480 px even without one.)
    await a.setViewportSize({ width: 800, height: 900 });
    await expect.poll(async () => (await seen(a)).centred).toBe(false);
    s = await seen(a);
    // (The list's sheet starts at the sidebar's edge)
    expect(s.pane.left).toBeGreaterThanOrEqual(s.island.right);
    await ctx.close();
  },
);

/** Folds the sidebar (the button at its foot) and waits for the layout to rest */
async function fold(a: Page) {
  await a.getByTestId('sidebar-close').click();
  await expect(a.locator('[data-state=collapsed] [data-probe=sidebar]')).toHaveCount(1);
  await a.waitForTimeout(600);
}

test(
  'folded: the button that brings it back at the bottom-left, the list at the window’s left (FEwNMsBC)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    const { a } = await open(ctx, `e2e-islands-layout-f-${Date.now()}`, {
      ...LEFT_ALIGN,
      'ensydo:task-details': '"inline"',
    });
    await expect.poll(async () => (await seen(a)).centred).toBe(true);
    const open1 = await seen(a);
    expect(open1.island.left).toBeLessThan(LEFT);
    await fold(a);
    const s = await seen(a);
    expect(s.centred).toBe(true);
    // The way back is the icon strip it leaves at the window's left (the redesign's G2; the round
    // button at the bottom-left, FEwNMsBC, is gone): narrower than the open sidebar by far
    expect(s.island.left, JSON.stringify(s)).toBeLessThan(LEFT);
    expect(s.island.right - s.island.left).toBeLessThan(
      (open1.island.right - open1.island.left) / 2,
    );
    // The list moves left, right after the strip
    expect(s.row.left, JSON.stringify(s)).toBeLessThan(open1.row.left - 100);
    expect(s.row.left).toBeGreaterThan(s.island.right);
    expect(s.row.left - s.island.right).toBeLessThan(80);
    await ctx.close();
  },
);

/** Drags the task panel's `testId` edge `dx` px across, with the mouse */
async function dragEdge(a: Page, testId: string, dx: number) {
  const grip = a.getByTestId(testId);
  await grip.hover();
  const b = (await grip.boundingBox())!;
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  await a.mouse.move(x, y);
  await a.mouse.down();
  for (let i = 1; i <= 8; i++) await a.mouse.move(x + (dx * i) / 8, y);
  await a.mouse.up();
  await a.waitForTimeout(400);
}

test(
  'widening the task panel: its right edge out first, then the list narrows',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 900 } });
    const { a } = await open(ctx, `e2e-islands-layout-h-${Date.now()}`, {
      ...LEFT_ALIGN,
      'ensydo:task-details': '"panel"',
      'ensydo:detail-card-width': '400',
    });
    await tasks(a).filter({ hasText: 'Task 2' }).first().click();
    await expect(a.getByTestId('detail-panel')).toBeVisible();
    await expect.poll(async () => (await seen(a)).panel?.left).toBeGreaterThan(0);
    const s0 = await seen(a);
    expect(s0.island.left).toBeLessThan(LEFT);
    expect(1920 - s0.panel!.right, JSON.stringify(s0)).toBeGreaterThan(60);

    // Its right edge: follows the pointer, the left edge stays
    await dragEdge(a, 'detail-resize-end', 30);
    const s1 = await seen(a);
    expect(s1.panel!.right - s0.panel!.right, JSON.stringify([s0, s1])).toBeCloseTo(30, -1);
    expect(Math.abs(s1.panel!.left - s0.panel!.left)).toBeLessThanOrEqual(2);

    // Its left edge, wider by 400: the right edge goes out to the window's edge, then the list
    // gives up the rest from its right; the island and the list's left edge stay
    await dragEdge(a, 'detail-resize', -400);
    const s2 = await seen(a);
    expect(s2.panel!.right, JSON.stringify([s1, s2])).toBeGreaterThan(s1.panel!.right);
    expect(s2.panel!.right).toBeLessThanOrEqual(1920);
    expect(s2.panel!.right - s2.panel!.left).toBeCloseTo(
      s1.panel!.right - s1.panel!.left + 400,
      -1,
    );
    expect(s2.row.left).toBe(s1.row.left);
    expect(s2.island).toEqual(s1.island);
    expect(s2.row.right).toBeLessThan(s1.row.right - 20);

    // Wider still: the list narrows on, the island and the list's left edge still stay
    await dragEdge(a, 'detail-resize', -60);
    const s3 = await seen(a);
    expect(s3.island).toEqual(s0.island);
    expect(s3.row.left).toBe(s0.row.left);
    expect(s3.row.right).toBeLessThan(s2.row.right - 40);

    // Kept after a reload
    await a.reload();
    await expect(a.getByTestId('detail-panel')).toBeVisible();
    await expect
      .poll(async () => Math.abs((await seen(a)).panel!.left - s3.panel!.left))
      .toBeLessThanOrEqual(2);
    // A double-click on an edge: the panel takes the free room again, the list at its width
    await a.getByTestId('detail-resize').dblclick();
    await expect.poll(async () => (await seen(a)).row).toEqual(s0.row);
    await ctx.close();
  },
);

test(
  'the sidebar’s foot (New, History, the fold) stays at its bottom while its lists scroll (JMMl8LJL)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 600 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-islands-layout-new-${Date.now()}`, async (s) => {
      for (let i = 1; i <= 24; i++) await s.list(`List ${i}`);
    });
    await expect(a.locator('html')).toHaveAttribute('data-islands', '');
    const island = a.locator('[data-slot=sidebar-container][data-probe=sidebar]');
    const lists = island.locator('[data-slot=sidebar-content]');
    // (Its foot starts with New again since UgFUVoOw.)
    const add = a.getByTestId('sidebar-foot-new');
    // Support Ensydo (a server without billing, as here) is the one thing under the foot.
    const support = a.getByTestId('sidebar-support');
    await expect(add).toBeVisible();
    await expect(support).toBeVisible();
    // The lists scroll; the foot is below them, at the island's bottom (above Support Ensydo), before
    // and after a scroll
    expect(await lists.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeGreaterThan(100);
    const at = async () => {
      const [n, i, l, s] = await Promise.all([
        add.boundingBox(),
        island.boundingBox(),
        lists.boundingBox(),
        support.boundingBox(),
      ]);
      return {
        bottom: s!.y - (n!.y + n!.height),
        below: n!.y - (l!.y + l!.height),
        supportBottom: i!.y + i!.height - (s!.y + s!.height),
      };
    };
    const before = await at();
    expect(before.bottom).toBeGreaterThanOrEqual(0);
    expect(before.bottom).toBeLessThan(24);
    expect(before.below).toBeGreaterThanOrEqual(0);
    expect(before.supportBottom).toBeGreaterThanOrEqual(0);
    expect(before.supportBottom).toBeLessThan(24);
    await lists.evaluate((e) => e.scrollBy(0, 300));
    expect(await at()).toEqual(before);
    // It still works: New opens its menu, History beside it opens History.
    await add.click();
    await expect(a.getByRole('menu').getByTestId('new-list')).toBeVisible();
    await a.keyboard.press('Escape');
    await a.getByTestId('sidebar-history').click();
    await expect(a.getByTestId('sidebar-history')).toHaveAttribute('aria-current', 'page');
    await ctx.close();
  },
);

test(
  'folded, a board runs the whole width: nothing of it cut off at the left (FEwNMsBC)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const { a, board } = await open(ctx, `e2e-islands-layout-fb-${Date.now()}`);
    await a.goto(board);
    await expect(a.getByTestId('board')).toBeVisible();
    const title = a.locator('header h1');
    const heading = a.getByTestId('column').first().locator('h2').first();
    /** How far the first column's heading starts from the list's title, in px */
    const apart = async () => (await heading.boundingBox())!.x - (await title.boundingBox())!.x;
    const unfolded = await apart();
    await fold(a);
    /** The board's box and its first column's */
    const at = () =>
      a.evaluate(async () => {
        for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
        const box = (sel: string) => {
          const b = document.querySelector(sel)!.getBoundingClientRect();
          return { left: Math.round(b.left), right: Math.round(b.right) };
        };
        return {
          board: box('[data-testid=board]'),
          column: box('[data-testid=board] [data-board-column]'),
          width: innerWidth,
        };
      });
    const s = await at();
    const seen = JSON.stringify(s);
    // The board's scroller runs to the window's left edge: scrolled, its columns run out there,
    // not cut off at a line further in.
    expect(s.board.left, seen).toBeLessThanOrEqual(0);
    expect(s.board.right, seen).toBeGreaterThanOrEqual(s.width - 24);
    // Scrolled all the way left, the first column's heading lines up with the list's title as it
    // does with the sidebar out.
    expect(Math.abs((await apart()) - unfolded), seen).toBeLessThanOrEqual(2);
    await ctx.close();
  },
);

/** The room left and right of the list's rows: from the island, and to the panel or the window's edge */
const room = (s: Seen, width: number): [number, number] => [
  s.row.left - s.island.right,
  (s.panel?.left ?? width) - s.row.right,
];

test(
  'centred by default: the list in the middle of the room right of the island, nothing clipped (IcS9gLDL)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 900 } });
    const { a } = await open(ctx, `e2e-islands-layout-cc-${Date.now()}`, {
      'ensydo:task-details': '"inline"',
    });
    for (const width of [1920, 1500, 2560]) {
      await a.setViewportSize({ width, height: 900 });
      const s = await seen(a);
      expect(s.centred).toBe(true);
      expect(s.island.left).toBeLessThan(LEFT);
      const [l, r] = room(s, width);
      // (The window's edge has its margin that the island's side doesn't count: a few px)
      expect(Math.abs(l - r), JSON.stringify({ width, s })).toBeLessThanOrEqual(12);
      expect(l).toBeGreaterThan(80);
      expect(s.row.right - s.row.left).toBeCloseTo(NORMAL * s.root, -1);
      // The scrollbar still at the sheet's edge by the window's
      expect(width - s.scroller.right).toBeGreaterThanOrEqual(0);
      expect(width - s.scroller.right).toBeLessThanOrEqual(SHEET_INSET);
      expect(await clippedEdges(a, '[data-list-pane]')).toEqual([]);
    }
    // Folded: centred in the room right of the icon strip
    await a.setViewportSize({ width: 1920, height: 900 });
    await fold(a);
    const f = await seen(a);
    const [fl, fr] = room(f, 1920);
    expect(Math.abs(fl - fr), JSON.stringify(f)).toBeLessThanOrEqual(12);
    await ctx.close();
  },
);

test(
  'centred, with the task panel: the panel at the window’s edge, the list in the middle of the room left (IcS9gLDL)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 900 } });
    const { a } = await open(ctx, `e2e-islands-layout-cp-${Date.now()}`, {
      'ensydo:task-details': '"panel"',
    });
    await tasks(a).filter({ hasText: 'Task 2' }).first().click();
    await expect(a.getByTestId('detail-panel')).toBeVisible();
    // (Settled)
    await expect
      .poll(async () => {
        const s = await seen(a);
        return s.panel && 1920 - s.panel.right;
      })
      .toBeLessThanOrEqual(LEFT);
    await expect
      .poll(async () => {
        const [l, r] = room(await seen(a), 1920);
        return Math.abs(l - r) <= 12;
      })
      .toBe(true);
    const s = await seen(a);
    expect(s.panel!.left - s.scroller.right).toBeGreaterThanOrEqual(0);
    expect(await clippedEdges(a, '[data-list-pane]')).toEqual([]);
    // Only the panel's left edge resizes it: its right one is the window's
    await expect(a.getByTestId('detail-resize')).toHaveCount(1);
    await expect(a.getByTestId('detail-resize-end')).toHaveCount(0);
    // Tasks opening in place, no panel: in the middle of the whole room, as wide as before
    await a.evaluate(() => localStorage.setItem('ensydo:task-details', '"inline"'));
    await a.reload();
    await expect(tasks(a).first()).toBeVisible();
    await expect(a.getByTestId('detail-panel')).toBeHidden();
    await expect
      .poll(async () => {
        const [l, r] = room(await seen(a), 1920);
        return Math.abs(l - r) <= 12;
      })
      .toBe(true);
    const shut = await seen(a);
    expect(shut.island).toEqual(s.island);
    expect(shut.row.left, JSON.stringify([s, shut])).toBeGreaterThan(s.row.left + 50);
    expect(shut.row.right - shut.row.left).toBe(s.row.right - s.row.left);
    await ctx.close();
  },
);

test('View options › More › Alignment: Left puts the list right after the island, kept per list (IcS9gLDL)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 900 } });
  const { a } = await open(ctx, `e2e-islands-layout-ca-${Date.now()}`, {
    'ensydo:task-details': '"inline"',
  });
  const centred = await seen(a);
  await a.getByTestId('view-options').click();
  // Behind More
  await expect(a.getByTestId('view-align')).toHaveCount(0);
  await a.getByTestId('view-more').click();
  const align = a.getByTestId('view-align');
  await expect(align.getByRole('radio', { name: 'Centered' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await align.getByRole('radio', { name: 'Left' }).click();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('view-options-menu')).toBeHidden();
  await expect.poll(async () => (await seen(a)).row.left).toBeLessThan(centred.row.left - 100);
  const left = await seen(a);
  expect(left.row.left - left.island.right).toBeLessThan(80);
  expect(left.row.right - left.row.left).toBe(centred.row.right - centred.row.left);
  expect(await clippedEdges(a, '[data-list-pane]')).toEqual([]);
  // Kept after a reload
  await a.reload();
  await expect(tasks(a).first()).toBeVisible();
  await expect.poll(async () => (await seen(a)).row).toEqual(left.row);
  // And back
  await a.getByTestId('view-options').click();
  await a.getByTestId('view-more').click();
  await a.getByTestId('view-align').getByRole('radio', { name: 'Centered' }).click();
  await a.keyboard.press('Escape');
  await expect.poll(async () => (await seen(a)).row).toEqual(centred.row);
  await ctx.close();
});
