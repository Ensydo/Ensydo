import { expect, type Browser, type Page } from '@playwright/test';
import { setUp, tasks, test, touchAgain, withMotion } from './helpers';

/**
 * The card open in place is one surface all through, as it opens too (8hhFLhlu: its colour
 * changed when the opening animation finished), and its title stuck at its top, scrolled, is
 * the card's own surface, not a band of another colour on it (1zhq5Z4q). Solid
 * (Ir5myzEx: no blurs).
 *
 * A square of the far colour (black in light, white in dark) is put under the card, and what's
 * drawn there is compared with the card's colour over the page: the card hides it.
 */

test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } });

const body = Array.from(
  { length: 40 },
  (_, i) => `Line ${i + 1}: words that run the whole width of the card.`,
).join('\n\n');
const many = Array.from({ length: 30 }, (_, i) => `Task ${i + 1}`);

// One after another: each draws the whole window in software for every screenshot, and side by side
// on a busy runner they took so much of its CPU from each other that they ran into the time limit.
test.describe.configure({ mode: 'default' });

/** The colour drawn at (x, y) in the viewport: the mean of a 6 × 6 px patch, [r, g, b] */
const drawn = async (page: Page, x: number, y: number) => {
  const png = await page.screenshot({ clip: { x: x - 3, y: y - 3, width: 6, height: 6 } });
  return page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k]! += d[i + k]!;
    return sum.map((v) => Math.round(v / (d.length / 4)));
  }, png.toString('base64'));
};
const lum = (c: number[]) => (c[0]! + c[1]! + c[2]!) / 3;

/** A square of the far colour under the card (over the list), `box` in the viewport */
const square = (page: Page, box: { x: number; y: number; width: number; height: number }) =>
  page.evaluate((b) => {
    const s = document.createElement('div');
    s.dataset.e2eSquare = '';
    const dark = document.documentElement.classList.contains('dark');
    s.style.cssText = `position:fixed;left:${b.x}px;top:${b.y}px;width:${b.width}px;height:${b.height}px;z-index:30;pointer-events:none;background:${dark ? '#fff' : '#000'}`;
    document.body.append(s);
  }, box);

/**
 * Holds the card's next ride (open or close) once it plays, seeks it to `at` of the way (its
 * shadow's stand-in plays the ride; every part started with it is put at the same moment), and
 * gives the colour drawn at `point`. Seeked, not caught in passing: where it's held doesn't hang on
 * frame timing under load (Q8IXQNSu). Armed in the page before what starts the ride, and held on
 * its first frame: looked for only once Playwright saw it, it could be over or its stand-in gone by
 * the next round trip (y3BWkonQ).
 */
const armRide = async (page: Page, at = 0.5) => {
  await page.evaluate((at) => {
    const w = window as unknown as { e2eRide?: Promise<boolean> };
    w.e2eRide = new Promise<boolean>((done) => {
      const until = performance.now() + 15_000;
      const look = () => {
        // (Its shadow's strength: the layer it's cast on, s4KzDBsE)
        const l = document.querySelector('[data-ride-shadow] [data-stand-cast]');
        const ride = l?.getAnimations()[0];
        // (Started: its start time is the ride's, every part's the same)
        if (ride?.startTime == null) {
          if (performance.now() > until) return done(false);
          return requestAnimationFrame(look);
        }
        const start = ride.startTime;
        const parts = document.getAnimations().filter((x) => x.startTime === start);
        for (const x of document.getAnimations()) x.pause();
        const t = ride.effect!.getComputedTiming();
        const time = Number(t.delay ?? 0) + Number(t.activeDuration) * at;
        for (const x of parts) x.currentTime = time;
        done(true);
      };
      requestAnimationFrame(look);
    });
  }, at);
  return async (point: { x: number; y: number }) => {
    const held = await page.evaluate(
      () => (window as unknown as { e2eRide: Promise<boolean> }).e2eRide,
    );
    expect(held, 'held mid-ride').toBe(true);
    const got = await drawn(page, point.x, point.y);
    await page.evaluate(() => {
      for (const x of document.getAnimations()) x.play();
    });
    return got;
  };
};

const phone = (browser: Browser, theme: 'light' | 'dark') =>
  browser.newContext({
    ...withMotion,
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
    colorScheme: theme,
  });

for (const theme of ['light', 'dark'] as const) {
  /** How far the square shows through: 0 none (solid), up to 1 */
  const through = (got: number[], card: number[]) =>
    Math.abs(lum(got) - lum(card)) / Math.abs((theme === 'dark' ? 255 : 0) - lum(card));

  test(
    `phone, ${theme}: the stuck title's backdrop is the card's own surface (1zhq5Z4q)`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await phone(browser, theme);
      await ctx.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
      const a = await ctx.newPage();
      await setUp(
        a,
        `e2e-card-glass-f-${theme}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        async (s) => {
          s.open(await s.list('Long', { tasks: [{ title: 'Read me', body }, ...many] }));
        },
      );
      await touchAgain(a);
      await expect(a.locator('html')).toHaveAttribute('data-glass-phone', '');
      await tasks(a).filter({ hasText: 'Read me' }).first().tap();
      const card = a.getByTestId('inline-detail');
      await expect(card).toBeVisible();
      await expect(card.getByText('Line 30:')).toBeAttached();
      await card.getByTestId('inline-scroll').evaluate((e) => (e.scrollTop = 400));
      const line = card.getByTestId('inline-title');
      await expect(line).toHaveAttribute('data-stuck', '');
      await expect
        .poll(() => line.evaluate((e) => e.getAnimations().length + getComputedStyle(e).opacity))
        .toBe('01');
      const lb = (await line.boundingBox())!;
      const cb = (await card.boundingBox())!;
      // The card's colour over the page, right of the line's text (its top padding, no text)
      const at = { x: cb.x + cb.width - 16, y: lb.y + 4 };
      const plain = await drawn(a, at.x, at.y);
      // The square under the line, and under the card's top above it
      await square(a, {
        x: cb.x,
        y: cb.y - 40,
        width: cb.width,
        height: lb.y + lb.height - cb.y + 80,
      });
      const inLine = await drawn(a, at.x, at.y);
      const above = await drawn(a, at.x, cb.y + 6);
      expect(through(above, plain), 'the card above the line hides the square').toBeLessThan(0.02);
      // The same colour as the card above it (no band)
      expect(
        Math.abs(lum(inLine) - lum(above)),
        `stuck title ${inLine} against the card above it ${above}`,
      ).toBeLessThanOrEqual(6);
      await ctx.close();
    },
  );

  for (const device of ['phone', 'desktop'] as const)
    test(
      `${device}, ${theme}: the card keeps its colour while it opens and closes (8hhFLhlu)`,
      { tag: '@visual' },
      async ({ browser }) => {
        const ctx =
          device === 'phone'
            ? await phone(browser, theme)
            : await browser.newContext({
                ...withMotion,
                viewport: { width: 1280, height: 800 },
                colorScheme: theme,
              });
        await ctx.addInitScript(() => {
          localStorage.setItem('ensydo:phone-details', '"inline"');
          localStorage.setItem('ensydo:task-details', '"inline"');
          // Slowed down 4 times (Settings › Animation speed): held before it's over, under load too
          localStorage.setItem('ensydo:animation-speed', '"0.25"');
        });
        const a = await ctx.newPage();
        await setUp(
          a,
          `e2e-card-glass-o-${device}-${theme}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          async (s) => {
            s.open(await s.list('Long', { tasks: many }));
          },
        );
        if (device === 'phone') await touchAgain(a);
        await expect(a.locator('html')).toHaveAttribute('data-islands', '');
        const row = tasks(a).filter({ hasText: 'Task 5' }).first();
        await expect(row).toBeVisible();
        const rb = (await row.boundingBox())!;
        const at = { x: rb.x + rb.width / 2, y: rb.y + rb.height / 2 };
        // Only the card's surface: what it holds hidden, the square under where it opens
        await a.addStyleTag({
          content: '[data-float-card] > * { visibility: hidden !important; }',
        });
        await square(a, { x: rb.x + 20, y: rb.y - 60, width: rb.width - 40, height: 200 });
        // Half way: held there to look
        const opening = await armRide(a);
        if (device === 'phone') await row.tap();
        else await row.getByTestId('task-title').click();
        const mid = await opening(at);
        // At rest
        await expect(a.locator('[data-ride-shadow]')).toHaveCount(0, { timeout: 30_000 });
        const rest = await drawn(a, at.x, at.y);
        // The card is the same colour while it opens as at rest (8hhFLhlu: 23 off in light, 29 in
        // dark).
        expect(
          Math.abs(lum(mid) - lum(rest)),
          `mid-ride ${mid} vs at rest ${rest}`,
        ).toBeLessThanOrEqual(8);

        // And as it closes
        const closed = await armRide(a);
        if (device === 'phone') await a.goBack();
        else await a.keyboard.press('Escape');
        const closing = await closed(at);
        expect(
          Math.abs(lum(closing) - lum(rest)),
          `mid-close ${closing} vs at rest ${rest}`,
        ).toBeLessThanOrEqual(8);
        await ctx.close();
      },
    );
}
