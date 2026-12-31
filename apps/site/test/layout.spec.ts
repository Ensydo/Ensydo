// Layout promises of the marketing pages, checked on the built site at desktop
// and phone widths (playwright.config.ts): the download page puts this device first, the two privacy
// cards on the home page share one height side by side, and no page scrolls sideways.
import { expect, test, type Page } from '@playwright/test';

/** Heights of the elements matching `selector`, in page order. */
async function heights(page: Page, selector: string): Promise<number[]> {
  return page
    .locator(selector)
    .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height * 10) / 10));
}

function expectEqual(values: number[], what: string) {
  expect(values.length, `${what}: how many`).toBeGreaterThan(1);
  const spread = Math.max(...values) - Math.min(...values);
  expect(spread, `${what}: heights ${values.join(', ')}`).toBeLessThanOrEqual(1);
}

async function expectNoSideScroll(page: Page) {
  const { scroll, width } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: document.documentElement.clientWidth,
  }));
  expect(scroll, 'page wider than the viewport').toBeLessThanOrEqual(width);
}

test("download: this device's platform comes first, its steps open", async ({ page }, info) => {
  await page.goto('/download/');
  await page.waitForLoadState('load');
  // Desktop Chrome's user agent is Windows', the phones' Android's.
  const id = info.project.name === 'desktop' ? 'windows' : 'android';
  await expect(page.locator('.row.picked')).toHaveCount(1);
  await expect(page.locator('.rows').first().locator('.row').first()).toHaveId(id);
  await expect(page.locator(`#${id} .how`)).toHaveAttribute('open', '');
  await expectNoSideScroll(page);
});

for (const path of ['/', '/de/'])
  test(`${path}: the privacy cards share one height side by side, their own stacked`, async ({
    page,
  }) => {
    await page.goto(path);
    await page.waitForLoadState('load');
    const cards = page.locator('#privacy .split > div');
    if (page.viewportSize()!.width > 760)
      expectEqual(await heights(page, '#privacy .split > div'), 'encrypted / server knows cards');
    else {
      // Stacked, a card ends with its list: no more room under it than beside it
      const spare = await cards.evaluateAll((els) =>
        els.map((el) => {
          const list = el.querySelector('ul')!.getBoundingClientRect();
          return (
            el.getBoundingClientRect().bottom -
            list.bottom -
            parseFloat(getComputedStyle(el).paddingBottom)
          );
        }),
      );
      for (const s of spare) expect(s, `spare room: ${spare.join(', ')}`).toBeLessThanOrEqual(1);
    }
    await expectNoSideScroll(page);
  });

// German words run longer (Ende-zu-Ende-verschlüsselt): the German pages too.
for (const path of [
  '/features/',
  '/guide/today/',
  '/guide/backup/',
  '/docs/self-hosting/quick-start/',
  '/docs/cli/commands/',
  '/docs/cli/mcp/',
  '/docs/changelog/',
  '/de/features/',
  '/de/download/',
  '/de/guide/',
  '/de/guide/today/',
  '/de/guide/import-todoist/',
  '/de/guide/sync/',
  '/de/guide/backup/',
]) {
  test(`${path} doesn't scroll sideways`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState('load');
    await expectNoSideScroll(page);
  });
}

// A phone's status bar takes the page's theme-color: it must be the page's own background, in both
// themes (tT9Stil8: in dark mode the bar was a lighter grey than the page under it).
for (const scheme of ['light', 'dark'] as const) {
  for (const path of ['/', '/features/', '/download/', '/guide/today/']) {
    test(`${path} ${scheme}: the theme-color is the page's background`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(path);
      const { theme, bg } = await page.evaluate(() => {
        // As sRGB bytes: the computed colour may be oklch.
        const bytes = (css: string) => {
          const g = document.createElement('canvas').getContext('2d')!;
          g.fillStyle = css;
          g.fillRect(0, 0, 1, 1);
          return Array.from(g.getImageData(0, 0, 1, 1).data.slice(0, 3));
        };
        const meta = [...document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')].find(
          (m) => !m.media || matchMedia(m.media).matches,
        );
        return {
          theme: meta ? bytes(meta.content) : null,
          bg: bytes(getComputedStyle(document.body).backgroundColor),
        };
      });
      expect(theme, 'a theme-color for this scheme').not.toBeNull();
      const off = Math.max(...theme!.map((v, i) => Math.abs(v - bg[i]!)));
      expect(off, `theme-color ${theme!.join(',')} vs page ${bg.join(',')}`).toBeLessThanOrEqual(1);
    });
  }
}

// The desktop apps (vW2Kp4Zq): a Windows and a Linux row, each downloading from the server's
// stable link to the newest build.
test('the download page offers the Windows and Linux apps', async ({ page }) => {
  await page.goto('/download/');
  for (const [id, title, label] of [
    ['windows', 'Windows', 'Download installer'],
    ['linux', 'Linux', 'Download Flatpak'],
  ] as const) {
    const card = page.locator(`#${id}`);
    await expect(card.getByRole('heading', { name: title })).toBeVisible();
    const button = card.getByRole('link', { name: label });
    await expect(button).toHaveAttribute('href', `https://app.ensydo.com/api/app/latest/${id}`);
    await expect(button).toHaveAttribute('download', '');
  }
  await expect(page.locator('#linux pre')).toContainText('flatpak install --user ensydo.flatpak');
});

test('the guide start page lists the topics, imports apart', async ({ page }) => {
  await page.goto('/guide/');
  await expect(page.getByRole('link', { name: /^Today and your dates/ })).toHaveAttribute(
    'href',
    '/guide/today/',
  );
  await expect(page.getByRole('heading', { name: 'Moving in' })).toBeVisible();
  // Sync and backups under their own heading, the "Learn more" of the app's encryption among them
  const data = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Your data and account' }),
  });
  await expect(data.getByRole('link', { name: /^Sync and encryption/ })).toHaveAttribute(
    'href',
    '/guide/sync/',
  );
  await expect(data.getByRole('link', { name: /^Backup, export and restore/ })).toBeVisible();
  await expectNoSideScroll(page);
});

// The bar (Kr5QUhNs): Features, Pricing, Download and a Resources menu with Privacy, Guide and Docs;
// the GitHub link is its mark (and stars), never the word.
test('the header: Resources holds Privacy, Guide and Docs; GitHub without its name', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'the bar is for wide screens; phones have the menu');
  await page.goto('/');
  await expect(page.locator('header .links > a')).toHaveText(['Features', 'Pricing', 'Download']);
  await page.locator('header .drop.resources summary').click();
  const items = page.locator('header .drop.resources .pop a strong');
  await expect(items).toHaveText(['Privacy', 'Guide', 'Docs']);
  await items.filter({ hasText: 'Guide' }).click();
  await expect(page).toHaveURL(/\/guide\/$/);
  await expect(page.locator('header .gh-wide')).not.toContainText('GitHub');
});

// The watch app (vTW76e9v): its own row on the download page, after Android, with the server's
// stable link to the newest watch APK once a release has one (`wear` in /api/app/latest), else a
// "coming" line in the button's place. The home page shows a small watch leading to that row.
for (const path of ['/download/', '/de/download/'])
  test(`${path}: Wear OS has its own row after Android`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState('load');
    const ids = await page
      .locator('.rows')
      .first()
      .locator('.row')
      .evaluateAll((r) => r.map((e) => e.id));
    expect(ids.indexOf('wear'), ids.join(', ')).toBe(ids.indexOf('android') + 1);
    const row = page.locator('#wear');
    await expect(row.getByRole('heading', { name: 'Wear OS' })).toBeVisible();
    await expect(row.getByTestId('watch')).toHaveCount(0);
    const button = row.locator('a.get');
    if (await button.count()) {
      await expect(button).toHaveAttribute('href', 'https://app.ensydo.com/api/app/latest/wear');
      await expect(button).toHaveAttribute('download', '');
      await expect(row.locator('.meta')).toContainText(/\d+ MB/);
    } else {
      await expect(row.locator('.soon')).toBeVisible();
    }
    await expectNoSideScroll(page);
  });

for (const path of ['/', '/de/'])
  test(`${path}: the watch section shows the watch and leads to its download`, async ({ page }) => {
    await page.goto(path);
    const section = page.locator('#watch');
    await expect(section.locator('.watch img')).toBeVisible();
    await expect(section.locator('a.guide-link')).toHaveAttribute(
      'href',
      path === '/' ? '/download/#wear' : '/de/download/#wear',
    );
    await expectNoSideScroll(page);
  });

// The hero (vTW76e9v): the watch in front of the browser, on the phone's baseline, whole on screen at
// every width.
for (const path of ['/', '/de/'])
  test(`${path}: the hero shows the watch, round and inside the page`, async ({ page }) => {
    await page.goto(path);
    const watch = page.locator('.hero-watch');
    await expect(watch.locator('img')).toBeVisible();
    // Measured in one go: phone and watch rise in together on load, so two reads apart in time
    // could catch them at different points of the rise
    const { box, img, vw, phone } = await watch.evaluate((el) => ({
      box: el.getBoundingClientRect().toJSON(),
      img: el.querySelector('img')!.getBoundingClientRect().toJSON(),
      vw: document.documentElement.clientWidth,
      phone: document.querySelector('.hero-phone')!.getBoundingClientRect().bottom,
    }));
    expect(Math.abs(box.width - box.height), 'round').toBeLessThanOrEqual(1);
    expect(img.width / box.width, 'the shot fills the face').toBeGreaterThan(0.8);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(vw);
    // Watch and phone stand on one baseline: the case's bottom on the phone's
    expect(
      Math.abs(box.bottom - phone),
      `watch bottom ${box.bottom}, phone bottom ${phone}`,
    ).toBeLessThanOrEqual(1);
    await expectNoSideScroll(page);
  });

// The home page's headline folds into the Ensydo lockup (components/HeroName.astro). Its room is
// reserved before the script and the fonts are there, so the lede and everything below it stay put
// from the first paint to the end, with motion and without.
for (const path of ['/', '/de/']) {
  const ledeTop = (page: Page) =>
    page.locator('.lede').evaluate((el) => Math.round(el.getBoundingClientRect().top));

  test(`${path}: the headline folds without moving what is below it`, async ({ page }) => {
    // A slow connection: the script reserves the exact room only once the headline's font is
    // there, so until then the CSS reserve alone must hold the lede in place.
    await page.route('**/plus-jakarta-sans-*.woff2', async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    const before = await ledeTop(page);
    await expect(page.locator('.hero-name .hl.joined:not(.pre)')).toBeAttached({ timeout: 15_000 });
    await page
      .locator('.hero-name')
      .evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
    expect(Math.abs((await ledeTop(page)) - before), 'the lede moved').toBeLessThanOrEqual(1);
    await expectNoSideScroll(page);
  });

  test(`${path}: with reduced motion the lockup shows at once, in the same place`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    const before = await ledeTop(page);
    await expect(page.locator('.hero-name .hl.joined')).toBeAttached();
    expect(Math.abs((await ledeTop(page)) - before), 'the lede moved').toBeLessThanOrEqual(1);
  });
}

// The hero is centred: the lockup, the subtitle, the lede and the buttons share one middle (the lede
// once sat left under the wider subtitle). Stacked on phones, logo, wordmark and tagline each are.
for (const path of ['/', '/de/'])
  test(`${path}: the hero's text is centred`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(path);
    await expect(page.locator('.hero-name .hl.joined')).toBeAttached();
    const { mid, parts } = await page.evaluate(() => {
      const centre = (els: Element[]) => {
        const rs = els.map((el) => el.getBoundingClientRect());
        return (Math.min(...rs.map((r) => r.left)) + Math.max(...rs.map((r) => r.right))) / 2;
      };
      const q = (sel: string) => [...document.querySelectorAll(`.hero ${sel}`)];
      const stacked = document.querySelector('.hero-name')!.clientWidth <= 620;
      return {
        mid: document.documentElement.clientWidth / 2,
        parts: {
          lockup: centre(q('.hl .icon, .hl .words, .hl .key')),
          ...(stacked && {
            logo: centre(q('.hl .icon')),
            wordmark: centre(q('.hl .words')),
            tagline: centre(q('.hl .key')),
          }),
          subtitle: centre(q('.subtitle')),
          lede: centre(q('.lede')),
          buttons: centre(q('.ctas .btn')),
        },
      };
    });
    for (const [part, x] of Object.entries(parts))
      expect(Math.abs(x - mid), `${part}: centre ${x}, page ${mid}`).toBeLessThanOrEqual(2);
  });
