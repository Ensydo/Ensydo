import { expect } from '@playwright/test';
import { setUp, test } from './helpers';

/**
 * A tooltip is drawn over whatever it points at (DRP0bnca): hovering the account menu's Light / Dark
 * / System switches showed their tooltip behind the menu, whitening the menu's glass. The tooltip's
 * layer was already in the page from hovering the account button before the menu opened, and both
 * sat at the same z-index, so the menu, added later, won. Light and dark.
 */
// (Light only: the layers' order doesn't depend on the theme.)
for (const colorScheme of ['light'] as const) {
  test(
    `a tooltip in the account menu shows over the menu (${colorScheme})`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({ colorScheme, viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await setUp(page, `tip-menu-${colorScheme}-${Math.random().toString(36).slice(2, 8)}`);

      // The user's path: the pointer passes the account button (its tooltip shows), then opens it.
      const tip = page.getByTestId('tip');
      const opener = page.getByTestId('sidebar-account');
      await opener.hover();
      await expect(tip).toBeVisible();
      await opener.click();
      const card = page.getByTestId('account-card');
      await expect(card).toBeVisible();

      for (const name of ['Light', 'Dark', 'System']) {
        // (The menu moves focus into itself as it opens, which puts a tooltip away: hover again.)
        const radio = card.getByRole('menuitemradio', { name });
        await expect(async () => {
          await page.mouse.move(700, 600);
          await radio.hover();
          await expect(tip).toHaveText(name, { timeout: 1000 });
        }).toPass({ timeout: 10_000 });
        // What's drawn along the tooltip's top edge (inside its padding, clear of the words and the
        // rounded corners) is the tooltip's own fill: dark on a light page, light on a dark one. Behind
        // the menu it showed the menu's surface there instead.
        // (Measured once it has come in: it grows and slides into place.)
        await expect
          .poll(() =>
            tip.evaluate((el) => el.parentElement!.getAnimations({ subtree: true }).length),
          )
          .toBe(0);
        await expect(async () => {
          const r = (await tip.boundingBox())!;
          const png = await page.screenshot({
            clip: { x: r.x + 8, y: r.y + 1, width: r.width - 16, height: 4 },
          });
          const light = await page.evaluate(async (b64) => {
            const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
            const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
            const canvas = new OffscreenCanvas(bmp.width, bmp.height);
            const g = canvas.getContext('2d')!;
            g.drawImage(bmp, 0, 0);
            const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
            let sum = 0;
            for (let i = 0; i < d.length; i += 4) sum += (d[i]! + d[i + 1]! + d[i + 2]!) / 3;
            return sum / (d.length / 4) / 255;
          }, png.toString('base64'));
          if (colorScheme === 'light') expect(light).toBeLessThan(0.3);
          else expect(light).toBeGreaterThan(0.7);
        }).toPass({ timeout: 5000 });
      }
      await ctx.close();
    },
  );
}
