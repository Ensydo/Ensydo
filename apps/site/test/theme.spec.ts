// Light and dark (lib/scheme.ts, user 2026-12-11): the marketing pages are light only, whatever the
// system or a pick says, with no theme switch. The developer pages (guide, docs) keep the switch
// (j8JXLllu): they follow the system until switched, a sun/moon button in the header on wide screens
// (Kr5QUhNs), Light/Dark at the end of the phone menu on phones, Starlight's own menu in the docs,
// one pick for all of them. And the phone frame's body. On the built site at desktop and phone
// widths (playwright.config.ts).
import { expect, test, type Page } from '@playwright/test';

/** A CSS colour as sRGB bytes (computed colours may be oklch) */
async function rgb(page: Page, css: string): Promise<number[]> {
  return page.evaluate((c) => {
    const g = document.createElement('canvas').getContext('2d')!;
    g.fillStyle = c;
    g.fillRect(0, 0, 1, 1);
    return Array.from(g.getImageData(0, 0, 1, 1).data.slice(0, 3));
  }, css);
}

const bodyBg = async (page: Page) =>
  rgb(page, await page.evaluate(() => getComputedStyle(document.body).backgroundColor));
const isDark = (c: number[]) => Math.max(...c) < 60;
const isLight = (c: number[]) => Math.min(...c) > 200;

/** Which theme a screenshot shows (its file names carry the theme) */
const shotTheme = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((img: HTMLImageElement) =>
      img.complete && img.currentSrc ? (img.currentSrc.includes('.dark.') ? 'dark' : 'light') : '',
    );

const wide = (page: Page) => (page.viewportSize()?.width ?? 1280) > 720;
type Name = 'Light' | 'Dark';
const stored = (page: Page) => page.evaluate(() => localStorage.getItem('starlight-theme') || '');
const shown = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme);
const GUIDE = '/guide/today/';
const guideShot = (page: Page) => shotTheme(page, '.shot .frame img');

/** No theme switch: not in the header, not in the phone menu */
async function expectNoSwitch(page: Page) {
  await expect(page.locator('.theme-toggle, .set.theme')).toHaveCount(0);
}

/** Switches to `name`: the header's sun/moon button on wide screens, the phone menu on phones */
async function switchTo(page: Page, name: Name) {
  if (wide(page)) {
    await expect(page.locator('header .theme-toggle')).toHaveAttribute(
      'aria-label',
      `Switch to ${name.toLowerCase()} theme`,
    );
    await page.locator('header .theme-toggle').click();
    return;
  }
  const menu = page.locator('header .menu');
  if (!(await menu.evaluate((d: HTMLDetailsElement) => d.open)))
    await menu.locator('summary').click();
  await expect(menu.locator('.set.theme')).toBeVisible();
  await menu.locator(`.set.theme label[title=${name}]`).click();
}

/** The switch shows `name` as the theme on screen */
async function expectShown(page: Page, name: Name) {
  if (wide(page)) {
    // The icon is the theme on screen; the label names the other one.
    await expect(page.locator(`header .theme-toggle .show-${name.toLowerCase()}`)).toBeVisible();
    const other = name === 'Dark' ? 'light' : 'dark';
    await expect(page.locator(`header .theme-toggle .show-${other}`)).toBeHidden();
    await expect(page.locator('header .theme-toggle')).toHaveAttribute(
      'aria-label',
      `Switch to ${other} theme`,
    );
  } else {
    const menu = page.locator('header .menu');
    if (!(await menu.evaluate((d: HTMLDetailsElement) => d.open)))
      await menu.locator('summary').click();
    await expect(menu.locator('.set.theme').getByRole('radio', { name })).toBeChecked();
  }
}

test('the marketing pages stay light when the system is dark, or the guide is switched to dark', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const pick of ['', 'dark']) {
    await page.addInitScript((t) => localStorage.setItem('starlight-theme', t), pick);
    for (const path of ['/', '/features/', '/download/', '/privacy/', '/de/']) {
      await page.goto(path);
      expect(await shown(page), path).toBe('light');
      expect(isLight(await bodyBg(page)), `${path}: page colours`).toBe(true);
      // Form controls and scrollbars too
      expect(
        await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme),
        path,
      ).toBe('light');
      await expectNoSwitch(page);
    }
  }
  // The screenshots are light, and so is the phone's bar.
  await page.goto('/features/');
  await expect.poll(() => shotTheme(page, '.frame img')).toBe('light');
  const bar = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')]
      .filter((m) => !m.media || matchMedia(m.media).matches)
      .map((m) => m.content),
  );
  expect(bar).toEqual(['#fcfcfd']);
});

for (const system of ['light', 'dark'] as const) {
  const own: Name = system === 'light' ? 'Light' : 'Dark';
  const other: Name = system === 'light' ? 'Dark' : 'Light';
  test(`${system} system: the guide and the docs follow it until switched to ${other}; the pick holds on reload and in the docs, switching back follows the system again`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: system });
    await page.goto(GUIDE);
    // Unintrusive: on wide screens an icon in the bar, next to the language's.
    if (wide(page)) {
      const icon = (await page.locator('header .theme-toggle').boundingBox())!;
      expect(icon.height).toBeLessThanOrEqual(40);
      expect(icon.width).toBeLessThanOrEqual(40);
    }
    expect(isDark(await bodyBg(page))).toBe(system === 'dark');
    await expect.poll(() => guideShot(page)).toBe(system);
    await expectShown(page, own);
    await page.goto('/docs/self-hosting/quick-start/');
    expect(await shown(page)).toBe(system);

    await page.goto(GUIDE);
    await switchTo(page, other);
    await expectShown(page, other);
    const want = other === 'Dark' ? isDark : isLight;
    expect(want(await bodyBg(page)), 'page colours').toBe(true);
    // The screenshots and the phone's bar follow the pick.
    await expect.poll(() => guideShot(page)).toBe(other.toLowerCase());
    const bar = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')]
        .filter((m) => matchMedia(m.media).matches)
        .map((m) => m.content),
    );
    expect(bar).toEqual([other === 'Dark' ? '#111114' : '#fcfcfd']);

    // Kept for later visits: before the first paint after a reload, and in the docs (Starlight
    // keeps its theme under the same key).
    await page.reload();
    expect(await shown(page)).toBe(other.toLowerCase());
    await expectShown(page, other);
    await page.goto('/docs/self-hosting/quick-start/');
    expect(await shown(page)).toBe(other.toLowerCase());

    // Switching back to the system's theme forgets the pick: the page follows the system again.
    await page.goto(GUIDE);
    await switchTo(page, own);
    expect(isDark(await bodyBg(page))).toBe(system === 'dark');
    await expect.poll(() => guideShot(page)).toBe(system);
    expect(await stored(page)).toBe('');
    await page.emulateMedia({ colorScheme: other === 'Dark' ? 'dark' : 'light' });
    await expect.poll(async () => isDark(await bodyBg(page))).toBe(other === 'Dark');
  });
}

test('the switch works with the keyboard', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard: the desktop is enough');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(GUIDE);
  await page.locator('header .theme-toggle').focus();
  await page.keyboard.press('Enter');
  await expectShown(page, 'Dark');
  expect(isDark(await bodyBg(page))).toBe(true);
  await expect(page.locator('header .theme-toggle')).toBeFocused();
  await page.keyboard.press('Space');
  await expectShown(page, 'Light');
});

// The phone frames (round 4): a thin body, a very light grey in light mode and dark in dark mode, no status bar
// and no gesture pill over the screen, the screen's corners concentric with the body's.
for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme} system: every phone frame is a thin body without bars`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    // The features page shows phone shots, the home page's hero draws its live phone (both light
    // only); the guide's follows the system
    for (const path of ['/features/', '/', '/guide/today/']) {
      const dark = scheme === 'dark' && path.startsWith('/guide');
      await page.goto(path);
      const frames = page.locator('.frame.phone, .live');
      const n = await frames.count();
      expect(n, path).toBeGreaterThan(0);
      for (let i = 0; i < n; i++) {
        const frame = frames.nth(i);
        await frame.scrollIntoViewIfNeeded();
        const f = await frame.evaluate((el) => {
          const cs = getComputedStyle(el);
          const screen = el.querySelector('.screen')!;
          const bars = [...el.querySelectorAll('.status, .pill')].filter(
            (b) => getComputedStyle(b).display !== 'none' && b.getBoundingClientRect().height > 0,
          ).length;
          return {
            bezel: parseFloat(cs.borderTopWidth),
            outer: parseFloat(cs.borderTopLeftRadius),
            inner: parseFloat(getComputedStyle(screen).borderTopLeftRadius),
            body: cs.borderTopColor,
            bars,
          };
        });
        expect(f.bars, `${path} frame ${i}: no status bar or gesture pill`).toBe(0);
        expect(f.bezel, 'thin').toBeGreaterThan(2);
        expect(f.bezel, 'thin').toBeLessThanOrEqual(6);
        expect(Math.abs(f.outer - f.bezel - f.inner), 'concentric corners').toBeLessThanOrEqual(1);
        const body = await rgb(page, f.body);
        expect(dark ? isDark(body) : isLight(body), `${path} body ${body}`).toBe(true);
      }
    }
  });
}
