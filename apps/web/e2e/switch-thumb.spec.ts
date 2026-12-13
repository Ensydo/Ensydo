import { expect, type Locator, type Page } from '@playwright/test';
import { openSettings, setUp, settingsTab, test } from './helpers';

/**
 * The settings toggles show their knob in a desktop browser (HC2zP2Qf: bare pills). The glass dialog clears every `.bg-background` inside it (glass.css, islands.css),
 * and the switch's thumb was painted with that very class, so it vanished. Judged by pixels in
 * full Chromium, light and dark: a knob that stands out from its track, at the track's right end
 * when on and its left end when off.
 */
test.use({ channel: 'chromium' });

/**
 * Pixels of a switch unlike its track, per half. The track's colour is read at the end where the
 * knob should not be (`side` is where it should be); the knob's half then has its body there, the
 * other half only the box's corners and anti-aliasing.
 */
async function knob(page: Page, sw: Locator, side: 'left' | 'right') {
  const box = (await sw.boundingBox())!;
  const png = (await page.screenshot({ clip: box, scale: 'css' })).toString('base64');
  return page.evaluate(
    async ({ png, side }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${png}`;
      await img.decode();
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const { data, width, height } = g.getImageData(0, 0, img.width, img.height);
      const px = (x: number, y: number) => {
        const i = (y * width + x) * 4;
        return [data[i]!, data[i + 1]!, data[i + 2]!] as const;
      };
      const track = px(side === 'right' ? 3 : width - 4, Math.floor(height / 2));
      const out = { left: 0, right: 0, track: String(track), size: `${width}x${height}` };
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const p = px(x, y);
          const d = Math.hypot(p[0] - track[0], p[1] - track[1], p[2] - track[2]);
          if (d > 20) out[x < width / 2 ? 'left' : 'right']++;
        }
      return out;
    },
    { png, side },
  );
}

for (const theme of ['light', 'dark'] as const) {
  test(
    `desktop, ${theme}: settings toggles show their knob, on the right when on`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        colorScheme: theme,
      });
      const a = await ctx.newPage();
      await setUp(
        a,
        `e2e-switch-thumb-${theme}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      );
      if (theme === 'dark') await expect(a.locator('html')).toHaveClass(/dark/);
      await openSettings(a);
      await settingsTab(a, 'Notifications');
      const on = a.getByRole('switch', { checked: true }).first();
      const off = a.getByRole('switch', { checked: false }).last();
      await expect(on).toBeVisible();
      await expect(off).toBeVisible();
      // The last switch can sit in the settings scroller's bottom fade (a mask over its last 3rem
      // while more follows): without a service worker a "can't show reminders" note pushes it
      // there, and `scrollIntoViewIfNeeded` counts it as in view (CN3wCKCb). Centre both and wait
      // until they're clear of the fades and their thumbs have stopped sliding.
      for (const sw of [on, off]) {
        await sw.evaluate((e) => e.scrollIntoView({ block: 'center' }));
        // Fully drawn: outside every scroll fade's mask (scroll-fade.ts, layout.css `[data-fade]`)
        // and not mid-slide.
        await sw.evaluate(
          (e) =>
            new Promise<void>((done) => {
              const px = (v: string) =>
                parseFloat(v) *
                (v.trim().endsWith('rem')
                  ? parseFloat(getComputedStyle(document.documentElement).fontSize)
                  : 1);
              const clear = () => {
                if (e.querySelector('[data-slot=switch-thumb]')?.getAnimations().length)
                  return false;
                const r = e.getBoundingClientRect();
                for (let s = e.parentElement; s; s = s.parentElement) {
                  if (!('fade' in s.dataset)) continue;
                  const b = s.getBoundingClientRect();
                  const fade = px(getComputedStyle(s).getPropertyValue('--fade'));
                  if ('fadeTop' in s.dataset && r.top < b.top + fade) return false;
                  if ('fadeBottom' in s.dataset && r.bottom > b.bottom - fade) return false;
                }
                return true;
              };
              // Two clear frames in a row: the fades are measured once per frame
              let seen = 0;
              const tick = () =>
                (seen = clear() ? seen + 1 : 0) >= 2 ? done() : requestAnimationFrame(tick);
              requestAnimationFrame(tick);
            }),
        );
      }
      for (const [sw, side] of [
        [on, 'right'],
        [off, 'left'],
      ] as const) {
        const k = await knob(a, sw, side);
        // The knob (≥ ~100 px² of a 16 px disc) sits at one end: that half has pixels unlike the
        // other end's track colour, the other half only few (anti-aliasing).
        const [mine, other] = side === 'right' ? [k.right, k.left] : [k.left, k.right];
        expect(mine, `${side} knob of ${JSON.stringify(k)}`).toBeGreaterThan(100);
        expect(other, `${side} knob of ${JSON.stringify(k)}`).toBeLessThan(mine / 3);
        // Inside its track with track all round (rem sizes at
        // the 17 px root made the knob as tall as the track and pushed it past its end)
        const room = await sw.evaluate((e) => {
          const t = e.getBoundingClientRect();
          const k = e.querySelector('[data-slot=switch-thumb]')!.getBoundingClientRect();
          return Math.min(k.top - t.top, t.bottom - k.bottom, k.left - t.left, t.right - k.right);
        });
        expect(room, `${side}: track around the knob`).toBeGreaterThanOrEqual(1.5);
      }
      await ctx.close();
    },
  );
}
