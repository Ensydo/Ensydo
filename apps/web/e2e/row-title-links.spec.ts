import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks } from './helpers';

// Links in a row's title on a phone (9nnzFzh1): a long link that wrapped
// onto the cut title's last line lost its colour and underline there (that line is drawn on its
// own, lib/details-place.ts, and was plain text), and a tap on a link opened the link instead of
// the task.

const LINK = 'https://makerworld.com/de/models/123456-kopfhoerer-wandhalter-haken';
const TITLE = `Neu drucken [Kopfhörer Wandhalter Haken – Kostenloses 3D-Druckmodell – MakerWorld – mit Halterung für die Wand und den Tisch](${LINK})`;

const phone = (browser: import('@playwright/test').Browser, colorScheme: 'light' | 'dark') =>
  browser.newContext({
    viewport: { width: 412, height: 860 },
    hasTouch: true,
    isMobile: true,
    colorScheme,
  });

/** How many of the cut line's pixels are coloured (the link's colour; the title's text is grey) */
async function linkInk(a: Page) {
  const p = tasks(a).filter({ hasText: 'Neu drucken' }).locator('[data-cut-text]');
  await expect(p).toHaveCount(1);
  await a.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  // The cut line: from where it starts to where its details begin, one line high.
  const box = await p.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const v = (name: string) => parseFloat(el.style.getPropertyValue(name));
    const lh = parseFloat(
      getComputedStyle(el.querySelector('[data-testid=task-title]')!).lineHeight,
    );
    return {
      x: r.left + v('--cut-x'),
      y: r.top + v('--cut-y'),
      width: v('--cut-left') - v('--cut-x') - 4,
      height: lh,
    };
  });
  expect(box.width).toBeGreaterThan(100);
  const png = await a.screenshot({ clip: box });
  return a.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    let coloured = 0;
    for (let i = 0; i < d.length; i += 4)
      if (Math.max(d[i]!, d[i + 1]!, d[i + 2]!) - Math.min(d[i]!, d[i + 1]!, d[i + 2]!) > 60)
        coloured++;
    return coloured;
  }, png.toString('base64'));
}

for (const scheme of ['light', 'dark'] as const)
  test(
    `phone, ${scheme}: a link wrapping onto a cut title's last line keeps its colour there`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await phone(browser, scheme);
      const a = await ctx.newPage();
      await setUp(
        a,
        `e2e-cut-link-${scheme}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        async (s) => {
          const list = await s.list('Cut', {
            tasks: [{ title: TITLE, tags: ['home', 'errand', 'call', 'later'] }, 'Short one'],
          });
          s.open(list);
        },
      );
      const row = tasks(a).filter({ hasText: 'Neu drucken' });
      // The link starts on the first line and goes on past the cut.
      await expect(row.getByTestId('title-link')).toHaveAttribute('href', LINK);
      await expect(row.locator('[data-cut-text]')).toHaveAttribute('data-cut-text', /…$/);
      // (Polled: the rows may still be fading in.)
      await expect
        .poll(() => linkInk(a), { message: 'link-coloured pixels on the cut line' })
        .toBeGreaterThan(40);
      await ctx.close();
    },
  );

test('phone: a tap on a link in a row opens the task, not the link', async ({ browser }) => {
  const ctx = await phone(browser, 'light');
  const a = await ctx.newPage();
  await setUp(a, `e2e-tap-link-${Date.now()}`, async (s) => {
    const list = await s.list('Links', {
      tasks: ['Read [the docs](https://example.com/docs) today', 'Other'],
    });
    s.open(list);
  });
  let popups = 0;
  ctx.on('page', () => popups++);
  const link = tasks(a).filter({ hasText: 'Read' }).getByTestId('title-link');
  await expect(link).toHaveAttribute('href', 'https://example.com/docs');
  await link.tap();
  await expect(a.getByTestId('task-detail')).toBeVisible();
  await expect(a.getByTestId('task-detail')).toContainText('the docs');
  // (A popup comes within a frame or two of the tap.)
  await a.waitForTimeout(300);
  expect(popups, 'no link opened').toBe(0);
  await expect(a).toHaveURL(/\/t\//);
  await ctx.close();
});
