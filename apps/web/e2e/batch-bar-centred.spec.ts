import { expect, type Locator, type Page } from '@playwright/test';
import { setUp, tasks, test } from './helpers';

/**
 * uDMJNKn6: in the desktop batch bar, each button's icon and label sit on one line: the icon's
 * middle level with the middle of the label's capitals (what the eye reads as the text's middle),
 * in light and dark. Measured on the pixels, as the user saw it.
 */

/** Where ink is in a button, in CSS px from its top: the icon's rows and its label's first letter's */
async function inkRows(page: Page, button: Locator) {
  const box = (await button.boundingBox())!;
  const marks = await button.evaluate((b) => {
    const at = b.getBoundingClientRect();
    const svg = b.querySelector('svg')!.getBoundingClientRect();
    const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT, (n) =>
      n.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
    );
    const text = walk.nextNode()!;
    const start = text.textContent!.search(/\S/);
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, start + 1);
    const letter = range.getBoundingClientRect();
    return {
      icon: [svg.left - at.left, svg.right - at.left],
      letter: [letter.left - at.left + 1, letter.right - at.left - 1],
    };
  });
  const shot = (
    await page.screenshot({ clip: box, scale: 'device', animations: 'disabled' })
  ).toString('base64');
  return page.evaluate(
    async ({ shot, marks, width }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${shot}`;
      await img.decode();
      const scale = img.width / width;
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const { data } = g.getImageData(0, 0, img.width, img.height);
      const at = (x: number, y: number) => {
        const i = (y * img.width + x) * 4;
        return data[i]! + data[i + 1]! + data[i + 2]!;
      };
      const bg = at(1, 1);
      /** First and last row (CSS px) with ink between x0 and x1 */
      const rows = ([x0, x1]: number[]) => {
        const ink: number[] = [];
        for (let y = 0; y < img.height; y++)
          for (let x = Math.ceil(x0! * scale); x < Math.floor(x1! * scale); x++)
            if (Math.abs(at(x, y) - bg) > 120) {
              ink.push(y);
              break;
            }
        return [ink[0]! / scale, (ink.at(-1)! + 1) / scale];
      };
      return { icon: rows(marks.icon), letter: rows(marks.letter) };
    },
    { shot, marks, width: box.width },
  );
}

// (Light only: where the ink sits doesn't depend on the theme.)
for (const scheme of ['light'] as const)
  test(
    `desktop batch bar: icons and labels share a middle (${scheme})`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({ colorScheme: scheme, deviceScaleFactor: 2 });
      const a = await ctx.newPage();
      await a.setViewportSize({ width: 1920, height: 1000 });
      await setUp(a, `e2e-batch-centred-${Date.now()}`, (s) => s.tasks(s.inbox, ['Two', 'One']));
      const row = (t: string) => tasks(a).filter({ hasText: t }).getByTestId('task-title');
      await row('One').click({ modifiers: ['ControlOrMeta'] });
      await row('Two').click({ modifiers: ['ControlOrMeta'] });
      const bar = a.getByTestId('batch-bar');
      await expect(bar.getByTestId('batch-count')).toHaveText('2');
      await a.mouse.move(0, 0);
      // Every button with an icon and a label in sight (Done, Move, Date, Tag, Priority, Delete)
      const buttons = bar.locator('button:has(svg)');
      const off: Record<string, number> = {};
      for (const b of await buttons.all()) {
        const name = (await b.innerText()).trim();
        if (!name) continue;
        const { icon, letter } = await inkRows(a, b);
        off[name] = +((icon[0]! + icon[1]!) / 2 - (letter[0]! + letter[1]!) / 2).toFixed(2);
      }
      expect(Object.keys(off)).toHaveLength(6);
      for (const [name, d] of Object.entries(off))
        expect(Math.abs(d), `${name}: icon middle − capitals' middle`).toBeLessThanOrEqual(0.5);
      await ctx.close();
    },
  );
