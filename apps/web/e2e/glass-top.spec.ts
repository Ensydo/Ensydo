import { expect, type BrowserContext, type Page } from '@playwright/test';
import { setUp, test, touchAgain } from './helpers';

/**
 * Nothing under the glass at a view's top (a8IZ8fB3):
 * scrolled all the way up, no box of the view's own (text, a card's edge, a button) reaches into
 * the glass at the top (lib/glass.ts, routes/glass.css), its soft lower edge included. In every
 * view, on a phone and on the desktop. Only once scrolled do things pass under it.
 */

/** Views by path (the Inbox, a list with a description, a board: from the seed) */
const PATHS = [
  '/today',
  '/upcoming',
  '/anytime',
  '/someday',
  '/routines',
  '/calendar',
  '/updates',
  '/reminders',
  '/assigned',
  '/activity',
  '/drafts',
  '/completed',
  '/archive',
  '/trash',
];

/** Get started shown atop Today and the Inbox (helpers.ts hides it for every other test) */
const started = (ctx: BrowserContext) =>
  ctx.addInitScript(() =>
    localStorage.setItem('ensydo:started', JSON.stringify({ done: {}, skipped: {}, hidden: null })),
  );

const NOTHING = 'nothing drawn to look at';

/**
 * What of the view reaches into the glass with the view scrolled to its top: boxes that paint
 * something (text, a border, a background, an image or control) in the view's scroller, above
 * the glass's lower edge (its fade included). Waits for the glass to have measured the view.
 */
const underGlass = (page: Page) =>
  page.evaluate(async (nothing) => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
    for (let i = 0; i < 3; i++) await frame();
    const pane = document.querySelector<HTMLElement>('[data-list-pane]');
    const scroller = pane?.querySelector<HTMLElement>('[data-glass-scroller]');
    if (!pane || !scroller) return ['no view to look at'];
    scroller.scrollTop = 0;
    for (let i = 0; i < 3; i++) await frame();
    // (The glass layer as it's drawn: under the islands, BOuZt1bm, there's none at a view's top,
    // only the header, laid over the view.)
    const layer = getComputedStyle(pane, '::before');
    const head =
      pane.querySelector(':scope > [data-page-top]')?.getBoundingClientRect().bottom ?? 0;
    const drawn = layer.display !== 'none' && +layer.opacity > 0 && layer.visibility !== 'hidden';
    const glass = Math.max(
      head,
      drawn ? pane.getBoundingClientRect().top + (parseFloat(layer.height) || 0) : 0,
    );
    const box = scroller.getBoundingClientRect();
    const paints = (el: Element) => {
      if (
        ['IMG', 'SVG', 'svg', 'INPUT', 'TEXTAREA', 'BUTTON', 'CANVAS', 'VIDEO'].includes(el.tagName)
      )
        return true;
      for (const n of el.childNodes)
        if (n.nodeType === Node.TEXT_NODE && n.textContent!.trim()) return true;
      const cs = getComputedStyle(el);
      const clear = (c: string) => c === 'transparent' || /, 0\)$|\/ 0\)$/.test(c);
      if (!clear(cs.backgroundColor) || cs.backgroundImage !== 'none') return true;
      return (['Top', 'Left', 'Right'] as const).some(
        (s) =>
          parseFloat(cs.getPropertyValue(`border-${s.toLowerCase()}-width`)) > 0 &&
          !clear(cs.getPropertyValue(`border-${s.toLowerCase()}-color`)),
      );
    };
    const under: string[] = [];
    let looked = 0;
    for (const el of scroller.querySelectorAll('*')) {
      if (el.closest('[data-glass-chrome], [data-page-top], svg *')) continue;
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      if (r.right <= box.left || r.left >= box.right || r.bottom <= box.top) continue;
      if (!paints(el)) continue;
      looked++;
      if (r.top >= glass - 0.5) continue;
      under.push(
        `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''} "${(el.textContent ?? '').trim().slice(0, 30)}" top ${Math.round(r.top)} < glass ${Math.round(glass)}`,
      );
    }
    return looked ? under : [nothing];
  }, NOTHING);

for (const phone of [false, true])
  test(
    `${phone ? 'phone' : 'desktop'}: at its top, nothing of a view sits under the glass`,
    { tag: '@visual' },
    async ({ browser }) => {
      test.setTimeout(180_000);
      const ctx = await browser.newContext(
        phone
          ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } }
          : { viewport: { width: 1280, height: 800 } },
      );
      await started(ctx);
      const a = await ctx.newPage();
      let list = '';
      let board = '';
      await setUp(a, `e2e-glass-top-${phone ? 'p' : 'd'}-${Date.now()}`, async (s) => {
        await s.tasks(s.inbox, [{ title: 'Call mum' }]);
        const l = await s.list('Projects', {
          description: 'Work around the house',
          sections: ['Doing'],
          tasks: [{ title: 'First' }, { title: 'Second', section: 'Doing' }],
        });
        const b = await s.list('Board', {
          layout: 'board',
          sections: ['Todo', 'Doing'],
          tasks: [{ title: 'A card', section: 'Todo' }],
        });
        list = l.path;
        board = b.path;
      });
      if (phone) await touchAgain(a);
      await expect(a.locator('html')).toHaveAttribute('data-glass', '');
      // The calendar on Week, whose hours scroll under the glass (it opens on Month the first
      // time, with nothing that scrolls: calendar-pass.spec.ts)
      await a.evaluate(() => {
        localStorage.setItem('ensydo:calendar-range', '"week"');
        localStorage.setItem('ensydo:calendar-phone-range', '"week"');
      });
      const found: Record<string, string[]> = {};
      for (const path of ['/', list, board, ...PATHS]) {
        await a.goto(path);
        await expect(a.locator('html')).toHaveAttribute('data-glass', '');
        await expect(a.locator('[data-glass-scroller]')).toHaveCount(1);
        // (Updates draws its first words once the history is read.)
        await expect.poll(() => underGlass(a), path).not.toEqual([NOTHING]);
        // (Its content in: what comes in after the first frame is what the glass must not cover.)
        await a.waitForTimeout(500);
        const under = await underGlass(a);
        if (under.length) found[path] = under;
      }
      expect(found).toEqual({});
      await ctx.close();
    },
  );
