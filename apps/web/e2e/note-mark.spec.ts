import { expect, type Locator, type Page } from '@playwright/test';
import { setUp, tasks, test, touchAgain } from './helpers';

/**
 * A note's mark is the task checkbox's box as a page (2Iw335zO: an icon that matches the size and shape and color of the checkbox, contains 2-3
 * straight lines and has a dent or a folded corner, otherwise it looks like a checkbox), and a
 * note has a priority that colours it as it does a checkbox and sorts it ("notes can also have
 * priority and change color and sort order depending on it"). Pixels, beside a task's checkbox
 * in the list and in the open note's title row; light and dark, phone and desktop.
 */

type Px = { w: number; h: number; scale: number; d: number[] };

/** A box's pixels (RGB) at the page's scale */
const pixels = async (page: Page, el: Locator): Promise<Px> => {
  const png = (await el.screenshot({ animations: 'disabled' })).toString('base64');
  return page.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    return {
      w: img.width,
      h: img.height,
      scale: devicePixelRatio,
      d: [...g.getImageData(0, 0, img.width, img.height).data],
    };
  }, png);
};

/** The pixel at a point given in a 16 px box's own px (a bigger box scaled) */
const at = (p: Px, x: number, y: number) => {
  const k = p.w / 16;
  const [px, py] = [Math.min(p.w - 1, Math.floor(x * k)), Math.min(p.h - 1, Math.floor(y * k))];
  const i = (py * p.w + px) * 4;
  return [p.d[i]!, p.d[i + 1]!, p.d[i + 2]!];
};
const dist = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));

/** The colour its edge is drawn in: the middle of its left edge */
const edge = (p: Px) => at(p, 1, 8);

/**
 * How much darker than its own stroke colour its darkest spot is (Np1ujXj3: the folder corner lines overlap with the border and, being transparent, change the
 * resulting opacity): the stroke colour is the commonest ink pixel (one far from `bg`); a spot
 * where see-through strokes overlap is inked twice, so further from `bg` than that. Edges'
 * anti-aliasing only comes out nearer `bg`. Where the strokes lie doesn't matter, so a box on a
 * half pixel reads as well as one on whole pixels.
 */
const overInked = (p: Px, bg: number[]) => {
  const counts = new Map<string, number>();
  let far = 0;
  for (let i = 0; i < p.d.length; i += 4) {
    const c = [p.d[i]!, p.d[i + 1]!, p.d[i + 2]!];
    const d = dist(c, bg);
    if (d <= 40) continue;
    far = Math.max(far, d);
    counts.set(c.join(), (counts.get(c.join()) ?? 0) + 1);
  }
  const ink = [...counts]
    .sort((x, y) => y[1] - x[1])[0]![0]
    .split(',')
    .map(Number);
  return far - dist(ink, bg);
};

/**
 * The lines on it: runs of device pixel rows where much of the inside (3 px in from each side)
 * is ink, with how high each is (the folded corner's flap covers less of a row)
 */
const lines = (p: Px, bg: number[]) => {
  const k = p.w / 16;
  const [x0, x1] = [Math.ceil(3 * k), Math.floor(p.w - 3 * k)];
  const runs: number[] = [];
  let inRun = false;
  for (let y = Math.ceil(3 * k); y < p.h - 3 * k; y++) {
    let ink = 0;
    for (let x = x0; x < x1; x++) {
      const i = (y * p.w + x) * 4;
      if (dist([p.d[i]!, p.d[i + 1]!, p.d[i + 2]!], bg) > 40) ink++;
    }
    const isLine = ink >= 0.4 * (x1 - x0);
    if (isLine && !inRun) runs.push(0);
    if (isLine) runs[runs.length - 1]!++;
    inRun = isLine;
  }
  return runs;
};

/** The page's colour beside a box: a few px left of its middle */
const under = async (page: Page, b: { x: number; y: number; height: number }) => {
  const png = await page.screenshot({
    clip: { x: b.x - 5, y: b.y + b.height / 2 - 1, width: 2, height: 2 },
    scale: 'css',
  });
  return page.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, png.toString('base64'));
};

/** `mark` (a note's) looks like `box` (a task's checkbox beside it), folded, with lines on it */
const looksLike = async (where: string, page: Page, box: Locator, mark: Locator) => {
  const [b, n] = [(await box.boundingBox())!, (await mark.boundingBox())!];
  expect(Math.abs(n.width - b.width), `${where}: width as the checkbox's`).toBeLessThan(0.5);
  expect(Math.abs(n.height - b.height), `${where}: height as the checkbox's`).toBeLessThan(0.5);
  const [pb, pn] = [await pixels(page, box), await pixels(page, mark)];
  // What's behind both: the row just left of the checkbox
  const bg = await under(page, b);
  expect(dist(edge(pn), edge(pb)), `${where}: edge drawn as the checkbox's`).toBeLessThan(16);
  expect(overInked(pn, bg), `${where}: one even colour, the crease too`).toBeLessThan(6);
  expect(dist(edge(pb), bg), `${where}: (the checkbox's edge seen)`).toBeGreaterThan(40);
  expect(lines(pb, bg), `${where}: an open task's box is empty`).toEqual([]);
  const found = lines(pn, bg);
  expect(found.length, `${where}: lines on the note (${found})`).toBeGreaterThanOrEqual(2);
  expect(found.length, `${where}: lines on the note (${found})`).toBeLessThanOrEqual(3);
  for (const h of found)
    expect(h, `${where}: a line, not a block`).toBeLessThanOrEqual(2 * pn.scale);
  // Its top right corner folded down: where the checkbox has its top right corner, no edge on the
  // note (on the box's round corner: about a third of its size, its straight top edge ends before the fold)
  expect(dist(at(pb, 13, 1.2), bg), `${where}: the checkbox's corner`).toBeGreaterThan(40);
  expect(dist(at(pn, 13, 1.2), bg), `${where}: the note's corner folded`).toBeLessThan(25);
};

// (Each layout once, one in each theme. The desktop's also checks the order by priority and the
// menu's priority, so it isn't only a visual check.)
for (const [theme, phone] of [
  ['light', false],
  ['dark', true],
] as const)
  test(
    `${phone ? 'phone' : 'desktop'}, ${theme}: a note's mark is the checkbox as a folded page, coloured and sorted by priority`,
    { tag: phone ? '@visual' : [] },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        ...(phone
          ? {
              hasTouch: true,
              isMobile: true,
              deviceScaleFactor: 3,
              viewport: { width: 390, height: 800 },
            }
          : { deviceScaleFactor: 2, viewport: { width: 1280, height: 800 } }),
        colorScheme: theme,
      });
      const a = await ctx.newPage();
      await setUp(a, `e2e-note-mark-${phone ? 'p' : 'd'}-${theme}-${Date.now()}`, async (s) => {
        const list = await s.list('Mixed', {
          tasks: [
            'A task',
            { title: 'A note', kind: 'note', body: 'Some words.' },
            { title: 'Urgent task', priority: 3 },
            { title: 'Urgent note', kind: 'note', priority: 3 },
          ],
        });
        await s.set(list, { view: { group: 'none', sort: 'priority', dir: 'asc' } });
        s.open(list);
      });
      if (phone) await touchAgain(a);
      if (theme === 'dark') await expect(a.locator('html')).toHaveClass(/dark/);
      const row = (title: string) => tasks(a).filter({ hasText: title });
      const markOf = (title: string) =>
        row(title).getByTestId('note-icon').getByRole('img', { name: 'Note' });

      // Sorted by priority, the high note with the high task
      await expect(tasks(a)).toHaveText([/Urgent task/, /Urgent note/, /A task/, /A note/]);
      await looksLike('list', a, row('A task').getByRole('checkbox'), markOf('A note'));
      // High priority: as red as a high task's checkbox
      const [high, plain, red] = [
        await pixels(a, row('Urgent task').getByRole('checkbox')),
        await pixels(a, row('A task').getByRole('checkbox')),
        await pixels(a, markOf('Urgent note')),
      ];
      expect(dist(edge(red), edge(high)), "high note: the high checkbox's colour").toBeLessThan(16);
      expect(dist(edge(red), edge(plain)), 'high note: not the plain colour').toBeGreaterThan(40);
      expect(
        overInked(red, await under(a, (await markOf('Urgent note').boundingBox())!)),
        'high note: one even colour',
      ).toBeLessThan(6);

      // The open note's title row: the mark as big and drawn as the open task's checkbox there
      const open = async (title: string) => {
        const text = row(title).getByText(title, { exact: true });
        if (phone) await text.tap();
        else await text.click();
        const head = a.getByTestId('detail-title-row').filter({ visible: true }).first();
        await expect(head).toBeVisible();
        return head;
      };
      const closeIt = async () => {
        if (phone) await a.goBack();
        else await a.keyboard.press('Escape');
        await expect(a.getByTestId('detail-title-row').filter({ visible: true })).toHaveCount(0);
      };
      const taskBox = (await open('A task')).getByRole('checkbox');
      const [boxAt, boxPx] = [(await taskBox.boundingBox())!, await pixels(a, taskBox)];
      await closeIt();
      const markEl = (await open('A note')).locator('[data-note-icon]');
      const m = (await markEl.boundingBox())!;
      expect(Math.abs(m.width - boxAt.width), "open: width as the checkbox's").toBeLessThan(0.5);
      expect(Math.abs(m.height - boxAt.height), 'open: height').toBeLessThan(0.5);
      const pm = await pixels(a, markEl);
      expect(dist(edge(pm), edge(boxPx)), "open: edge as the checkbox's").toBeLessThan(16);
      const page = await under(a, m);
      expect(overInked(pm, page), 'open: one even colour, the crease too').toBeLessThan(6);
      const found = lines(pm, page);
      expect(found.length, `open: lines (${found})`).toBeGreaterThanOrEqual(2);
      expect(found.length, `open: lines (${found})`).toBeLessThanOrEqual(3);
      expect(dist(at(pm, 13.5, 1), page), 'open: corner folded').toBeLessThan(25);
      await closeIt();

      if (!phone) {
        // A priority from the note's menu: it turns red and moves up among the high ones
        await row('A note').click({ button: 'right' });
        await a.getByRole('menuitemradio', { name: 'High' }).click();
        await expect(markOf('A note')).toHaveAttribute('data-priority', '3');
        await expect(tasks(a).last()).toContainText('A task');
        expect(dist(edge(await pixels(a, markOf('A note'))), edge(high))).toBeLessThan(16);
      }
      await ctx.close();
    },
  );
