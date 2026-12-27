import { expect, type Browser, type Page } from '@playwright/test';
import { localDay, setUp, test, touchAgain } from './helpers';

// Large fonts on phones (sxMMh4jY). Android's Font size reaches the app's WebView as text zoom:
// every font size shows f times larger. app.html measures f into <html data-font-scale>; controls'
// labels (the bar, buttons, tabs, the header's title) then grow at most 1.3×, content
// fully. Desktop Chromium has no text zoom, so these set f by hand and check what the page draws
// for it: a label at 1.3 / f of its size (× f under zoom: 1.3×), content as it is (× f: f×). The
// real WebView: apps/android/test/large-fonts.ts.
//
// Where even capped names don't fit (Display size and Font size both large, a narrow page), the
// bar shows only its icons, the open tab keeping its name.

const phone = async (browser: Browser, width = 390, scale?: number) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width, height: 760 },
  });
  if (scale)
    // (As app.html would: the init script can run before <html> is there.)
    await ctx.addInitScript((f) => {
      const set = () => {
        const html = document.documentElement;
        if (!html) return false;
        html.style.setProperty('--font-scale', String(f));
        html.dataset.fontScale = String(f);
        return true;
      };
      if (set()) return;
      const watch = new MutationObserver(() => set() && watch.disconnect());
      watch.observe(document, { childList: true });
    }, scale);
  return ctx.newPage();
};
const user = (name: string) =>
  `e2e-fonts-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
const fontPx = (page: Page, selector: string) =>
  page
    .locator(selector)
    .filter({ visible: true })
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

test(
  'phone: with a big font size, control labels grow at most 1.3× and content all the way',
  { tag: '@visual' },
  async ({ browser }) => {
    const sizes = async (scale?: number) => {
      const a = await phone(browser, 390, scale);
      await setUp(a, user(`k${scale ?? 1}`), async (s) =>
        s.open(await s.list('Work', { tasks: [{ title: 'Write the report' }] })),
      );
      await expect(a.getByTestId('task').first()).toBeVisible();
      const got = {
        bar: await fontPx(a, '.pill-label'),
        title: await fontPx(a, 'main header h1[data-page-title]'),
        task: await fontPx(a, '[data-testid=task] [data-testid=task-title]'),
        // A button's label and a segmented control's (kit.css's own segment rule, plain CSS)
        ...(await a.evaluate(() => {
          const host = document.createElement('div');
          host.innerHTML =
            '<button data-slot="button" class="text-sm">Save</button><div class="segmented"><button class="segment">Day</button></div>';
          document.body.append(host);
          const px = (s: string) => parseFloat(getComputedStyle(host.querySelector(s)!).fontSize);
          const got = { button: px('[data-slot=button]'), segment: px('.segment') };
          host.remove();
          return got;
        })),
      };
      await a.context().close();
      return got;
    };
    const normal = await sizes();
    // 1.2×: under the cap, everything as at 1× (the zoom alone grows it).
    expect(await sizes(1.2)).toEqual(normal);
    // 2×: the labels at 0.65 of their size (shown 1.3× under the zoom), the task's title as it is.
    const big = await sizes(2);
    expect(big.bar).toBeCloseTo(normal.bar * 0.65, 1);
    expect(big.title).toBeCloseTo(normal.title * 0.65, 1);
    expect(big.button).toBeCloseTo(normal.button * 0.65, 1);
    expect(big.segment).toBeCloseTo(normal.segment * 0.65, 1);
    expect(big.task).toBe(normal.task);
  },
);

test(
  "phone: a heading's icons grow with its text (UDPRrLfh)",
  { tag: '@visual' },
  async ({ browser }) => {
    const widths = async (scale?: number) => {
      const a = await phone(browser, 390, scale);
      await setUp(a, user(`h${scale ?? 1}`), (s) =>
        s.tasks(s.inbox, [{ title: 'Call back', start: { date: localDay(0), time: null } }]),
      );
      // Today grouped by list (its default is by date: JYUtw1eS)
      await a.evaluate(() =>
        localStorage.setItem(
          'ensydo:view-config',
          JSON.stringify({ today: { group: 'list', v: 2 } }),
        ),
      );
      await a.goto('/today');
      // Today's groups by list: the Inbox's icon before its name, › at the end
      // (the desktop's fold arrow is there too, hidden)
      const icons = a
        .locator('main [data-section-heading]', { hasText: 'Inbox' })
        .locator('svg')
        .filter({ visible: true });
      await expect(icons).toHaveCount(2);
      const got = await icons.evaluateAll((els) =>
        els.map((el) => el.getBoundingClientRect().width),
      );
      await a.context().close();
      return got;
    };
    const [icon, mark] = await widths();
    const big = await widths(1.5);
    expect(big[0]).toBeCloseTo(icon! * 1.5, 1);
    expect(big[1]).toBeCloseTo(mark! * 1.5, 1);
  },
);

test(
  "phone: bar names that don't fit leave only the icons, the open tab keeping its name",
  { tag: '@visual' },
  async ({ browser }) => {
    const a = await phone(browser, 320);
    // (The Inbox: a place in the bar, so it has an open tab)
    await setUp(a, user('bar'));
    await touchAgain(a);
    const row = a.locator('.pill-row');
    const labels = row.locator('.pill-side .pill-label');
    await expect(row.locator('.pill-here .pill-label')).toBeVisible();
    await expect(row).not.toHaveAttribute('data-icons-only');

    // Names as big as capped ones at Display size Largest and Font size 2× (~14 px on a ~260 px bar)
    await a.evaluate(() => document.documentElement.style.setProperty('--pill-label', '17px'));
    await expect(row).toHaveAttribute('data-icons-only', '');
    const shown = await labels.evaluateAll((els) =>
      els
        .filter((el) => (el.parentElement as HTMLElement).offsetParent)
        .map((el) => ({
          here: el.parentElement!.classList.contains('pill-here'),
          seen: getComputedStyle(el).visibility !== 'hidden',
          text: el.textContent!.trim(),
          left: el.getBoundingClientRect().left,
          right: el.getBoundingClientRect().left + el.scrollWidth,
        })),
    );
    const here = shown.filter((l) => l.here);
    expect(here).toHaveLength(1);
    expect(shown.filter((l) => l.seen)).toEqual(here.map((l) => ({ ...l, seen: true })));
    // The open tab's name whole, on the screen.
    expect(here[0]!.left).toBeGreaterThanOrEqual(0);
    expect(here[0]!.right).toBeLessThanOrEqual(320);

    // Room again: the names come back.
    await a.evaluate(() => document.documentElement.style.removeProperty('--pill-label'));
    await expect(row).not.toHaveAttribute('data-icons-only');
    await a.context().close();
  },
);

// (gJnCcgLc: scrolled into a section, the pill showed the section instead of the list's title
// when the two didn't fit together. The bar's quick switcher jumps between sections now.)
test("phone: scrolled into a section, the header's pill shows the list's title, never the section", async ({
  browser,
}) => {
  const run = async (name: string, section: string) => {
    const a = await phone(browser, 320);
    await setUp(a, user('pill'), async (s) =>
      s.open(
        await s.list(name, {
          sections: ['Start', section],
          tasks: ['Start', section].flatMap((sec) =>
            Array.from({ length: 12 }, (_, n) => ({ title: `Task ${n + 1}`, section: sec })),
          ),
        }),
      ),
    );
    await touchAgain(a);
    await expect(a.getByTestId('task').first()).toBeVisible();
    const list = a.locator('main .overflow-y-auto').filter({ has: a.getByTestId('task').first() });
    await list.evaluate((el) => el.scrollBy(0, 1200));
    // (The scroll handled: the list has stopped and two frames are drawn after it, by when the
    // old header named the section.)
    let last = -1;
    await expect
      .poll(async () => {
        const now = await list.evaluate((el) => el.scrollTop);
        const still = now === last;
        last = now;
        return still;
      })
      .toBe(true);
    await a.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))),
    );
    const header = a.locator('main header');
    const title = header.locator('h1[data-page-title]');
    await expect(title).toHaveText(name);
    const got = {
      titleShown: await title.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 1 && getComputedStyle(el).visibility !== 'hidden';
      }),
      section: await header.getByTestId('header-section').count(),
      // (In the pill's title row: the row under it names the section on purpose, 3KkysFsI.)
      sectionText: await header.evaluate((h, s) => {
        const c = h.cloneNode(true) as HTMLElement;
        c.querySelector('[data-islands-section]')?.remove();
        return (c.textContent ?? '').includes(s);
      }, section),
    };
    await a.context().close();
    return got;
  };
  const shown = { titleShown: true, section: 0, sectionText: false };
  expect(await run('Work', 'Later')).toEqual(shown);
  // (Long ones used to leave only the section.)
  expect(await run('Quarterly planning with the whole team', 'Waiting for others')).toEqual(shown);
});

test(
  "phone: a setting's value that doesn't fit beside its label goes under it, whole",
  { tag: '@visual' },
  async ({ browser }) => {
    const a = await phone(browser, 320);
    await setUp(a, user('settings'));
    await touchAgain(a);
    await a.getByTestId('fab-places').tap();
    await a.getByTestId('sidebar-account').filter({ visible: true }).first().tap();
    await a.getByTestId('open-settings').tap();
    await a.getByRole('tab', { name: 'Language & region' }).tap();
    const value = a.getByLabel('Time format');
    // (The label's 10 letters' widths beside "Automatic (24-hour)" don't fit 320 px: it wraps.)
    await expect(value).toContainText(/^Automatic \(/);
    const fit = await value.evaluate((el) => {
      const label = el.parentElement!.querySelector('label')!.getBoundingClientRect();
      const text = el.querySelector('span')!;
      return {
        under: el.getBoundingClientRect().top >= label.bottom - 1,
        whole: text.scrollWidth <= text.clientWidth,
      };
    });
    expect(fit).toEqual({ under: true, whole: true });
    await a.context().close();
  },
);
