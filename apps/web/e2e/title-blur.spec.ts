import { expect, type Page } from '@playwright/test';
import { NOT_WARM, setUp, tasks, test } from './helpers';

/**
 * Desktop: a click outside an open task's title takes the cursor out of it, in the task itself
 * and in the sidebar (cVjkjxNx). A click in the title's own row, right of its
 * text, puts the cursor at the title's end (aWcE7Lb0: a click in the same row as the task title
 * puts the cursor at the end of the title; it did nothing).
 */

// (Not WarmCard's hidden copy: `.first()` took one in 9 of 30 runs, e0kL5I9e.)
const title = (page: Page) => page.locator(`[data-detail-title]${NOT_WARM}`).first();

/** Clicks the title, then the point; the title must have lost focus */
async function leaves(page: Page, name: string, at: (box: DOMRect) => { x: number; y: number }) {
  await title(page).click({ position: { x: 4, y: 6 } });
  await expect(title(page), `${name}: focused first`).toBeFocused();
  const box = await title(page).evaluate((e) => e.getBoundingClientRect().toJSON() as DOMRect);
  const { x, y } = at(box);
  await page.mouse.click(x, y);
  await expect(title(page), `${name}: left`).not.toBeFocused();
}

/** The cursor's offset in the title and the title's length (a textarea or the field with links) */
const caret = (page: Page) =>
  title(page).evaluate((e) => {
    if (e instanceof HTMLTextAreaElement)
      return { at: e.selectionStart, end: e.selectionEnd, length: e.value.length };
    const sel = getSelection()!;
    const before = document.createRange();
    before.selectNodeContents(e);
    before.setEnd(sel.focusNode!, sel.focusOffset);
    const at = before.toString().length;
    return { at, end: sel.isCollapsed ? at : -1, length: e.textContent!.length };
  });

/** Clicks right of the title's text, near its row's end: in, cursor at the end */
async function entersAtEnd(page: Page, name: string, away: { x: number; y: number }) {
  // Out of the title first: a click in the task's empty space
  await page.mouse.click(away.x, away.y);
  await expect(title(page), `${name}: left first`).not.toBeFocused();
  const box = await title(page).evaluate((e) => e.getBoundingClientRect().toJSON() as DOMRect);
  // The end of the title's row: its parent's right edge
  const rowRight = await title(page).evaluate(
    (e) => e.parentElement!.getBoundingClientRect().right,
  );
  const textRight = await title(page).evaluate((e) => {
    if (e instanceof HTMLTextAreaElement) {
      const c = getComputedStyle(e);
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.font = c.font;
      return (
        e.getBoundingClientRect().left + parseFloat(c.paddingLeft) + ctx.measureText(e.value).width
      );
    }
    const r = document.createRange();
    r.selectNodeContents(e);
    return Math.max(...[...r.getClientRects()].map((b) => b.right));
  });
  const x = rowRight - 8;
  expect(x, `${name}: clicked well right of the text`).toBeGreaterThan(textRight + 40);
  await page.mouse.click(x, box.y + Math.min(box.height / 2, 12));
  await expect(title(page), `${name}: in the title`).toBeFocused();
  await expect(page.locator('[data-float-card], [data-testid=detail-panel]').first()).toBeVisible();
  const c = await caret(page);
  expect(c, `${name}: cursor at the title's end`).toEqual({
    at: c.length,
    end: c.length,
    length: c.length,
  });
}

for (const mode of ['panel', 'inline'] as const) {
  // @feature:tasks.title
  test(`desktop, task opened ${mode === 'panel' ? 'in the side panel' : 'in place'}: a click in its title's row goes in at the end, one outside it leaves`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const a = await ctx.newPage();
    await setUp(
      a,
      `e2e-title-blur-${mode}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      async (s) => {
        await s.list('Errands');
        await s.list('Garden');
        s.open(
          await s.list('Work', {
            tasks: [
              { title: 'Call Anna' },
              { title: 'Plan trip' },
              { title: 'Read https://ex.io/a' },
            ],
          }),
        );
      },
    );
    if (mode === 'inline') {
      await a.evaluate(() => localStorage.setItem('ensydo:task-details', '"inline"'));
      await a.reload();
    }
    await tasks(a)
      .filter({ hasText: 'Call Anna' })
      .click({ position: { x: 300, y: 10 } });
    await expect(title(a)).toBeVisible();
    // The open task: its surface around the title
    const surface = a
      .locator(mode === 'panel' ? '[data-testid=detail-panel]' : '[data-testid=inline-detail]')
      .first();
    await expect(surface).toBeVisible();
    // Below its details, in the card's empty space
    const below = async () => {
      const card = (await surface.boundingBox())!;
      return { x: card.x + card.width / 2, y: card.y + card.height - 70 };
    };

    // In the task: right of the title's text, on its line: into the title, at its end
    await entersAtEnd(a, 'right of the title', await below());
    // In the task: below its details
    const away = await below();
    await leaves(a, 'below the details', () => away);
    await expect(title(a)).toBeVisible();

    // In the sidebar: the empty space below the lists
    const sidebar = a.locator('[data-slot=sidebar-container]').first();
    const sb = (await sidebar.boundingBox())!;
    await leaves(a, 'sidebar, below the lists', () => ({
      x: sb.x + sb.width - 40,
      y: sb.y + sb.height - 120,
    }));
    if (mode === 'panel') await expect(title(a)).toBeVisible();

    // A title with a link: its row works the same
    await tasks(a)
      .filter({ hasText: 'Read' })
      .click({ position: { x: 300, y: 10 } });
    await expect
      .poll(() =>
        title(a).evaluate((e) => (e instanceof HTMLTextAreaElement ? e.value : e.textContent)),
      )
      .toContain('ex.io');
    // (Opened from its row, not its title, beside the side panel: nothing has the cursor, so T
    // and N still work, lfas9EI0. In place, its title takes it.)
    if (mode === 'panel') await expect(title(a)).not.toBeFocused();
    else await expect(title(a)).toBeFocused();
    await entersAtEnd(a, 'right of a title with a link', await below());
    await ctx.close();
  });
}
