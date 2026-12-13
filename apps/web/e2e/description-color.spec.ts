import { expect, type Locator, type Page } from '@playwright/test';
import { settled, setUp, tasks, test } from './helpers';

/**
 * The description's text as drawn: its colour and the inkiest pixel of its glyphs (darkest in
 * light, brightest in dark), from a screenshot of its first line.
 */
async function ink(page: Page, field: Locator, dark: boolean) {
  const text = field.locator('p').first();
  const color = await text.evaluate((el) => getComputedStyle(el).color);
  const shot = await page.screenshot({ clip: (await text.boundingBox())! });
  const inkiest = await page.evaluate(
    async ([b64, dark]) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const g = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, img.width, img.height).data;
      let best = dark ? 0 : 255;
      for (let i = 0; i < d.length; i += 4) {
        const l = (d[i]! + d[i + 1]! + d[i + 2]!) / 3;
        best = dark ? Math.max(best, l) : Math.min(best, l);
      }
      return best;
    },
    [shot.toString('base64'), dark] as const,
  );
  return { color, inkiest };
}

test(
  'phone: the description has the same (darker) text colour open in place as in the sheet, light and dark (jR1eIPxf)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      hasTouch: true,
      viewport: { width: 1280, height: 800 },
    });
    const a = await ctx.newPage();
    await setUp(a, `e2e-desc-color-${Date.now()}`, (s) => s.tasks(s.inbox, ['Shades']));
    await a.setViewportSize({ width: 390, height: 800 });
    const seen: Record<string, { color: string; inkiest: number }> = {};
    for (const [mode, root] of [
      ['sheet', 'task-detail'],
      ['inline', 'inline-detail'],
    ] as const) {
      await a.evaluate((v) => localStorage.setItem('ensydo:phone-details', v), `"${mode}"`);
      await a.reload();
      await tasks(a).filter({ hasText: 'Shades' }).getByTestId('task-title').click();
      const detail = a.getByTestId(root).filter({ visible: true });
      const field = detail.getByLabel('Description');
      if (mode === 'sheet') await field.fill('Pack the good jacket and the charger');
      // Not being edited: as it's read.
      await detail.getByLabel('Title', { exact: true }).click({ position: { x: 6, y: 8 } });
      await expect(field).toContainText('Pack the good jacket');
      for (const scheme of ['light', 'dark'] as const) {
        await a.emulateMedia({ colorScheme: scheme });
        await expect
          .poll(() => a.evaluate(() => document.documentElement.classList.contains('dark')))
          .toBe(scheme === 'dark');
        // The fields' colours fade to the new scheme (transition-colors): measured once done.
        await settled(a);
        seen[`${mode} ${scheme}`] = await ink(a, field, scheme === 'dark');
      }
      await a.emulateMedia({ colorScheme: 'light' });
      await a.keyboard.press('Escape');
      await expect(a.getByTestId(root).filter({ visible: true })).toHaveCount(0);
    }
    for (const scheme of ['light', 'dark']) {
      const sheet = seen[`sheet ${scheme}`]!;
      const inline = seen[`inline ${scheme}`]!;
      expect(inline.color, scheme).toBe(sheet.color);
      // The glyphs as dark (light) or bright (dark) as the sheet's; the old shade (70 %) was
      // ~60 levels off.
      expect(Math.abs(inline.inkiest - sheet.inkiest), scheme).toBeLessThanOrEqual(12);
    }
    await ctx.close();
  },
);
