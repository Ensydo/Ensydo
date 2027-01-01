import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import { haveAccount, ownAddress, settled, setUp, test, touchAgain } from './helpers';

/**
 * Android's status bar and 3-button navigation bar: a page laid under both
 * gets their heights in CSS as env(safe-area-inset-top/bottom). The sign-in screens kept only the
 * bottom one: their Back sat under the status bar, out of sight (II1rrKAe: all pages must take the status bar and android bottom navigation into account). Here
 * CDP's safe-area override gives the page a phone's insets, and nothing a page draws (text or a
 * control) may be under a bar. Backgrounds and decoration (aria-hidden) may run under them.
 */

const STATUS = 24;
const BAR = 48; // 3-button navigation, dp = CSS px

async function phone(browser: Browser) {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2.625,
    viewport: { width: 412, height: 915 },
    ...ownAddress(),
  });
  const page = await ctx.newPage();
  await (
    await ctx.newCDPSession(page)
  ).send(
    'Emulation.setSafeAreaInsetsOverride' as never,
    { insets: { top: STATUS, bottom: BAR } } as never,
  );
  return page;
}

/**
 * The text and controls drawn under the status bar, scrolled to the top (and, with `bottom`,
 * under the navigation bar, scrolled to the end: what runs on past the fold is fine), as
 * "tag 'text' top–bottom". Cut off by a scroller's edge counts as not drawn.
 */
async function underBars(page: Page, bottom: boolean): Promise<string[]> {
  const finds = await drawnUnder(page, 'top');
  if (!bottom) return finds;
  await page.evaluate(() => {
    for (const s of [document.scrollingElement!, ...document.querySelectorAll<HTMLElement>('*')])
      if (s.scrollHeight > s.clientHeight + 1) s.scrollTop = s.scrollHeight;
  });
  await settled(page);
  finds.push(...(await drawnUnder(page, 'bottom')));
  await page.evaluate(() => {
    for (const s of [document.scrollingElement!, ...document.querySelectorAll<HTMLElement>('*')])
      if (s.scrollTop) s.scrollTop = 0;
  });
  return finds;
}

function drawnUnder(page: Page, edge: 'top' | 'bottom'): Promise<string[]> {
  return page.evaluate(
    ({ status, bar, bottom }) => {
      const finds: string[] = [];
      let looked = 0;
      const controls = 'button,input,textarea,select,a[href],[role=button],[role=tab],svg';
      for (const e of document.body.querySelectorAll<HTMLElement>('*')) {
        if (e.closest('svg') && e.tagName.toLowerCase() !== 'svg') continue;
        if (e.closest('[aria-hidden=true],.sr-only')) continue;
        const text = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
        if (!text && !e.matches(controls)) continue;
        if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const box = e.getBoundingClientRect();
        // Visually hidden (sr-only, the router's announcer: 1 × 1 px)
        if (box.width <= 1 && box.height <= 1) continue;
        let { top, bottom: end } = box;
        for (let p = e.parentElement; p && p !== document.body; p = p.parentElement)
          if (getComputedStyle(p).overflowY !== 'visible') {
            const r = p.getBoundingClientRect();
            top = Math.max(top, r.top);
            end = Math.min(end, r.bottom);
          }
        if (end - top < 1 || end <= 0 || top >= innerHeight) continue;
        looked++;
        if (bottom ? end > innerHeight - bar + 0.5 : top < status - 0.5)
          finds.push(
            `${e.tagName.toLowerCase()} '${(e.textContent ?? '').trim().slice(0, 30)}' ${Math.round(top)}–${Math.round(end)}`,
          );
      }
      return looked ? finds : ['nothing drawn to look at'];
    },
    { status: STATUS, bar: BAR, bottom: edge === 'bottom' },
  );
}

test(
  'phones with system bars: the screens before the app keep everything clear of both bars',
  { tag: '@visual' },
  async ({ browser }) => {
    const a = await phone(browser);
    await a.goto('/');
    const screens: [string, () => Promise<void>][] = [
      ['start', async () => {}],
      ['log in', () => haveAccount(a)],
      ['sign up', () => a.getByTestId('tab-signup').click()],
      [
        'forgot password',
        async () => {
          await a.getByTestId('tab-login').click();
          await a.getByTestId('login-forgot').click();
        },
      ],
    ];
    for (const [name, open] of screens) {
      await open();
      await expect(a.getByTestId(name === 'start' ? 'start-screen' : 'auth-card')).toBeVisible();
      await settled(a);
      expect(await underBars(a, true), name).toEqual([]);
    }
    // The Back that couldn't be seen: below the status bar, whole
    const back = (await a.getByRole('button', { name: 'Back' }).boundingBox())!;
    expect(back.y).toBeGreaterThanOrEqual(STATUS);
    await a.context().close();
  },
);

// (A guard: the app's own pages already kept their tops clear. Their bottoms scroll under the bar
// by design; its bar and sheets are safe-area-bottom.spec.ts.)
test(
  "phones with system bars: the app's pages keep their tops clear of the status bar",
  { tag: '@visual' },
  async ({ browser }) => {
    const a = await phone(browser);
    await setUp(a, `e2e-safe-pages-${Date.now()}`, async (s) => {
      s.open(await s.list('Home', { tasks: ['Call the plumber'] }));
    });
    await touchAgain(a);
    // (Each with something of its own: a page that has loaded may have nothing on it yet.)
    const pages: [string, () => Promise<unknown>, Locator][] = [
      ['list', async () => {}, a.getByTestId('task').filter({ hasText: 'Call the plumber' })],
      ['habits', () => a.goto('/routines'), a.getByTestId('habits')],
      ['settings', () => a.goto('/settings'), a.getByTestId('settings-profile-card')],
    ];
    for (const [name, open, own] of pages) {
      await open();
      await expect(own).toBeVisible();
      await settled(a);
      expect(await underBars(a, false), name).toEqual([]);
    }
    await a.context().close();
  },
);
