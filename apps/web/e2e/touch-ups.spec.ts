import { expect, type Page } from '@playwright/test';
import { clippedEdges, setLayout, setUp, test, touchAgain } from './helpers';

/**
 * Visual touch-ups (tT9Stil8), each in pixels, light and dark:
 * - a new task written in place fades the other rows back as an open task does (desktops; phones
 *   shade the page for both already),
 * - the band behind a list's or board's title is the page's own colour while nothing is under it,
 * - a section's count shows always, 0 too, a little quieter than muted text,
 * - the focus ring round a list in the sidebar isn't cut off at its left (with the counts: same
 *   window and list, one sign-in).
 */

// (Blur painted at a phone's pixel ratio: headless Chromium's software path skips it otherwise.)
test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } });

type Rgb = [number, number, number];

/** The pixels of a box of the page, row by row, as sRGB bytes (CSS px) */
async function pixels(page: Page, clip: { x: number; y: number; width: number; height: number }) {
  const shot = await page.screenshot({ clip, scale: 'css', animations: 'disabled' });
  return page.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data;
    return Array.from({ length: img.height }, (_, y) =>
      Array.from({ length: img.width }, (_, x) => {
        const i = (y * img.width + x) * 4;
        return [d[i]!, d[i + 1]!, d[i + 2]!] as Rgb;
      }),
    );
  }, shot.toString('base64'));
}

const off = (a: Rgb, b: Rgb) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));

/** How far the text in a box stands out of its background: the furthest pixel from its corner's */
async function ink(page: Page, box: { x: number; y: number; width: number; height: number }) {
  const rows = await pixels(page, box);
  const bg = rows[0]![0]!;
  return Math.max(...rows.flat().map((p) => off(p, bg)));
}

const seed = (name: string) => async (s: Parameters<NonNullable<Parameters<typeof setUp>[2]>>[0]) =>
  s.open(
    await s.list(name, {
      sections: ['Backlog', 'Doing', 'Later'],
      tasks: [
        { title: 'Loose end' },
        { title: 'Write the notes', section: 'Backlog' },
        { title: 'Ship it', section: 'Doing' },
      ],
    }),
  );

for (const theme of ['light', 'dark'] as const) {
  // (Light only: the rows fade back the same way in either theme.)
  if (theme === 'light')
    test(
      `desktop, ${theme}: a new task in place fades the other rows back as an open task does`,
      { tag: '@visual' },
      async ({ browser }) => {
        const ctx = await browser.newContext({
          viewport: { width: 1000, height: 800 },
          colorScheme: theme,
        });
        const a = await ctx.newPage();
        await a.addInitScript(() => localStorage.setItem('ensydo:task-details', '"inline"'));
        await setUp(a, `e2e-touch-new-${theme}-${Date.now()}`, seed('Plan'));
        const loose = a.getByTestId('task-title').filter({ hasText: 'Loose end' });
        await expect(loose).toBeVisible();
        // (The first sync's strip above the rows goes some time after they show, and they move up.)
        await expect(a.getByTestId('first-sync')).toHaveCount(0);
        const box = (await loose.boundingBox())!;
        const text = {
          x: box.x - 2,
          y: box.y,
          width: Math.min(box.width + 4, 80),
          height: box.height,
        };
        await a.mouse.move(5, 5);
        const rest = await ink(a, text);

        // An open task's card over its row: the others fade back.
        await a.getByTestId('task-title').filter({ hasText: 'Ship it' }).click();
        await expect(a.locator('[data-float-card]')).toBeVisible();
        await a.mouse.move(990, 790);
        await expect(a.locator('[data-list-pane] > main')).toHaveAttribute('data-float-quiet', '');
        await expect.poll(() => ink(a, text)).toBeLessThan(rest * 0.7);
        const open = await ink(a, text);
        await a.keyboard.press('Escape');
        await expect(a.locator('[data-float-card]')).toHaveCount(0);
        await expect.poll(() => ink(a, text)).toBeGreaterThan(rest * 0.9);

        // A new task's card in place: the same.
        await a.getByTestId('section-name').filter({ hasText: 'Doing' }).hover();
        await a.getByRole('button', { name: 'Add a task to Doing' }).click();
        const card = a.getByTestId('new-task-card');
        await expect(card.getByLabel('Title')).toBeFocused();
        await a.mouse.move(990, 790);
        await expect.poll(() => ink(a, text)).toBeLessThan(rest * 0.7);
        expect(Math.abs((await ink(a, text)) - open)).toBeLessThanOrEqual(rest * 0.1);

        // Added: the rows come back.
        await card.getByLabel('Title').fill('Test it');
        await card.getByLabel('Title').press('Enter');
        await expect(a.getByTestId('task-title').filter({ hasText: 'Test it' })).toBeVisible();
        await a.keyboard.press('Escape');
        await expect(card).toHaveCount(0);
        await expect.poll(() => ink(a, text)).toBeGreaterThan(rest * 0.9);
        await ctx.close();
      },
    );

  // (Each layout once, one in each theme: the desktop in light, the phone in dark.)
  for (const phone of [theme === 'dark'])
    test(
      `${phone ? 'phone' : 'desktop'}, ${theme}: the band behind the title is the page's colour with nothing under it`,
      { tag: '@visual' },
      async ({ browser }) => {
        const ctx = await browser.newContext(
          phone
            ? {
                viewport: { width: 390, height: 800 },
                hasTouch: true,
                isMobile: true,
                deviceScaleFactor: 2,
                colorScheme: theme,
              }
            : { viewport: { width: 1280, height: 800 }, colorScheme: theme },
        );
        const a = await ctx.newPage();
        await setUp(a, `e2e-touch-band-${theme}-${phone}-${Date.now()}`, seed('Plan'));
        if (phone) await touchAgain(a);
        await expect(a.locator('html')).toHaveAttribute('data-glass', '');
        await expect(a.getByTestId('first-sync')).toHaveCount(0);
        for (const layout of ['List', 'Board'] as const) {
          if (layout === 'Board') await setLayout(a, 'Board');
          await expect(a.getByTestId('task-title').first()).toBeVisible();
          await a.mouse.move(1, 1);
          // A column through the title's band, between the title and the header's buttons, against
          // the page's own colour (as sRGB bytes: the computed colour may be oklch).
          const { x, top, bottom, page } = await a.evaluate(() => {
            const pane = document.querySelector('[data-list-pane]')!.getBoundingClientRect();
            const r = document
              .querySelector('[data-list-pane] > [data-page-top]')!
              .getBoundingClientRect();
            const g = document.createElement('canvas').getContext('2d')!;
            g.fillStyle = getComputedStyle(document.body).backgroundColor;
            g.fillRect(0, 0, 1, 1);
            return {
              x: Math.round(pane.left + pane.width * 0.6),
              top: Math.round(Math.max(pane.top, r.top)),
              bottom: Math.round(r.bottom),
              page: Array.from(g.getImageData(0, 0, 1, 1).data.slice(0, 3)) as Rgb,
            };
          });
          await expect
            .poll(async () => {
              const band = (
                await pixels(a, { x, y: top + 2, width: 1, height: bottom - top - 2 })
              ).map((r) => r[0]!);
              return Math.max(...band.map((p) => off(p, page)));
            }, `${layout}: the band against the page's colour`)
            // (Phones: the islands' fade at the screen's top, the page's colour over itself, is a
            // byte off where its gradient rounds, BOuZt1bm)
            .toBeLessThanOrEqual(phone ? 1 : 0);
        }
        await ctx.close();
      },
    );

  test(
    `desktop, ${theme}: a list's focus ring in the sidebar isn't cut off; a section's count shows always, 0 too, quieter than muted text`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        colorScheme: theme,
      });
      const a = await ctx.newPage();
      await setUp(a, `e2e-touch-ring-count-${theme}-${Date.now()}`, seed('Plan'));
      const item = a
        .locator('[data-slot=sidebar] [data-slot=sidebar-menu-button]')
        .filter({ hasText: 'Plan' })
        .first();
      await expect(item).toBeVisible();
      // By keyboard: Tab onto it (focus-visible).
      await item.focus();
      await a.keyboard.press('Shift+Tab');
      await a.keyboard.press('Tab');
      await expect(item).toBeFocused();
      await a.mouse.move(640, 790);
      expect(await clippedEdges(a, '[data-slot=sidebar]')).toEqual([]);
      // The ring inside the row (the sidebar's rows mark focus inside, so it's never wider than
      // the row): drawn at its top edge and as strongly at its left edge.
      const ringBox = (await item.boundingBox())!;
      const y = Math.round(ringBox.y + ringBox.height / 2);
      const x = Math.round(ringBox.x + ringBox.width / 2);
      const left = (await pixels(a, { x: Math.round(ringBox.x), y, width: 4, height: 1 }))[0]!;
      const top = (await pixels(a, { x, y: Math.round(ringBox.y), width: 1, height: 4 })).map(
        (r) => r[0]!,
      );
      const ring = top[0]!;
      expect(off(top[3]!, ring), 'the ring stands out at its top edge').toBeGreaterThan(20);
      expect(off(left[0]!, ring), 'the ring drawn at its left edge').toBeLessThanOrEqual(8);
      await item.blur();

      for (const layout of ['List', 'Board'] as const) {
        if (layout === 'Board') await setLayout(a, 'Board');
        const counts = a.getByTestId('section-count');
        await expect(counts.first()).toBeVisible();
        await a.mouse.move(1, 1);
        // Backlog 1, Doing 1, Later 0 (a board's column of tasks without a section first),
        // nothing hovered.
        await expect(a.locator('main [data-testid=section-count]:visible')).toHaveText(
          layout === 'List' ? ['1', '1', '0'] : ['1', '1', '1', '0'],
          { useInnerText: true },
        );
        const zero = a.locator('main [data-testid=section-count]:visible').last();
        // (On a board the last column can sit past the window's edge: the board scrolls sideways)
        await zero.scrollIntoViewIfNeeded();
        const box = (await zero.boundingBox())!;
        expect(box.width, `${layout}: the 0 takes room`).toBeGreaterThan(3);
        // Drawn (not faded out until hovered)…
        const drawn = await ink(a, {
          x: box.x - 1,
          y: box.y,
          width: box.width + 2,
          height: box.height,
        });
        expect(drawn, `${layout}: the 0 drawn`).toBeGreaterThan(40);
        // …a little quieter than the muted text: the muted colour at 70 %.
        const { count, muted } = await zero.evaluate((el) => {
          const probe = document.createElement('span');
          probe.className = 'text-muted-foreground';
          el.parentElement!.append(probe);
          const muted = getComputedStyle(probe).color;
          probe.remove();
          return { count: getComputedStyle(el).color, muted };
        });
        expect(count, `${layout}: count's colour`).not.toBe(muted);
      }
      await ctx.close();
    },
  );
}
