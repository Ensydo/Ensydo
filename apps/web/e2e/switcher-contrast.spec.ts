import { expect, type Page } from '@playwright/test';
import {
  test,
  account,
  openNavMenu,
  phoneTool,
  setUp,
  settingsTab,
  settled,
  touchAgain,
} from './helpers';

/**
 * Switchers (segmented controls, the tool switcher): the chosen part stands out from its track in
 * dark as much as in light, on every surface it sits on and with every dark page colour
 * (wyFI8Gfl: in dark the chosen part was the page colour lightened, about the colour of a card,
 * so on a card it nearly vanished; 1.05:1 against the track). Light is the reference: its white
 * part reads, with a shadow that dark doesn't have.
 */
const measure = (page: Page) =>
  page.evaluate(() => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 1;
    const ctx = cv.getContext('2d', { willReadFrequently: true })!;
    // What an element's background looks like: every fill from the page down, painted in turn.
    const shown = (el: Element) => {
      const chain: string[] = [];
      for (let e: Element | null = el; e; e = e.parentElement)
        chain.unshift(getComputedStyle(e).backgroundColor);
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, 1, 1);
      for (const c of chain) {
        ctx.fillStyle = c;
        ctx.fillRect(0, 0, 1, 1);
      }
      return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    };
    const lum = (rgb: number[]) => {
      const [r, g, b] = rgb.map((v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ratio = (x: number[], y: number[]) => {
      const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p);
      return (hi! + 0.05) / (lo! + 0.05);
    };
    // (Not the desktop sidebar's tool switcher: see DESKTOP_TOOLS below. Browse's tools, drawn as
    // the bar's buttons: the current one's chip behind its icon, against what's around it.)
    const on = document.querySelectorAll<HTMLElement>(
      ':is(.segmented, [data-tool-track]):not([data-testid=sidebar-head] *) > :is([aria-checked="true"], [aria-selected="true"], [aria-current="page"]), [data-tool-chips] > [aria-current="page"] > [data-tool-chip]',
    );
    return [...on]
      .filter((el) => el.getBoundingClientRect().width > 0 && el.checkVisibility())
      .map((el, i) => {
        const group = el.closest('[data-tool-chips]') ?? el.parentElement!;
        return {
          id: `${i} ${group.getAttribute('aria-label') ?? el.textContent!.trim()}`,
          ratio: ratio(shown(el), shown(el.parentElement!)),
        };
      });
  });

/**
 * DESKTOP_TOOLS: the desktop sidebar's tool switcher is exempt from the fill's contrast. Its dark
 * chip and track are a chosen design (the chip the sheet's colour + 0.022, the track
 * 0.034 below it, ~1.1:1), and it doesn't rely on the fill to mark the current tool (wyFI8Gfl
 * was a fill that alone marked it, nearly gone in dark): only the current tool shows its name, and
 * its icon is in the brand's colour. That is what the last test checks, in light and dark.
 */
test(
  'switchers: the chosen part stands out in dark at least as in light, on any surface',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: 'light' });
    const a = await ctx.newPage();
    await setUp(a, `e2e-switcher-contrast-${Date.now()}`);
    // A switcher on the page (the sidebar's tools) and on cards in a dialog (the import's lists).
    await account(a, 'Settings');
    await settingsTab(a, 'Import');
    await a.getByTestId('import-source-ticktick').click();
    await a.getByTestId('import-file').setInputFiles({
      name: 'backup.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        [
          '"Date: 2026-11-18+0000"',
          '"Folder Name","List Name","Title","Kind","Tags","Content","Is Check list","Start Date","Due Date","Reminder","Repeat","Priority","Status","Created Time","Completed Time","Order","Timezone","Is All Day","Is Floating","Column Name","Column Order","View Mode","taskId","parentId"',
          '"","Inbox","Milk","TEXT","","","N","","","","","0","0","","","1","UTC","false","false","","","list","t1",""',
        ].join('\n'),
      ),
    });
    await expect(a.getByTestId('import-list')).toHaveCount(1);
    await a.evaluate(() => document.fonts.ready);
    // The account menu Settings came from gone (its theme switcher counted while it faded out,
    // then not in dark, in one run), and nothing moving.
    await expect(a.getByTestId('account-theme')).toHaveCount(0);
    await settled(a);

    const light = await measure(a);
    // The import's two switchers, at least
    expect(light.length).toBeGreaterThanOrEqual(2);
    await a.emulateMedia({ colorScheme: 'dark' });
    await expect(a.locator('html')).toHaveClass(/\bdark\b/);
    for (const bg of ['graphite', 'charcoal', 'ash']) {
      await a.evaluate((v) => (document.documentElement.dataset.darkBg = v), bg);
      const dark = await measure(a);
      expect(dark.map((d) => d.id)).toEqual(light.map((l) => l.id));
      for (const [i, d] of dark.entries())
        expect(d.ratio, `${d.id} on ${bg} vs light`).toBeGreaterThanOrEqual(light[i]!.ratio);
    }
    await ctx.close();
  },
);

test(
  'phone: Browse’s tool switcher stands out in dark at least as in light',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      colorScheme: 'light',
      hasTouch: true,
      isMobile: true,
      viewport: { width: 390, height: 800 },
    });
    const a = await ctx.newPage();
    await setUp(a, `e2e-switcher-contrast-p-${Date.now()}`);
    await touchAgain(a);
    // (In Calendar: its cell in Browse's row is the current one)
    await phoneTool(a, 'calendar');
    await openNavMenu(a, 'places');
    await settled(a);
    const light = (await measure(a)).filter((m) => m.id.includes('Tools'));
    expect(light).toHaveLength(1);
    await a.emulateMedia({ colorScheme: 'dark' });
    await expect(a.locator('html')).toHaveClass(/\bdark\b/);
    for (const bg of ['graphite', 'charcoal', 'ash']) {
      await a.evaluate((v) => (document.documentElement.dataset.darkBg = v), bg);
      const dark = (await measure(a)).filter((m) => m.id.includes('Tools'));
      expect(dark[0]!.ratio, `Tools on ${bg} vs light`).toBeGreaterThanOrEqual(light[0]!.ratio);
    }
    await ctx.close();
  },
);

test(
  'desktop: the tool switcher marks the current tool by its name and colour, light and dark (DESKTOP_TOOLS)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: 'light' });
    const a = await ctx.newPage();
    await setUp(a, `e2e-switcher-tools-${Date.now()}`);
    const tools = a.getByTestId('sidebar-head').getByTestId('tools');
    const look = () =>
      tools.evaluate((nav) =>
        [...nav.querySelectorAll<HTMLElement>('[data-tool-link]')].map((el) => ({
          on: el.getAttribute('aria-current') === 'page',
          label: !!el.querySelector('[data-tool-label]')?.checkVisibility(),
          icon: getComputedStyle(el.querySelector('[data-tool-icon]')!).color,
        })),
      );
    for (const scheme of ['light', 'dark'] as const) {
      await a.emulateMedia({ colorScheme: scheme });
      await expect
        .poll(() => a.evaluate(() => document.documentElement.classList.contains('dark')))
        .toBe(scheme === 'dark');
      const all = await look();
      expect(all.filter((t) => t.on)).toHaveLength(1);
      // Only the current one is named; its icon unlike the others'
      for (const t of all) expect(t.label, scheme).toBe(t.on);
      const current = all.find((t) => t.on)!;
      for (const t of all.filter((t) => !t.on)) expect(t.icon, scheme).not.toBe(current.icon);
    }
    await ctx.close();
  },
);
