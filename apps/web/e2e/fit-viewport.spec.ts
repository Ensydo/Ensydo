import { expect, type Browser, type Page } from '@playwright/test';
import { clippedEdges, setUp, tasks, test } from './helpers';

/**
 * What must fit the screen, in any viewport and language: Get started as wide as the list
 * (giLQ0YRw), History's tabs in German (6eVKxjJx), the date menu inside the viewport without
 * scrolling anything (LzhzdBEK).
 */

const PHONE = { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true };
const DESKTOP = { viewport: { width: 1280, height: 800 } };

/** The element's box lies within the viewport */
async function inViewport(page: Page, testId: string) {
  const vp = page.viewportSize()!;
  const box = (await page.getByTestId(testId).boundingBox())!;
  expect(box.x, `${testId} left`).toBeGreaterThanOrEqual(0);
  expect(box.y, `${testId} top`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${testId} right`).toBeLessThanOrEqual(vp.width + 0.5);
  expect(box.y + box.height, `${testId} bottom`).toBeLessThanOrEqual(vp.height + 0.5);
}

for (const [name, opts] of [
  ['phone', PHONE],
  ['desktop', DESKTOP],
] as const) {
  test(
    `${name}: Get started takes the list's whole width`,
    { tag: '@visual' },
    async ({ browser }) => {
      // A wide window: the list's column wider than the card's old cap (36rem).
      const ctx = await browser.newContext(
        name === 'desktop' ? { viewport: { width: 1920, height: 900 } } : opts,
      );
      const a = await ctx.newPage();
      // helpers.ts starts every test with Get started hidden: shown here (get-started.spec's `shown`).
      await ctx.addInitScript(() => {
        if (sessionStorage.getItem('e2e-started')) return;
        sessionStorage.setItem('e2e-started', '1');
        localStorage.setItem(
          'ensydo:started',
          JSON.stringify({ done: {}, skipped: {}, hidden: null }),
        );
      });
      await setUp(a, `e2e-start-width-${name}-${Date.now()}`, async (s) => {
        await s.tasks(s.inbox, ['One', 'Two']);
      });
      const host = a.getByTestId('start-host');
      await expect(host).toBeVisible();
      const row = (await a.getByTestId('start-card').boundingBox())!;
      const inner = await host.evaluate((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return {
          x: r.x + parseFloat(cs.paddingLeft),
          width: r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
        };
      });
      expect(row.x).toBeCloseTo(inner.x, 0);
      expect(inner.width).toBeGreaterThan(name === 'desktop' ? 700 : 300);
      expect(row.width).toBeCloseTo(inner.width, 0);
      // As wide as the tasks below it.
      const task = (await tasks(a).first().boundingBox())!;
      expect(row.width).toBeGreaterThanOrEqual(task.width - 24);
      await ctx.close();
    },
  );

  test(
    `${name}: Archive's tabs fit in German, each one whole and on screen`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext(opts);
      const a = await ctx.newPage();
      await setUp(a, `e2e-tabs-de-${name}-${Date.now()}`, async (s) => {
        // A won't-do task: one of Archive's tabs.
        await s.tasks(s.inbox, [
          { title: 'Nope', completedAt: new Date().toISOString(), cancelled: true },
        ]);
      });
      // German, as chosen in Settings (setUp waits for the English Inbox).
      await a.evaluate(() => localStorage.setItem('ensydo:language', 'de'));
      await a.goto('/completed');
      await expect(a.getByTestId('history-tab-completed')).toContainText('Erledigt');
      const list = a.getByTestId('history-tabs');
      await expect(a.getByTestId('history-tab-wontdo')).toBeVisible();
      for (const id of ['completed', 'week', 'wontdo', 'archive', 'trash']) {
        if (id !== 'completed') await a.getByTestId(`history-tab-${id}`).click();
        const tab = a.getByTestId(`history-tab-${id}`);
        await expect(tab).toHaveAttribute('data-state', 'active');
        await inViewport(a, 'history-tabs');
        // Every tab whole inside the strip, none scrolled away, the shown one with its label.
        const fit = await list.evaluate((el) => {
          const outer = el.getBoundingClientRect();
          return {
            scrolls: el.scrollWidth > el.clientWidth + 1,
            cut: [...el.querySelectorAll('[role=tab]')]
              .map((t) => [t.getAttribute('data-testid'), t.getBoundingClientRect()] as const)
              .filter(([, r]) => r.left < outer.left - 0.5 || r.right > outer.right + 0.5)
              .map(([id]) => id),
          };
        });
        expect(fit).toEqual({ scrolls: false, cut: [] });
        const label = await tab.evaluate((t) => {
          const span = [...t.querySelectorAll('span')].find((s) => s.textContent!.trim());
          return span ? span.getBoundingClientRect().width : 0;
        });
        expect(label, `${id}'s label shows`).toBeGreaterThan(20);
        expect(await clippedEdges(a, '[data-testid=history-tabs]')).toEqual([]);
      }
      await ctx.close();
    },
  );
}

/** Opens the date menu of a task low on the screen */
async function openWhen(
  browser: Browser,
  name: string,
  viewport: { width: number; height: number },
) {
  const phone = viewport.width < 640;
  const ctx = await browser.newContext(phone ? { ...PHONE, viewport } : { viewport });
  const a = await ctx.newPage();
  await setUp(a, `e2e-when-fit-${name}-${Date.now()}`, async (s) => {
    await s.tasks(
      s.inbox,
      Array.from({ length: 30 }, (_, i) => `Errand ${i + 1}`),
    );
  });
  const row = tasks(a).filter({ hasText: 'Errand 30' });
  await row.scrollIntoViewIfNeeded();
  await row.getByTestId('task-title').click();
  const when = a.getByRole('button', { name: 'When', exact: true }).last();
  await expect(when).toBeVisible();
  const scrolled = () =>
    a.evaluate(() =>
      [document.scrollingElement!, ...document.querySelectorAll('*')]
        .filter((el) => el.scrollTop || el.scrollLeft)
        .map((el) => `${el.tagName}.${String(el.className).slice(0, 40)} ${el.scrollTop}`),
    );
  const before = await scrolled();
  await when.click();
  const menu = a.getByTestId('due-editor').first();
  await expect(menu).toBeVisible();
  // Placed (bits-ui keeps it off screen while it measures) and settled.
  await expect(async () => {
    const r1 = (await menu.boundingBox())!;
    await a.waitForTimeout(100);
    const r2 = (await menu.boundingBox())!;
    expect(r1).toEqual(r2);
    expect(r2.y).toBeGreaterThan(-r2.height);
  }).toPass();
  return { ctx, a, before, scrolled };
}

for (const [name, viewport] of [
  // Too short for the menu above or below the When button: it goes beside it.
  ['desktop-short', { width: 1280, height: 560 }],
  ['desktop-narrow-short', { width: 820, height: 520 }],
  ['phone', { width: 390, height: 700 }],
  ['phone-short', { width: 390, height: 560 }],
] as const) {
  test(
    `${name}: the date menu stays inside the viewport and scrolls nothing`,
    { tag: '@visual' },
    async ({ browser }) => {
      const { ctx, a, before, scrolled } = await openWhen(browser, name, viewport);
      await inViewport(a, 'due-editor');
      expect(await scrolled()).toEqual(before);
      expect(await clippedEdges(a, '[data-testid=due-editor]')).toEqual([]);
      await ctx.close();
    },
  );
}
