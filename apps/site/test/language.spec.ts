// The site in English and German (SW25j5J5, src/i18n.ts): every page has its twin under /de/, the
// system's language decides which one a reader sees (only ever English → German by itself, so
// crawlers keep the German pages), and a pick in the header holds on every page.
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const dist = join(import.meta.dirname, '../dist');

/** Every built page outside the docs, as its path (`/`, `/download/`, `/de/guide/today/`) */
function pages(dir = dist): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory())
      return name === 'docs' || name === '_astro' || name === 'pagefind' ? [] : pages(path);
    if (name !== 'index.html') return [];
    const rel = relative(dist, dir);
    return [rel ? `/${rel}/` : '/'];
  });
}

const wide = (page: Page) => (page.viewportSize()?.width ?? 1280) > 720;

/** Opens the language's menu: the header's globe on wide screens, the phone menu on phones */
async function openLanguage(page: Page) {
  const box = page.locator(wide(page) ? 'header .drop.language' : 'header .menu');
  await box.locator('summary').click();
  await expect(box.locator(wide(page) ? '.pop' : '.set.language')).toBeVisible();
  return box;
}

/** Picks System, English or Deutsch */
async function chooseLanguage(page: Page, name: 'System' | 'English' | 'Deutsch') {
  const box = await openLanguage(page);
  await (wide(page) ? box.locator('.pop') : box.locator('.set.language'))
    .getByText(name, { exact: true })
    .click();
}

/** The menu shows `name` as the choice */
async function expectLanguage(page: Page, name: 'System' | 'English' | 'Deutsch') {
  const box = await openLanguage(page);
  if (wide(page)) {
    const item = box.locator('.pop [data-language]', { hasText: name });
    await expect(item).toHaveAttribute(name === 'System' ? 'aria-pressed' : 'aria-current', 'true');
  } else await expect(box.locator('.set.language').getByRole('radio', { name })).toBeChecked();
  await page.keyboard.press('Escape');
}

test('every page has its German twin, and they point at each other', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the build is the same for every width');
  const all = pages();
  const en = all.filter((p) => !p.startsWith('/de/'));
  const de = all.filter((p) => p.startsWith('/de/'));
  expect(en.length).toBeGreaterThan(10);
  expect(de.map((p) => p.slice(3)).sort()).toEqual(en.sort());
  for (const [path, lang, other] of [
    ['/', 'en', '/de/'],
    ['/de/', 'de', '/'],
    ['/guide/today/', 'en', '/de/guide/today/'],
    ['/de/download/', 'de', '/download/'],
  ] as const) {
    await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    const alt = (l: string) =>
      page.locator(`link[rel=alternate][hreflang=${l}]`).getAttribute('href');
    expect(new URL((await alt(lang === 'en' ? 'de' : 'en'))!).pathname).toBe(other);
    expect(new URL((await alt('x-default'))!).pathname).toBe(lang === 'en' ? path : other);
    // Links within the site stay in the page's language (the docs are English only).
    const hrefs = await page
      // (the language menu's own links lead to the other language on purpose)
      .locator('header a[href^="/"]:not([data-language]), footer a[href^="/"], main a[href^="/"]')
      .evaluateAll((as) => as.map((a) => a.getAttribute('href')!));
    const site = hrefs.filter((h) => !h.startsWith('/docs'));
    expect(site.length).toBeGreaterThan(3);
    for (const h of site) expect(h.startsWith('/de/'), `${path}: ${h}`).toBe(lang === 'de');
  }
});

test.describe('German system', () => {
  test.use({ locale: 'de-DE' });

  test('English pages open in German, with the hash; a pick of English holds', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/de\/$/);
    await expect(page.locator('.subtitle')).toContainText('Aufgaben');
    await page.goto('/download/#android');
    await expect(page).toHaveURL(/\/de\/download\/#android$/);

    await expectLanguage(page, 'System');
    await chooseLanguage(page, 'English');
    await expect(page).toHaveURL(/\/download\/#android$/);
    expect(new URL(page.url()).pathname).toBe('/download/');
    await page.goto('/');
    await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    // System again: back to German.
    await chooseLanguage(page, 'System');
    await expect(page).toHaveURL(/\/de\/$/);
    await page.goto('/features/');
    await expect(page).toHaveURL(/\/de\/features\/$/);
  });
});

test.describe('English system', () => {
  test.use({ locale: 'en-US' });

  test('a German page stays German (crawlers read with English settings)', async ({ page }) => {
    await page.goto('/de/guide/today/');
    await page.waitForLoadState('load');
    await expect(page).toHaveURL(/\/de\/guide\/today\/$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  });

  test('a pick of Deutsch holds on every page, System goes back', async ({ page }) => {
    await page.goto('/');
    await chooseLanguage(page, 'Deutsch');
    await expect(page).toHaveURL(/\/de\/$/);
    await page.goto('/download/');
    await expect(page).toHaveURL(/\/de\/download\/$/);
    await expectLanguage(page, 'Deutsch');
    await chooseLanguage(page, 'System');
    await expect(page).toHaveURL(/\/download\/$/);
    expect(new URL(page.url()).pathname).toBe('/download/');
  });
});
