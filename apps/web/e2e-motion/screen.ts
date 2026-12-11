/**
 * A browser on a screen of `dpr` device px per CSS px, as Chrome draws on one: the screen's own
 * density (`--force-device-scale-factor`), not the one a context's `deviceScaleFactor` emulates,
 * which lays the page out in whole CSS px and scales it after. Emulated, text at rest at 1.25x
 * stood a device px off where Chrome draws it on such a screen, a translate moved by whole CSS px,
 * and a scaled layer drew half a device px off it: what the title specs measured wasn't what a
 * person sees (card-title-jump). A phone gets its size, touch and mobile layout over that density.
 */
import { chromium, type Browser, type LaunchOptions, type Page } from '@playwright/test';
import { DESKTOP, PHONE } from './stage';

/** Browsers `screenAt` launched and not closed yet */
const screens = new Set<Browser>();

/**
 * Closes the browsers `screenAt` launched: a spec's `test.afterEach`, so one that goes red closes
 * its browser too
 */
export async function closeScreens() {
  for (const b of screens) await b.close().catch(() => {});
  screens.clear();
}

export async function screenAt(
  dpr: number,
  opts: {
    phone: boolean;
    baseURL?: string;
    /** The project's own (its flags: plain http to a LAN address) */
    launch?: LaunchOptions;
    args?: string[];
    env?: Record<string, string>;
  },
): Promise<{ browser: Browser; page: Page }> {
  const browser = await chromium.launch({
    ...opts.launch,
    channel: 'chromium',
    args: [
      `--force-device-scale-factor=${dpr}`,
      ...(opts.launch?.args ?? []),
      ...(opts.args ?? []),
    ],
    env: { ...process.env, ...opts.launch?.env, ...opts.env } as Record<string, string>,
  });
  screens.add(browser);
  // (No viewport of Playwright's: it would emulate a density over the screen's own, again on every
  // page load; the project's own `use` would bring one in too.)
  const context = await browser.newContext({
    viewport: null,
    deviceScaleFactor: undefined,
    isMobile: undefined,
    hasTouch: opts.phone,
    baseURL: opts.baseURL,
  });
  const page = await context.newPage();
  const { width, height } = (opts.phone ? PHONE : DESKTOP).viewport;
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    screenWidth: width,
    screenHeight: height,
    deviceScaleFactor: 0,
    mobile: opts.phone,
  });
  if (opts.phone) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  return { browser, page };
}
