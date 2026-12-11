import { expect, type Locator, type Page } from '@playwright/test';
import { openNavMenu, settled, setUp, test, touchAgain } from './helpers';

/**
 * Android with 3-button navigation: the system's ◀ ● ■ bar is drawn over the page's bottom 48 px.
 * From WebView 140 Capacitor 8 lays the page under it and hands its height to CSS as
 * env(safe-area-inset-bottom) (before, it shrank the window, so the emulator's WebView 133 never
 * showed it). The phone drawer kept only the top inset, so its account row sat under the buttons
 * (4RWnlLs8); a few sheets kept none. Here CDP's safe-area override gives
 * the page the insets a phone with 3-button navigation has, and nothing a surface draws (text or
 * a control) may reach into the bottom 48 px.
 */

const BAR = 48; // 3-button navigation, dp = CSS px
const STATUS = 24;

/**
 * What `root` draws in the bottom `BAR` px: its text and controls (scrollers scrolled to their
 * end; cut off by a scroller's edge counts as not drawn), as "tag 'text' bottom"
 */
async function underBar(page: Page, root: Locator): Promise<string[]> {
  // A sheet that opens half way runs on below the screen's edge until it's pulled up: whole
  if (await root.evaluate((el) => el.hasAttribute('data-half'))) {
    await root.evaluate((el) => el.dispatchEvent(new Event('sheetexpand')));
    await expect(root).not.toHaveAttribute('data-half');
  }
  await root.evaluate((el) => {
    for (const s of [el, ...el.querySelectorAll<HTMLElement>('*')])
      if (/auto|scroll/.test(getComputedStyle(s).overflowY) && s.scrollHeight > s.clientHeight)
        s.scrollTop = s.scrollHeight;
  });
  await settled(page);
  return root.evaluate((el, bar) => {
    const limit = innerHeight - bar;
    const finds: string[] = [];
    const controls = 'button,input,textarea,select,a[href],[role=button],[role=menuitem],svg';
    for (const e of [el, ...el.querySelectorAll<HTMLElement>('*')]) {
      if (e.closest('svg') && e.tagName.toLowerCase() !== 'svg') continue;
      const text = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
      if (!text && !e.matches(controls)) continue;
      if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      let { top, bottom } = e.getBoundingClientRect();
      if (bottom - top < 1) continue;
      // Clipped by the scrollers and boxes it's in, up to the surface itself
      for (let p = e.parentElement; p; p = p.parentElement) {
        if (getComputedStyle(p).overflowY !== 'visible') {
          const r = p.getBoundingClientRect();
          top = Math.max(top, r.top);
          bottom = Math.min(bottom, r.bottom);
        }
        if (p === el) break;
      }
      if (bottom - top >= 1 && bottom > limit + 0.5)
        finds.push(
          `${e.tagName.toLowerCase()} '${(e.textContent ?? '').trim().slice(0, 30)}' ${Math.round(bottom)}`,
        );
    }
    return finds;
  }, BAR);
}

async function phone(browser: import('@playwright/test').Browser, name: string) {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2.625,
    viewport: { width: 412, height: 915 },
  });
  const a = await ctx.newPage();
  await (
    await ctx.newCDPSession(a)
  ).send(
    'Emulation.setSafeAreaInsetsOverride' as never,
    { insets: { top: STATUS, bottom: BAR } } as never,
  );
  await setUp(a, `e2e-safe-bottom-${name}-${Date.now()}`, async (s) => {
    s.open(await s.list('Home', { tasks: ['Call the plumber'] }));
  });
  await touchAgain(a);
  // The page does get the insets
  expect(
    await a.evaluate(() => {
      const probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;height:env(safe-area-inset-bottom)';
      document.body.append(probe);
      const h = probe.getBoundingClientRect().height;
      probe.remove();
      return h;
    }),
  ).toBe(BAR);
  return a;
}

test("phones, 3-button navigation: the bar's Browse card stays above the buttons", async ({
  browser,
}) => {
  const a = await phone(browser, 'places');
  const places = await openNavMenu(a, 'places');
  await settled(a);
  expect(await underBar(a, places)).toEqual([]);
});

test('phones, 3-button navigation: the bottom bar stays above the buttons', async ({ browser }) => {
  const a = await phone(browser, 'bar');
  for (const id of ['fab-slot-0', 'fab-slot-1', 'fab-add', 'fab-go', 'fab-places']) {
    const box = (await a.getByTestId(id).boundingBox())!;
    expect(box.y + box.height, id).toBeLessThanOrEqual(a.viewportSize()!.height - BAR);
  }
});

/** Each phone sheet, opened the way a person does: its test id once it's up */
const sheets: Record<string, (a: Page) => Promise<void>> = {
  'list-sheet': async (a) => {
    await a.getByRole('button', { name: 'List menu' }).click();
  },
  'new-task-sheet': async (a) => {
    await a.getByRole('button', { name: 'Add a task' }).click();
  },
  // (The floating search, Search's field tapped)
  'fs-float': async (a) => {
    const go = await openNavMenu(a, 'go');
    await go.getByTestId('nav-search').click();
  },
  'task-sheet': async (a) => {
    await a.getByTestId('task-title').filter({ hasText: 'Call the plumber' }).click();
  },
  'list-editor': async (a) => {
    await a.getByRole('button', { name: 'List menu' }).click();
    await a.getByTestId('list-sheet-edit').click();
  },
  'habit-editor': async (a) => {
    await a.goto('/routines');
    await a.getByRole('navigation').getByRole('button', { name: 'New routine' }).click();
  },
  'habit-sheet': async (a) => {
    await sheets['habit-editor']!(a);
    const editor = a.getByTestId('habit-editor');
    await editor.getByLabel('Name').fill('Read');
    await editor.getByRole('button', { name: 'Create routine' }).click();
    await expect(editor).toHaveCount(0);
    await a.getByTestId('habit').filter({ hasText: 'Read' }).getByTestId('habit-name').click();
  },
  'habit-move': async (a) => {
    await sheets['habit-sheet']!(a);
    await a.getByTestId('habit-sheet').getByRole('button', { name: 'Routine menu' }).click();
    await a.getByTestId('habit-move-open').click();
  },
};

for (const [id, open] of Object.entries(sheets))
  test(`phones, 3-button navigation: ${id} keeps its content above the buttons`, async ({
    browser,
  }) => {
    const a = await phone(browser, id);
    await open(a);
    const sheet = a.getByTestId(id);
    await expect(sheet).toBeVisible();
    expect(await underBar(a, sheet)).toEqual([]);
  });
