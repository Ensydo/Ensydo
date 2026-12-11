import { expect, type Page } from '@playwright/test';
import { SIDEBAR_DEFAULT as D, SIDEBAR_MAX, SIDEBAR_MIN as MIN } from '../src/lib/sidebar-width';
import { STRIP } from '../src/lib/redesign-shell.svelte';
import { test, setUp } from './helpers';

/**
 * Desktop: the sidebar's edge drags it wider or narrower (Z4RkW8M7; the whole sidebar's width: SIDEBAR_MIN to SIDEBAR_MAX,
 * SIDEBAR_DEFAULT by default), dragged well past the narrowest it folds, double-click resets, per device (kept on
 * reload).
 */
test.use({ viewport: { width: 1440, height: 900 } });

/** The sidebar's width */
const width = (a: Page) =>
  a
    .locator('[data-slot=sidebar-container]')
    .evaluate(
      (el) =>
        el.getBoundingClientRect().width - parseFloat(getComputedStyle(el).paddingInlineStart),
    );
/** The sidebar's right edge (folded: off to the left, the islands' margin) */
const right = (a: Page) =>
  a.locator('[data-slot=sidebar-container]').evaluate((el) => el.getBoundingClientRect().right);
const paneLeft = (a: Page) =>
  a.locator('[data-slot=sidebar-inset]').evaluate((el) => el.getBoundingClientRect().left);

/** Drags the edge by `dx` px, in small steps like a hand. */
async function drag(a: Page, dx: number) {
  const box = (await a.getByTestId('sidebar-resize').boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await a.mouse.move(x, y);
  await a.mouse.down();
  await a.mouse.move(x + dx, y, { steps: Math.max(4, Math.ceil(Math.abs(dx) / 20)) });
  await a.mouse.up();
}

test('sidebar: drag its edge wider or narrower, within limits; past the narrowest it folds', async ({
  page: a,
}) => {
  await setUp(a, `e2e-sidebar-width-${Date.now()}`);
  const handle = a.getByTestId('sidebar-resize');
  await expect(handle).toBeVisible();
  // The default at first, the pane right after it.
  expect(await width(a)).toBe(D);
  /** The islands' gap between the sidebar and the pane */
  const GAP = Math.round((await paneLeft(a)) - (await right(a)));
  expect(GAP).toBeGreaterThanOrEqual(0);
  await expect(handle).toHaveAttribute('aria-valuenow', String(D));

  // Wider, and the pane follows.
  await drag(a, 100);
  await expect.poll(() => width(a)).toBe(D + 100);
  expect(Math.round((await paneLeft(a)) - (await right(a)))).toBe(GAP);
  await expect(handle).toHaveAttribute('aria-valuenow', String(D + 100));
  // No widths left on the boxes: the wrapper's variable holds it.
  expect(
    await a.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-slot^=sidebar]')].some(
        (el) => el.style.width,
      ),
    ),
  ).toBe(false);
  expect(
    await a.evaluate(() => document.documentElement.hasAttribute('data-sidebar-resizing')),
  ).toBe(false);

  // Not wider than the widest, not narrower than the narrowest (a little past it doesn't fold).
  await drag(a, 400);
  await expect.poll(() => width(a)).toBe(SIDEBAR_MAX);
  await drag(a, MIN - 20 - SIDEBAR_MAX);
  await expect.poll(() => width(a)).toBe(MIN);
  await drag(a, -40);
  await expect.poll(() => width(a)).toBe(MIN);
  await expect(a.getByTestId('sidebar-close')).toBeVisible();
  // As narrow as that, the current tool's name still fits whole (only it shows its name, the
  // others are icons named for screen readers: the redesign's switcher, MrRTWvmA).
  expect(
    await a
      .getByTestId('tool-tasks')
      .locator('[data-tool-label]')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  for (const [t, name] of [
    ['tool-habits', 'Routines'],
    ['tool-calendar', 'Calendar'],
  ] as const) {
    await expect(a.getByTestId(t).locator('[data-tool-label]')).toHaveCount(0);
    await expect(a.getByTestId(t)).toHaveAccessibleName(name);
  }

  // Kept on reload (this device's).
  await drag(a, 70);
  await expect.poll(() => width(a)).toBe(MIN + 70);
  await a.reload();
  await expect(handle).toBeVisible();
  expect(await width(a)).toBe(MIN + 70);
  expect(await a.evaluate(() => localStorage.getItem('ensydo:sidebar-w'))).toBe(String(MIN + 70));

  // Double-click: back to the default; the keyboard moves it too.
  await handle.dblclick();
  await expect.poll(() => width(a)).toBe(D);
  await handle.focus();
  await a.keyboard.press('ArrowRight');
  await expect.poll(() => width(a)).toBe(D + 10);
  // (Shift: 40 px, past the narrowest from 10 px over the default: held there)
  await a.keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => width(a)).toBe(MIN);
  await a.keyboard.press('End');
  await expect.poll(() => width(a)).toBe(SIDEBAR_MAX);
  await handle.dblclick();
  await expect.poll(() => width(a)).toBe(D);

  // Dragged well past the narrowest, it folds away, the handle with it; unfolded, it has the width
  // it had before that drag.
  await drag(a, 260);
  await expect.poll(() => width(a)).toBe(SIDEBAR_MAX);
  await drag(a, -480);
  // (Folded, it keeps its icon strip, the list's sheet right after it: the redesign's G2)
  await expect(a.locator('[data-state=collapsed] [data-probe=sidebar]')).toHaveCount(1);
  await expect(handle).toBeHidden();
  await expect.poll(async () => (await paneLeft(a)) <= STRIP + 12).toBe(true);
  await a.keyboard.press('Control+\\');
  await expect(handle).toBeVisible();
  await expect.poll(() => width(a)).toBe(SIDEBAR_MAX);
  await expect.poll(async () => Math.round((await paneLeft(a)) - (await right(a)))).toBe(GAP);
});

test('sidebar: a width dragged before the rail went into it is kept, the rail’s width more', async ({
  page: a,
}) => {
  await a.addInitScript(() => {
    if (!localStorage.getItem('ensydo:sidebar-w'))
      localStorage.setItem('ensydo:sidebar-width', '300');
  });
  await setUp(a, `e2e-sidebar-old-width-${Date.now()}`);
  await expect(a.getByTestId('sidebar-resize')).toBeVisible();
  expect(await width(a)).toBe(364);
});

test('sidebar: no edge to drag on a touch screen', async ({ page: a }) => {
  await setUp(a, `e2e-sidebar-touch-${Date.now()}`);
  await expect(a.getByTestId('sidebar-resize')).toBeVisible();
  // Touch only (<html data-pointer>, set from the primary pointer until a mouse moves).
  await a.evaluate(() => (document.documentElement.dataset.pointer = 'touch'));
  await expect(a.getByTestId('sidebar-resize')).toBeHidden();
});

/** Where the sidebar island, its edge's handle, the list's rows and the task panel are now */
const placed = (a: Page) =>
  a.evaluate(async () => {
    for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
    const box = (sel: string) => document.querySelector(sel)?.getBoundingClientRect() ?? null;
    const island = document.querySelector<HTMLElement>(
      '[data-slot=sidebar-container][data-probe=sidebar]',
    )!;
    const b = island.getBoundingClientRect();
    const handle = box('[data-testid=sidebar-resize]')!;
    const row = box('[data-list-pane] [data-testid=task]')!;
    const panel = box('[data-testid=detail-panel]');
    return {
      width: Math.round(b.width - parseFloat(getComputedStyle(island).paddingInlineStart)),
      right: Math.round(b.right),
      handle: Math.round(handle.left + handle.width / 2),
      rowLeft: Math.round(row.left),
      panel: panel && { left: Math.round(panel.left), right: Math.round(panel.right) },
    };
  });

for (const details of ['panel', 'inline'] as const)
  test(`sidebar, tasks open ${details === 'panel' ? 'in the panel' : 'in place'}: dragging its edge resizes it live, the list following, no snap on release`, async ({
    browser,
  }) => {
    // (The islands place the list themselves: right after the island, at the window's left, with
    // View options › Alignment Left; centred, it'd follow by half, IcS9gLDL)
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 900 } });
    await ctx.addInitScript((details) => {
      localStorage.setItem('ensydo:task-details', JSON.stringify(details));
      localStorage.setItem('ensydo:list-defaults', JSON.stringify({ align: 'left' }));
    }, details);
    const a = await ctx.newPage();
    await setUp(a, `e2e-sidebar-live-${details}-${Date.now()}`, async (s) => {
      s.open(await s.list('Live', { tasks: [{ title: 'One' }, { title: 'Two' }] }));
    });
    await expect(a.locator('html')).toHaveAttribute('data-islands', '');
    await expect(a.getByTestId('sidebar-resize')).toBeVisible();
    if (details === 'panel') {
      await a.getByTestId('task').filter({ hasText: 'Two' }).first().click();
      await expect(a.getByTestId('detail-panel')).toBeVisible();
    }
    // (The islands' layout)
    await expect(a.locator('html')).toHaveAttribute('data-islands-centred', '');
    // (Once things rest: the panel coming out, the islands laying it out)
    let before = await placed(a);
    await expect
      .poll(async () => {
        const was = JSON.stringify(before);
        before = await placed(a);
        return JSON.stringify(before) === was;
      })
      .toBe(true);
    expect(before.width).toBe(D);
    // The handle sits on the island's edge; the list a gap after it
    const onEdge = before.handle - before.right;
    const gap = before.rowLeft - before.right;

    // A slow hand: 5 px a step, looked at every 20 px before letting go
    const box = (await a.getByTestId('sidebar-resize').boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await a.mouse.move(x, y);
    await a.mouse.down();
    let last = before;
    for (let dx = 20; dx <= 120; dx += 20) {
      await a.mouse.move(x + dx, y, { steps: 4 });
      const now = await placed(a);
      const where = `${dx} px into the drag: ${JSON.stringify(now)}, before ${JSON.stringify(before)}`;
      // The island is as wide as the pointer says, its edge (and the handle) under the pointer
      expect(now.width, where).toBe(D + dx);
      expect(Math.abs(now.handle - now.right - onEdge), where).toBeLessThanOrEqual(1);
      // The list follows at the same gap; the task panel stays open, in the window
      expect(Math.abs(now.rowLeft - now.right - gap), where).toBeLessThanOrEqual(1);
      if (before.panel) {
        expect(now.panel, where).not.toBeNull();
        expect(now.panel!.left, where).toBeGreaterThan(now.rowLeft);
        expect(now.panel!.right, where).toBeLessThanOrEqual(1920);
      } else expect(now.panel, where).toBeNull();
      last = now;
    }
    await a.mouse.up();
    // Let go: everything stays where the drag left it (no snap), and the width is kept
    const after = await placed(a);
    expect(after).toEqual(last);
    expect(await a.evaluate(() => localStorage.getItem('ensydo:sidebar-w'))).toBe(String(D + 120));
    await ctx.close();
  });
