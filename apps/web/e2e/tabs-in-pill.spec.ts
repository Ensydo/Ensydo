import { moveItem } from '@ensydo/kernel';
import { expect, type Page } from '@playwright/test';
import { setUp, test, touchAgain } from './helpers';

/**
 * Updates' (and History's) tabs once the view is scrolled (lib/islands.ts tabsInPill,
 * routes/islands.css): the header's pill takes them in, one glass pill, so the rows no longer run
 * under bare tabs. Phones: right under the pill's row; desktops: in its row, right of the title.
 * They still switch the view from there, and back at the top they sit under the header again.
 */

const many = Array.from({ length: 40 }, (_, i) => `Task ${i + 1}`);

const scroller = (page: Page) => page.locator('[data-list-pane] [data-glass-scroller]');
const scrollTo = (page: Page, top: number) =>
  scroller(page).evaluate((s, top) => {
    s.scrollTop = top;
    s.dispatchEvent(new Event('scroll'));
  }, top);

/** Where the tabs' strip, the header's pill and the title's text are on the screen */
const boxes = (page: Page) =>
  page.evaluate(() => {
    const header = document.querySelector<HTMLElement>(
      '[data-list-pane] > [data-page-top] > header',
    )!;
    const list = document.querySelector('[data-testid=updates-tabs]')!.getBoundingClientRect();
    // The pill is the header's ::before: its place in the header, less its counter-move
    const h = header.getBoundingClientRect();
    const cs = getComputedStyle(header, '::before');
    const back = parseFloat(cs.translate.split(' ')[1] ?? '0') || 0;
    const left = h.left + parseFloat(cs.left);
    const top = h.top + parseFloat(cs.top) + back;
    const pill = {
      left,
      top,
      right: left + parseFloat(cs.width),
      bottom: top + parseFloat(cs.height),
      opacity: +cs.opacity,
    };
    const range = document.createRange();
    range.selectNodeContents(header.querySelector('h1')!);
    const title = range.getBoundingClientRect();
    return {
      list: { left: list.left, top: list.top, right: list.right, bottom: list.bottom },
      pill,
      title: { right: title.right, top: title.top, bottom: title.bottom },
      header: h.bottom,
    };
  });

/** The strip lies inside the pill (a pixel's rounding aside); `shown`: the pill fully shown */
const inPill = async (page: Page, shown: boolean) => {
  const { list, pill } = await boxes(page);
  return (
    (!shown || pill.opacity === 1) &&
    list.left >= pill.left - 1 &&
    list.right <= pill.right + 1 &&
    list.top >= pill.top - 1 &&
    list.bottom <= pill.bottom + 1
  );
};

/** inPill with the pill shown; where things are if not, so a failure says why (scrolled back up?) */
const inShownPill = async (page: Page) =>
  (await inPill(page, true)) ||
  JSON.stringify({
    scrolled: await scroller(page).evaluate((s) => [
      s.scrollTop,
      document.documentElement.hasAttribute('data-islands-scrolled'),
    ]),
    ...(await boxes(page)),
  });

/** Nothing moving in the pane (the tabs' move, the pill's fade) */
const settled = (page: Page) =>
  page.evaluate(() =>
    Promise.all(
      document
        .querySelector('[data-list-pane]')!
        .getAnimations({ subtree: true })
        .map((a) => a.finished.catch(() => {})),
    ),
  );

for (const phone of [false, true])
  test(
    `${phone ? 'phone' : 'desktop'}: Updates' tabs go into the header's pill once scrolled`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext(
        phone
          ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } }
          : { viewport: { width: 1280, height: 800 } },
      );
      const a = await ctx.newPage();
      await setUp(a, `e2e-tabs-pill-${phone ? 'p' : 'd'}-${Date.now()}`, async (s) => {
        const list = await s.list('Long', { tasks: [...many, 'Moved'] });
        await moveItem(s.engine, list.tasks.Moved!, s.inbox.id);
        s.open(list);
      });
      if (phone) await touchAgain(a);
      await a.goto('/activity');
      const html = a.locator('html');
      await expect(a.getByTestId('updates-tab-activity')).toHaveAttribute('data-state', 'active');
      // The history is in (only it knows a task was moved): it's read after the first screen, and puts
      // the cards made from the tasks alone in its order. The browser keeps the card at the top of
      // the screen where it is, so scrolled before, the view could end up back at its top.
      await expect(a.locator('[data-testid=history-event][data-kind=moved]')).toBeVisible();
      // (Enough to scroll well past the threshold)
      await expect
        .poll(() => scroller(a).evaluate((s) => s.scrollHeight - s.clientHeight))
        .toBeGreaterThan(600);

      // At the top: under the header, as before
      await expect(html).not.toHaveAttribute('data-islands-scrolled');
      await settled(a);
      const rest = await boxes(a);
      expect(rest.list.top).toBeGreaterThanOrEqual(rest.header - 1);

      // Scrolled: inside the pill, the title's row above them (phones) or beside them (desktops)
      await scrollTo(a, 400);
      await expect(html).toHaveAttribute('data-islands-scrolled', '');
      await expect.poll(async () => (await settled(a), inShownPill(a))).toBe(true);
      const { list, title } = await boxes(a);
      if (phone) expect(list.top).toBeGreaterThanOrEqual(title.bottom);
      else {
        expect(list.left).toBeGreaterThan(title.right);
        // (On the title's line)
        expect(list.top).toBeLessThan(title.bottom);
        expect(list.bottom).toBeGreaterThan(title.top);
      }
      // What's at a tab's middle is that tab (the pill and the header don't cover it)
      const reminders = a.getByTestId('updates-tab-reminders');
      const at = (await reminders.boundingBox())!;
      const hit = await a.evaluate(
        ([x, y]) =>
          document.elementFromPoint(x!, y!)?.closest('[data-testid]')?.getAttribute('data-testid'),
        [at.x + at.width / 2, at.y + at.height / 2],
      );
      expect(hit).toBe('updates-tab-reminders');

      // Back at the top: under the header again (how the pill fades out round them going back is
      // motion:check's, tabs-pill)
      await scrollTo(a, 0);
      await expect(html).not.toHaveAttribute('data-islands-scrolled');
      await expect
        .poll(async () => {
          await settled(a);
          const b = await boxes(a);
          return b.list.top >= b.header - 1;
        })
        .toBe(true);

      // They switch the view from inside the pill too
      await scrollTo(a, 400);
      await expect.poll(async () => (await settled(a), inShownPill(a))).toBe(true);
      if (phone) await reminders.tap();
      else await reminders.click();
      await expect(reminders).toHaveAttribute('data-state', 'active');
      await expect(a).toHaveURL(/\/reminders/);
      await ctx.close();
    },
  );
