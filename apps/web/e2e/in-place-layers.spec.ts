import { expect, type CDPSession, type Page } from '@playwright/test';
import { addTask, frameLumas, settled, setUp, syncNow, tasks, test } from './helpers';

/**
 * Phones: while a sheet (⋯, Activity, Move to, When) covers a task open in place, the page under
 * it holds little composited area. A long task's card used to keep ~9–20 screens of layers (its
 * scroller's content, the moving parts' own layers) under the Activity sheet; a phone
 * (Galaxy S23+, WebView 156) then left tiles of the sheet undrawn and showed the card through
 * them (F0RPFlqQ).
 */

/** Composited layers that draw something, with their area in CSS px² and who they are. */
async function layerArea(page: Page, cdp: CDPSession) {
  type Layer = {
    layerId: string;
    backendNodeId?: number;
    drawsContent: boolean;
    width: number;
    height: number;
  };
  let latest: Layer[] = [];
  const on = (e: { layers?: Layer[] }) => {
    if (e.layers) latest = e.layers;
  };
  cdp.on('LayerTree.layerTreeDidChange', on);
  await cdp.send('LayerTree.enable');
  // A few frames, so the tree is reported after enabling.
  await page.evaluate(
    () =>
      new Promise<void>((r) => {
        let n = 0;
        const f = () => (++n > 5 ? r() : requestAnimationFrame(f));
        requestAnimationFrame(f);
      }),
  );
  await page.waitForTimeout(300);
  cdp.off('LayerTree.layerTreeDidChange', on);
  let area = 0;
  let card = 0;
  let sheet = 0;
  const parts: string[] = [];
  // Layers without a node of their own (a scroller's content, its scrollbar) are its: the layer
  // before them in paint order.
  let place = '' as 'card' | 'sheet' | '';
  for (const l of latest) {
    if (!l.drawsContent) continue;
    let who = '…';
    if (l.backendNodeId)
      try {
        const { object } = await cdp.send('DOM.resolveNode', { backendNodeId: l.backendNodeId });
        const r = await cdp.send('Runtime.callFunctionOn', {
          objectId: object.objectId!,
          returnByValue: true,
          functionDeclaration:
            'function(){const e=this.nodeType===1?this:this.parentElement;if(!e)return["?",""];return[e.tagName.toLowerCase()+(e.dataset.testid?"["+e.dataset.testid+"]":"")+" "+String(e.className).slice(0,50),e.closest("[data-place-card],[data-float-card]")?"card":e.closest("[data-sheet]")?"sheet":""]}',
        });
        [who, place] = r.result.value as [string, typeof place];
      } catch {
        /* gone meanwhile */
      }
    const a = l.width * l.height;
    area += a;
    if (place === 'card') card += a;
    if (place === 'sheet') sheet += a;
    const { compositingReasonIds: why = [] } = (await cdp.send('LayerTree.compositingReasons', {
      layerId: l.layerId,
    })) as { compositingReasonIds?: string[] };
    parts.push(
      `${place && place + ': '}${who} ${Math.round(l.width)}×${Math.round(l.height)} (${why.join(', ')})`,
    );
  }
  await cdp.send('LayerTree.disable');
  return { under: area - sheet, card, parts };
}

/** Frames darker or brighter than both around them by 12 (of 255): a frame drawn wrong */
const blips = (lumas: number[]) =>
  lumas.flatMap((l, i) => {
    const [a, c] = [lumas[i - 1], lumas[i + 1]];
    if (a === undefined || c === undefined) return [];
    return l < Math.min(a, c) - 12 || l > Math.max(a, c) + 12 ? [`${i}: ${a} → ${l} → ${c}`] : [];
  });

test(
  'phone: a sheet over a long task open in place leaves little composited area',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      hasTouch: true,
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 2.5,
    });
    const a = await ctx.newPage();
    await setUp(a, `e2e-inplace-layers-${Date.now()}`);
    await a.evaluate(() => {
      localStorage.setItem('ensydo:phone-details', '"inline"');
      localStorage.setItem('ensydo:task-details', '"inline"');
    });
    await a.reload();
    await addTask(a, 'Long one');
    await tasks(a).filter({ hasText: 'Long one' }).getByTestId('task-title').click();
    const desk = a.getByTestId('inline-detail').filter({ visible: true });
    // A long description and comments: ~8000 px of card on a phone.
    await desk
      .getByLabel('Description')
      .fill(
        Array.from(
          { length: 120 },
          (_, i) => `Line ${i + 1} of the description, long enough to wrap on a phone screen`,
        ).join('\n'),
      );
    await desk.getByTestId('detail-more').click();
    await a.getByTestId('add-comment').click();
    const input = desk.getByRole('textbox', { name: 'Add a comment' });
    for (let i = 1; i <= 8; i++) {
      await input.fill(`Comment ${i}: a few words, and a few more so that it wraps on a phone`);
      await a.keyboard.press('Enter');
      await expect(desk.getByTestId('comment')).toHaveCount(i);
    }
    await syncNow(a);

    await a.setViewportSize({ width: 390, height: 844 });
    await settled(a);
    // Opened on the phone by a tap, so the open's motion leaves its layers as it does there.
    if (await a.getByTestId('inline-detail').filter({ visible: true }).count()) {
      await a.keyboard.press('Escape');
      await expect(a.getByTestId('inline-detail').filter({ visible: true })).toHaveCount(0);
      await settled(a);
    }
    await tasks(a).filter({ hasText: 'Long one' }).getByTestId('task-title').tap();
    await expect(a.getByTestId('inline-detail').filter({ visible: true })).toBeVisible();
    await settled(a);
    // Scrolled a little way into it, as in a phone screenshot.
    await a
      .getByTestId('inline-scroll')
      .filter({ visible: true })
      .evaluate((s) => s.scrollBy(0, 900));
    await settled(a);

    const cdp = await ctx.newCDPSession(a);
    await cdp.send('DOM.enable');
    const screen = 390 * 844;
    const report = (name: string, r: { under: number; card: number; parts: string[] }) =>
      `${name}: ${(r.under / screen).toFixed(1)} screens under the sheet, the card's ${(r.card / screen).toFixed(1)}\n  ${r.parts.join('\n  ')}`;

    const sheets: [string, () => Promise<void>][] = [
      [
        'more',
        () =>
          a
            .getByTestId('inline-detail')
            .filter({ visible: true })
            .getByTestId('detail-more')
            .click(),
      ],
      [
        'activity',
        async () => {
          await a
            .getByTestId('inline-detail')
            .filter({ visible: true })
            .getByTestId('detail-more')
            .click();
          await a.getByTestId('more-expand').click();
          await a.getByTestId('more-activity').click();
          await expect(a.getByTestId('task-activity')).toBeVisible();
        },
      ],
      [
        'move',
        () =>
          a
            .getByTestId('inline-detail')
            .filter({ visible: true })
            .getByTestId('detail-place')
            .click(),
      ],
      [
        'when',
        () =>
          a
            .getByTestId('inline-detail')
            .filter({ visible: true })
            .getByRole('button', { name: 'When', exact: true })
            .click(),
      ],
    ];
    /** Where the ⋯ sheet's top is, open */
    let moreTop = 0;
    for (const [name, open] of sheets) {
      await open();
      await settled(a);
      await a.waitForTimeout(400);
      if (name === 'more') moreTop = (await a.locator('[data-sheet]').boundingBox())!.y;
      const r = await layerArea(a, cdp);
      console.log(report(name, r));
      // The card: about its own layer (a screen and its shadow), nothing of what it holds. All under
      // the sheet: that, the page's own (its scrollers, the closed drawer) and the backdrop (before:
      // ~13 screens under ⋯, the card's 9).
      // (Its own layer was there to measure.)
      expect(r.card, report(name, r)).toBeGreaterThan(0);
      expect(r.card / screen, report(name, r)).toBeLessThanOrEqual(1.5);
      expect(r.under / screen, report(name, r)).toBeLessThanOrEqual(6);
      // Closed again: Escape until no sheet is left.
      while (await a.locator('[data-sheet]').count()) {
        const n = await a.locator('[data-sheet]').count();
        await a.keyboard.press('Escape');
        await expect(a.locator('[data-sheet]')).toHaveCount(n - 1);
      }
      await settled(a);
    }
    // The card above the ⋯ sheet, frame by frame while the sheet slides in (its layers go once it's
    // there) and out (they come back as it starts to): never a frame of it drawn empty, as the
    // layers folding back drew it at the end of the open on a phone (wIUz2uPa).
    const card = (await a.getByTestId('inline-detail').filter({ visible: true }).boundingBox())!;
    // Only the card: not the sheet over it, whose own fade (a frame ahead of its shade's) read as
    // the card drawn dark when it reached into this (it grew taller than the 420 px this assumed:
    // OcFEZRUP).
    const above = { x: card.x + 8, y: card.y + 8, w: card.width - 16, h: moreTop - card.y - 16 };
    expect(above.h).toBeGreaterThan(40);
    const decoder = await ctx.newPage();
    await a.bringToFront();
    const opening = await frameLumas(a, decoder, cdp, above, () =>
      a.getByTestId('inline-detail').filter({ visible: true }).getByTestId('detail-more').click(),
    );
    await expect(a.locator('html[data-sheets]')).toHaveCount(1);
    const closing = await frameLumas(a, decoder, cdp, above, () => a.keyboard.press('Escape'));
    await expect(a.locator('[data-sheet]')).toHaveCount(0);
    await expect(a.locator('html[data-sheets]')).toHaveCount(0);
    console.log('frames, opening', opening.join(' '), '\nclosing', closing.join(' '));
    // (Enough to tell a frame from those around it: a busy runner sends fewer.)
    expect(opening.length, 'frames while ⋯ opens').toBeGreaterThanOrEqual(3);
    expect(blips(opening), 'a frame drawn wrong while ⋯ opens').toEqual([]);
    expect(blips(closing), 'a frame drawn wrong while ⋯ closes').toEqual([]);

    // Back from under the sheets, the card still scrolls where it was.
    expect(
      await a
        .getByTestId('inline-scroll')
        .filter({ visible: true })
        .evaluate((s) => s.scrollTop),
    ).toBeGreaterThan(800);
    await ctx.close();
  },
);
