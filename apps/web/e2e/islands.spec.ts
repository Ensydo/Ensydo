import { expect, type Page } from '@playwright/test';
import { setUp, tasks, test, touchAgain } from './helpers';

/**
 * The islands (BOuZt1bm, lib/islands.ts + routes/islands.css): the list runs up under the header,
 * which turns into a pill once the view is scrolled past 10 px (all or nothing; back above 3 px it
 * turns back), with a "to the top" button that comes with it. What the motion looks like is
 * motion:check's (header-pill); the materials islands-materials.spec's. This checks the states,
 * and that nothing is hidden under the header.
 */

const many = Array.from({ length: 40 }, (_, i) => `Task ${i + 1}`);

/** Whether the point 4 px into a row's top (40 px in) hits that row, not the header over it */
const hits = (page: Page, title: string) =>
  tasks(page)
    .filter({ has: page.getByText(title, { exact: true }) })
    .evaluate((row) => {
      const b = row.getBoundingClientRect();
      return row.contains(document.elementFromPoint(b.left + 40, b.top + 4));
    });

const scroller = (page: Page) => page.locator('[data-list-pane] [data-glass-scroller]');
const scrollTo = (page: Page, top: number) =>
  scroller(page).evaluate((s, top) => {
    s.scrollTop = top;
    s.dispatchEvent(new Event('scroll'));
  }, top);

/** The header pill's surface: how much of it shows */
const pill = (page: Page) =>
  page
    .locator('[data-list-pane] > [data-page-top] > header')
    .evaluate((h) => +getComputedStyle(h, '::before').opacity);

for (const phone of [false, true])
  test(
    `${phone ? 'phone' : 'desktop'}: the header turns into a pill once scrolled, and back at the top`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext(
        phone
          ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } }
          : { viewport: { width: 1280, height: 800 } },
      );
      const a = await ctx.newPage();
      await setUp(a, `e2e-islands-${phone ? 'p' : 'd'}-${Date.now()}`, async (s) => {
        s.open(await s.list('Long', { tasks: many }));
      });
      if (phone) await touchAgain(a);
      const html = a.locator('html');
      await expect(html).toHaveAttribute('data-islands', '');
      await expect(tasks(a).first()).toBeVisible();
      const toTop = a.getByTestId('to-top');
      /** "To the top" there or not; phones never have it, the jump menu takes its place (Te60Nzzu) */
      const topShown = (shown: boolean) =>
        shown && !phone ? expect(toTop).toBeVisible() : expect(toTop).toBeHidden();

      // At the top: the header as it is, no pill, the first row below it and under the pointer,
      // the "to the top" button away (and out of the tab order)
      await expect(html).not.toHaveAttribute('data-islands-scrolled');
      await expect.poll(() => pill(a)).toBe(0);
      await topShown(false);
      const bottom = await a
        .locator('[data-list-pane] > [data-page-top]')
        .evaluate((e) => e.getBoundingClientRect().bottom);
      expect((await tasks(a).first().boundingBox())!.y).toBeGreaterThanOrEqual(bottom - 1);
      expect(await hits(a, 'Task 1')).toBe(true);
      // Phones: the list's icon starts where the rows' checkboxes do (with the drawer's button gone
      // it sat 8 px further out, at the header's edge)
      if (phone) {
        const icon = await a
          .locator('[data-list-pane] header [data-islands-title] svg')
          .first()
          .boundingBox();
        const check = await tasks(a).first().getByRole('checkbox').boundingBox();
        expect(Math.abs(icon!.x - check!.x)).toBeLessThanOrEqual(1);
      }

      // 10 px: not yet. 11: the pill, the title in it, the button
      await scrollTo(a, 10);
      await a.waitForTimeout(100);
      await expect(html).not.toHaveAttribute('data-islands-scrolled');
      await scrollTo(a, 11);
      await expect(html).toHaveAttribute('data-islands-scrolled', '');
      await expect.poll(() => pill(a)).toBe(1);
      await topShown(true);
      // The pill sits round the title, near the window's top
      const box = await a.evaluate(() => {
        const h = document.querySelector<HTMLElement>(
          '[data-list-pane] > [data-page-top] > header',
        )!;
        const title = h.querySelector('h1')!.getBoundingClientRect();
        const c = getComputedStyle(h, '::before');
        const r = h.getBoundingClientRect();
        // (The header moves up by as much as its surface moves down: they cancel out.)
        const top = r.top + parseFloat(c.top) + parseFloat(c.translate.split(' ')[1] ?? '0');
        return { top, height: parseFloat(c.height), title: title.top + title.height / 2 };
      });
      // (Scaled and moved, the title is in the pill's middle once it has arrived.)
      await expect
        .poll(() =>
          a.evaluate(() => {
            const t = document
              .querySelector('[data-list-pane] > [data-page-top] > header h1')!
              .getBoundingClientRect();
            return t.top + t.height / 2;
          }),
        )
        .toBeCloseTo(box.top + box.height / 2, -1);
      // Phones: the pill as far in from the window's left as from its right
      if (phone) {
        const { l, r } = await a.evaluate(() => {
          const h = document.querySelector<HTMLElement>(
            '[data-list-pane] > [data-page-top] > header',
          )!;
          const c = getComputedStyle(h, '::before');
          const l = h.getBoundingClientRect().left + parseFloat(c.left);
          return { l, r: innerWidth - (l + parseFloat(c.width)) };
        });
        expect(Math.abs(l - r)).toBeLessThanOrEqual(1);
      }

      // Back up a little (5 px): it stays. At 3 px: it goes.
      await scrollTo(a, 5);
      await a.waitForTimeout(100);
      await expect(html).toHaveAttribute('data-islands-scrolled', '');
      await scrollTo(a, 3);
      await expect(html).not.toHaveAttribute('data-islands-scrolled');
      await topShown(false);

      // Far down, rows pass under the pill; "to the top" brings the view back to its top
      await scrollTo(a, 600);
      await topShown(true);
      // A row brought into view lands below the header, not under it (scroll-padding)
      await tasks(a)
        .filter({ has: a.getByText('Task 3', { exact: true }) })
        .scrollIntoViewIfNeeded();
      expect(await hits(a, 'Task 3')).toBe(true);
      await scrollTo(a, 600);
      await topShown(true);
      if (phone) {
        await a.getByTestId('jump-menu-button').tap();
        await a.getByTestId('jump-top').tap();
      } else await toTop.click();
      await expect.poll(() => scroller(a).evaluate((s) => s.scrollTop)).toBe(0);
      await expect(html).not.toHaveAttribute('data-islands-scrolled');
      await topShown(false);
      await ctx.close();
    },
  );

test(
  'phone: section headings don’t stick under the pill',
  { tag: '@visual' },
  async ({ browser }) => {
    // (On the desktop they never stick.)
    const ctx = await browser.newContext({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 390, height: 800 },
    });
    const a = await ctx.newPage();
    await setUp(a, `e2e-islands-sticky-${Date.now()}`, async (s) => {
      s.open(
        await s.list('Long', {
          sections: ['Later'],
          tasks: many.map((title, i) => ({ title, section: i > 1 ? 'Later' : undefined })),
        }),
      );
    });
    await touchAgain(a);
    await expect(a.locator('html')).toHaveAttribute('data-islands', '');
    await scrollTo(a, 800);
    await expect(a.locator('html')).toHaveAttribute('data-islands-scrolled', '');
    // The heading scrolled on with its rows, past where it would stick (the header pill names the
    // section instead)
    const heading = a.locator('[data-sticky-heading]').filter({ hasText: 'Later' });
    const line = await a
      .locator('[data-list-pane] > [data-page-top]')
      .evaluate((e) => e.getBoundingClientRect().bottom);
    await expect
      .poll(() => heading.evaluate((e) => e.getBoundingClientRect().bottom))
      .toBeLessThan(line);
    await ctx.close();
  },
);

// (Phones have no "to the bottom": the jump menu's ↓, scroll-chrome.spec.ts)
for (const phone of [false])
  test(`${phone ? 'phone' : 'desktop'}: "to the bottom" while rows lie below, under "to the top" at the bottom right (EhHzs5GI, 7V1oveiy)`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext(
      phone
        ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } }
        : { viewport: { width: 1280, height: 800 } },
    );
    const a = await ctx.newPage();
    await setUp(a, `e2e-islands-bottom-${phone ? 'p' : 'd'}-${Date.now()}`, async (s) => {
      s.open(await s.list('Long', { tasks: many }));
    });
    await expect(a.locator('html')).toHaveAttribute('data-islands', '');
    await expect(tasks(a).first()).toBeVisible();
    const toBottom = a.getByTestId('to-bottom');
    const end = () => scroller(a).evaluate((s) => s.scrollHeight - s.clientHeight - s.scrollTop);

    // At the top of a long list: there, at the view's bottom right, beside nothing else
    await expect(toBottom).toBeVisible();
    const row = (await tasks(a).first().boundingBox())!;
    const box = (await toBottom.boundingBox())!;
    const pane = (await a.locator('[data-list-pane]').first().boundingBox())!;
    expect(box.x).toBeGreaterThan(row.x + row.width / 2);
    expect(pane.y + pane.height - (box.y + box.height)).toBeLessThan(3 * box.height);
    const hit = await toBottom.evaluate((b) => {
      const r = b.getBoundingClientRect();
      return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    });
    expect(hit).toBe(true);

    // It glides the list to its end, and goes
    if (phone) await toBottom.tap();
    else await toBottom.click();
    await expect.poll(end).toBeLessThanOrEqual(1);
    await expect(toBottom).toBeHidden();
    await expect(tasks(a).filter({ hasText: 'Task 40' })).toBeInViewport();

    // Two rows from the end: not yet back; many rows up: back
    // (The user's own scroll: a wheel first, which ends the glide holding at the end)
    await scroller(a).dispatchEvent('wheel');
    const max = await scroller(a).evaluate((s) => s.scrollHeight - s.clientHeight);
    const html = a.locator('html');
    await scrollTo(a, max - 2 * row.height);
    await expect.poll(end).toBeGreaterThan(row.height);
    await expect(html).not.toHaveAttribute('data-islands-more');
    await expect(toBottom).toBeHidden();
    await scrollTo(a, max - 12 * row.height);
    await expect(toBottom).toBeVisible();

    // With "to the top" there too: one stack, the same size, "to the bottom" right below it
    // (7V1oveiy: they were two sizes in two places)
    const toTop = a.getByTestId('to-top');
    await expect(toTop).toBeVisible();
    const [up, down] = await Promise.all(
      [toTop, toBottom].map((b) =>
        b.evaluate((e) => {
          const r = e.getBoundingClientRect();
          // (Its own size, without the appear animation's scale)
          return {
            x: r.x,
            y: r.y,
            right: r.right,
            bottom: r.bottom,
            w: (e as HTMLElement).offsetWidth,
            h: (e as HTMLElement).offsetHeight,
          };
        }),
      ),
    );
    expect(down!.w).toBe(up!.w);
    expect(down!.h).toBe(up!.h);
    expect(Math.abs(down!.right - up!.right)).toBeLessThanOrEqual(1);
    expect(down!.y).toBeGreaterThanOrEqual(up!.bottom);
    expect(down!.y - up!.bottom).toBeLessThan(up!.h);

    // Not while Undo is up (it and the batch bar reach the corner in a narrow pane)
    await scrollTo(a, 0);
    await expect(toBottom).toBeVisible();
    const box2 = tasks(a).filter({ has: a.getByText('Task 2', { exact: true }) });
    if (phone) await box2.getByRole('checkbox').tap();
    else await box2.getByRole('checkbox').click();
    await expect(a.getByTestId('undo-dock').first()).toBeVisible();
    await expect(html).not.toHaveAttribute('data-islands-more');
    await expect(toBottom).toBeHidden();
    await ctx.close();
  });
