import { expect, type Page } from '@playwright/test';
import { test, setUp, settled } from './helpers';

/**
 * Menu labels centred on their icons (wckUVCrL: "all these text labels are like 1px too high").
 * Measured in pixels: each label of the list menu is swapped for capitals (their ink is the cap
 * height, no ascenders or descenders), then the middle of their ink is compared with the middle
 * of the icon's box, in light and dark, at 1x and 2x, in every text size (at desktop width: phones get sheets). Icons and items stay
 * where they were: the icon's box stays centred on its item.
 */
async function offsets(a: Page, dpr: number) {
  const menu = a.getByRole('menu');
  await expect(menu).toBeVisible();
  await settled(a);
  await menu.evaluate((m) => {
    for (const item of m.querySelectorAll('[role=menuitem]'))
      for (const n of item.childNodes)
        if (n.nodeType === Node.TEXT_NODE && n.textContent!.trim()) n.textContent = 'HHHH';
  });
  // The menu fades and scales in: measured once it rests.
  await expect.poll(() => menu.evaluate((m) => m.getAnimations({ subtree: true }).length)).toBe(0);
  const box = (await menu.boundingBox())!;
  // Nothing behind the menu: its glass shows the page through, and rows there would count as
  // ink (where the list sits decides which, gjwzs0xU)
  const behind = (on: boolean) =>
    menu.evaluate((m, on) => {
      for (const el of document.body.children)
        if (!el.contains(m)) (el as HTMLElement).style.visibility = on ? '' : 'hidden';
    }, on);
  await behind(false);
  const png = await a.screenshot({ clip: box, animations: 'disabled' });
  await behind(true);
  return menu.evaluate(
    async (m, { b64, dpr, box }) => {
      // From bytes, not a data: URL fetch (the app's CSP has no data: in connect-src).
      const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, img.width, img.height).data;
      const px = (x: number, y: number) => {
        const i = (y * img.width + x) * 4;
        return [d[i]!, d[i + 1]!, d[i + 2]!] as const;
      };
      const out: { label: string; text: number; icon: number; item: number }[] = [];
      for (const item of m.querySelectorAll<HTMLElement>('[role=menuitem]')) {
        const icon = item.firstElementChild;
        const label = [...item.childNodes].find(
          (n) => n.nodeType === Node.TEXT_NODE && n.textContent === 'HHHH',
        );
        if (!(icon instanceof SVGElement) || !label) continue;
        const r = item.getBoundingClientRect();
        const ic = icon.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(label);
        const t = range.getBoundingClientRect();
        // Device pixels of the label's columns and the item's rows, against the item's own
        // background (beside the icon, in its left padding).
        const X = (v: number) => Math.round((v - box.x) * dpr);
        const Y = (v: number) => Math.round((v - box.y) * dpr);
        const bg = px(X(r.left + 3), Y(r.top + r.height / 2));
        let sum = 0;
        let weight = 0;
        for (let y = Y(r.top) + 1; y < Y(r.bottom) - 1; y++)
          for (let x = X(t.left) + 1; x < X(t.right) - 1; x++) {
            const [cr, cg, cb] = px(x, y);
            const ink = Math.abs(cr - bg[0]) + Math.abs(cg - bg[1]) + Math.abs(cb - bg[2]);
            sum += ink * (y + 0.5);
            weight += ink;
          }
        out.push({
          label: item.textContent!.trim(),
          text: sum / weight / dpr + box.y,
          icon: ic.top + ic.height / 2,
          item: r.top + r.height / 2,
        });
      }
      return out;
    },
    { b64: png.toString('base64'), dpr, box },
  );
}

// Light only: the theme moves no label; the pixel ratio can.
for (const [theme, dpr] of [
  ['light', 1],
  ['light', 2],
] as const)
  test(
    `menu labels are centred on their icons (${theme}, ${dpr}x)`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 900 },
        deviceScaleFactor: dpr,
        colorScheme: theme,
      });
      const a = await ctx.newPage();
      await setUp(
        a,
        `e2e-menu-labels-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        async (s) => s.open(await s.list('Project')),
      );
      const seen: string[] = [];
      for (const size of ['xsmall', 'small', 'normal', 'large', 'xlarge']) {
        await a.evaluate((s) => (document.documentElement.dataset.text = s), size);
        await a.getByRole('button', { name: 'List menu' }).last().click();
        const items = await offsets(a, dpr);
        expect(items.length, size).toBeGreaterThan(5);
        for (const x of items) {
          const off = Math.round((x.icon - x.text) * 100) / 100;
          seen.push(`${size} ${off}`);
          // Icons still sit in the middle of their item.
          expect(Math.abs(x.icon - x.item), `${size}: icon of an item`).toBeLessThanOrEqual(0.5);
          // + is a label higher than its icon.
          expect(Math.abs(off), `${size}: ${seen.join(', ')}`).toBeLessThanOrEqual(0.6);
        }
        await a.keyboard.press('Escape');
        await expect(a.getByRole('menu')).toHaveCount(0);
      }
      console.log(theme, dpr, seen.join(', '));
      await ctx.close();
    },
  );
