/**
 * What the marketing pictures share (marketing.spec.ts for the site, play.spec.ts for Google
 * Play): a signed-up demo account on the fixed day (demo.ts), in one language, ready on its first
 * screen, and a picture of it taken only once nothing moves and no sync runs.
 */
import { expect, type Browser, type Page } from '@playwright/test';
import { updateProfile } from '@ensydo/kernel';
import { settled, setUp, tasks } from '../e2e/helpers';
import { demo, NOW, type Demo } from './demo';
import { TEXT, type Lang } from './text';

/** desktop: the site's desktop shots; phone: the site's phone frames; android: the Android app's
 *  phone, as Google Play shows it (a Pixel's 412×915) */
export type Layout = 'desktop' | 'phone' | 'android';
export const VIEWPORT = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
  android: { width: 412, height: 915 },
} as const;

const STILL = `*, *::before, *::after { caret-color: transparent !important; scroll-behavior: auto !important; }
  [data-feedback] { display: none !important; }
  ::-webkit-scrollbar { display: none; }`;

async function open(browser: Browser, layout: Layout, lang: Lang): Promise<Page> {
  const touch = layout !== 'desktop';
  const ctx = await browser.newContext({
    viewport: VIEWPORT[layout],
    deviceScaleFactor: touch ? 3 : 2,
    hasTouch: touch,
    isMobile: touch,
    colorScheme: 'light',
    reducedMotion: 'reduce',
    locale: lang === 'de' ? 'de-DE' : 'en-US',
    timezoneId: 'Europe/Berlin',
  });
  await ctx.addInitScript(
    ({ css }) => {
      // English until setUp has signed in (it waits for the "Inbox"), then the scene's language.
      localStorage.setItem('ensydo:language', localStorage.getItem('marketing:lang') ?? 'en');
      if (localStorage.getItem('ensydo:tips') === null)
        localStorage.setItem('ensydo:tips', 'false');
      // Support Ensydo (the sidebar's bottom, Browse's) isn't in the pictures (uYyY7nC3): its
      // switch in Settings › About, off.
      localStorage.setItem('ensydo:support-prompts', 'false');
      // Get started and the guide are for new people, not for a picture of someone's week.
      localStorage.setItem(
        'ensydo:started',
        JSON.stringify({
          done: { guide: '2026-10-01T00:00:00Z' },
          skipped: {},
          hidden: '2026-10-01T00:00:00Z',
        }),
      );
      document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = css;
        document.head.append(style);
      });
    },
    { css: STILL },
  );
  const page = await ctx.newPage();
  // The fixed day; time runs on from there, so timers and animations behave as usual.
  await page.clock.install({ time: NOW });
  return page;
}

export async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.evaluate((t) => {
    localStorage.setItem('ensydo:theme', t);
    document.documentElement.classList.toggle('dark', t === 'dark');
  }, theme);
}

/**
 * Takes the picture once the screen is settled and synced, not caught mid-sync (spinning arrows).
 * A sync can start between the check and the picture (de hero-desktop): watches the
 * badge while shooting and takes it again when it changed.
 */
export async function shoot(page: Page, path: string) {
  const busy = page.locator('[data-testid^="sync-"][data-state]:not([data-state="synced"])');
  // (Never in a picture: uYyY7nC3.)
  await expect(page.getByTestId('sidebar-support')).toHaveCount(0);
  await expect(async () => {
    await expect(busy).toHaveCount(0);
    await settled(page);
    await page.evaluate(() => {
      const w = window as unknown as { syncFlips: number; syncWatch?: MutationObserver };
      w.syncFlips = 0;
      w.syncWatch?.disconnect();
      w.syncWatch = new MutationObserver((records) => {
        for (const r of records)
          if ((r.target as Element).matches('[data-testid^="sync-"]')) w.syncFlips++;
      });
      w.syncWatch.observe(document.body, {
        subtree: true,
        attributeFilter: ['data-state'],
      });
    });
    await page.screenshot({ path });
    const flips = await page.evaluate(() => (window as unknown as { syncFlips: number }).syncFlips);
    expect(flips + (await busy.count()), 'a sync ran during the shot').toBe(0);
  }).toPass();
}

/** Goes to a path through the app's router (no reload, so nothing starts over). */
export async function go(page: Page, path: string) {
  await page.evaluate((href) => {
    const a = Object.assign(document.createElement('a'), { href });
    document.body.append(a);
    a.click();
    a.remove();
  }, path);
  await expect(page).toHaveURL(path);
}

let n = 0;
/** A new demo account in `lang`, signed in on `layout`, its first list on screen. */
export async function scene(
  browser: Browser,
  layout: Layout,
  lang: Lang,
  prefs: Record<string, string> = {},
  opts: { move?: boolean; app?: boolean } = {},
) {
  const page = await open(browser, layout, lang);
  if (Object.keys(prefs).length)
    await page.context().addInitScript((p) => {
      for (const [k, v] of Object.entries(p)) localStorage.setItem(k, v);
    }, prefs);
  let d!: Demo;
  await setUp(
    page,
    `mara${++n}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    async (s) => {
      d = await demo(s, s.engine.personalSpace, { ...opts, lang });
      const res = await page.request.post('/api/profile/space');
      const { id } = (await res.json()) as { id: string };
      await updateProfile(s.engine, id, {
        name: TEXT[lang].profile,
        // EO for Ensydo, in a calm colour that doesn't pull the eye from the tasks.
        initials: 'EO',
        color: 'slate',
      });
    },
  );
  if (lang !== 'en') {
    await page.evaluate((l) => localStorage.setItem('marketing:lang', l), lang);
    await page.reload();
  }
  await expect(tasks(page).first()).toBeVisible();
  // The profile comes in after the first screen: until then the avatar shows the user's own
  // letters (`M1`, list-desktop; habits-phone in German).
  // On a phone the avatar sits in the nav pill, hidden on the first screen.
  const avatar = page.getByText('EO', { exact: true }).first();
  if (layout === 'desktop') await expect(avatar).toBeVisible();
  else await expect(avatar).toBeAttached();
  return { page, d };
}
