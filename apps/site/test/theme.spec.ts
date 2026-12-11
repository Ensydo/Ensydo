// The theme switch (j8JXLllu): follows the system until switched; a sun/moon button in the header
// on wide screens (Kr5QUhNs), Light/Dark at the end of the phone menu on phones. And the phone frame's gesture pill.
// On the built site at desktop and phone widths (playwright.config.ts).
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

const wide = (page: Page) => (page.viewportSize()?.width ?? 1280) > 720;
type Name = 'Light' | 'Dark';
const stored = (page: Page) => page.evaluate(() => localStorage.getItem('starlight-theme') || '');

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

/** Which theme the hero's phone shot shows (its file names carry the theme) */
const heroShot = (page: Page) =>
  page
    .locator('.hero-phone img')
    .evaluate((img: HTMLImageElement) =>
      img.complete && img.currentSrc ? (img.currentSrc.includes('.dark.') ? 'dark' : 'light') : '',
    );

for (const system of ['light', 'dark'] as const) {
  const own: Name = system === 'light' ? 'Light' : 'Dark';
  const other: Name = system === 'light' ? 'Dark' : 'Light';
  test(`${system} system: the switch picks ${other}, it holds on reload and in the docs, switching back follows the system again`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: system });
    await page.goto('/');
    // Unintrusive: on wide screens an icon in the bar, next to the language's.
    if (wide(page)) {
      const icon = (await page.locator('header .theme-toggle').boundingBox())!;
      expect(icon.height).toBeLessThanOrEqual(40);
      expect(icon.width).toBeLessThanOrEqual(40);
    }
    expect(isDark(await bodyBg(page))).toBe(system === 'dark');
    await expect.poll(() => heroShot(page)).toBe(system);
    await expectShown(page, own);

    await switchTo(page, other);
    await expectShown(page, other);
    const want = other === 'Dark' ? isDark : isLight;
    expect(want(await bodyBg(page)), 'page colours').toBe(true);
    // The screenshots and the phone's bar follow the pick.
    await expect.poll(() => heroShot(page)).toBe(other.toLowerCase());
    const bar = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')]
        .filter((m) => matchMedia(m.media).matches)
        .map((m) => m.content),
    );
    expect(bar).toEqual([other === 'Dark' ? '#111114' : '#fcfcfd']);

    // Kept for later visits: before the first paint after a reload, and on another page.
    await page.reload();
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(
      other.toLowerCase(),
    );
    await expectShown(page, other);
    await page.goto('/download/');
    expect(want(await bodyBg(page)), 'download page').toBe(true);
    // The docs (Starlight) share the choice.
    await page.goto('/docs/self-hosting/quick-start/');
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(
      other.toLowerCase(),
    );

    // Switching back to the system's theme forgets the pick: the page follows the system again.
    await page.goto('/');
    await switchTo(page, own);
    expect(isDark(await bodyBg(page))).toBe(system === 'dark');
    await expect.poll(() => heroShot(page)).toBe(system);
    expect(await stored(page)).toBe('');
    await page.emulateMedia({ colorScheme: other === 'Dark' ? 'dark' : 'light' });
    await expect.poll(async () => isDark(await bodyBg(page))).toBe(other === 'Dark');
  });
}

test('the switch works with the keyboard', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard: the desktop is enough');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.locator('header .theme-toggle').focus();
  await page.keyboard.press('Enter');
  await expectShown(page, 'Dark');
  expect(isDark(await bodyBg(page))).toBe(true);
  await expect(page.locator('header .theme-toggle')).toBeFocused();
  await page.keyboard.press('Space');
  await expectShown(page, 'Light');
});

// Android's gesture pill over the phone shots' bottom edge: centred, near the bottom, half
// see-through, and visible against the shot in both themes.
for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme}: every phone frame has the gesture pill`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/');
    const frames = page.locator('.frame.phone');
    const n = await frames.count();
    expect(n).toBeGreaterThan(1);
    for (let i = 0; i < n; i++) {
      const frame = frames.nth(i);
      await frame.scrollIntoViewIfNeeded();
      const pill = frame.locator('.pill');
      await expect(pill).toHaveCount(1);
      const f = (await frame.boundingBox())!;
      const p = (await pill.boundingBox())!;
      const screen = f.width - 20; // the 10 px bezel on each side
      expect(Math.abs(p.x + p.width / 2 - (f.x + f.width / 2)), 'centred').toBeLessThanOrEqual(1);
      expect(p.width / screen).toBeGreaterThan(0.2);
      expect(p.width / screen).toBeLessThan(0.36);
      expect(p.height).toBeGreaterThan(2);
      expect(p.height).toBeLessThan(8);
      const gap = f.y + f.height - 10 - (p.y + p.height);
      expect(gap, 'above the bottom edge').toBeGreaterThan(2);
      expect(gap).toBeLessThan(screen * 0.05);
      const alpha = await pill.evaluate((el) => {
        const g = document.createElement('canvas').getContext('2d')!;
        g.fillStyle = getComputedStyle(el).backgroundColor;
        g.fillRect(0, 0, 1, 1);
        return g.getImageData(0, 0, 1, 1).data[3]! / 255;
      });
      expect(alpha, 'half see-through').toBeGreaterThan(0.25);
      expect(alpha).toBeLessThan(0.75);

      // Drawn: its middle differs from the shot just below it (above it sits the app's add
      // button), towards the page's ink.
      await expect
        .poll(() => frame.locator('img').evaluate((img: HTMLImageElement) => img.complete))
        .toBe(true);
      const shot = await page.screenshot({
        clip: { x: p.x, y: p.y, width: p.width, height: p.height + 4 },
      });
      const [below, on] = await page.evaluate(
        async ([b64, h]) => {
          const img = new Image();
          img.src = `data:image/png;base64,${b64}`;
          await img.decode();
          const g = document.createElement('canvas').getContext('2d')!;
          g.canvas.width = img.width;
          g.canvas.height = img.height;
          g.drawImage(img, 0, 0);
          const at = (y: number) =>
            Array.from(g.getImageData(img.width >> 1, y, 1, 1).data.slice(0, 3));
          // The clip is the pill, then 4 px of shot (in device pixels).
          const scale = img.height / (h + 4);
          return [at(Math.round((h + 3) * scale)), at(Math.round((h / 2) * scale))];
        },
        [shot.toString('base64'), p.height] as const,
      );
      const lum = (c: number[]) => c[0]! + c[1]! + c[2]!;
      const contrast = scheme === 'light' ? lum(below!) - lum(on!) : lum(on!) - lum(below!);
      expect(contrast, `pill ${on} vs shot ${below}`).toBeGreaterThan(90);
    }
  });
}
