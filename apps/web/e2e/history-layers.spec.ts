import { expect, type CDPSession, type Page } from '@playwright/test';
import { createComment } from '@ensydo/kernel';
import { setUp, test } from './helpers';

/**
 * History's Activity tab with a long timeline holds a handful of composited layers, also with
 * search open over it (1QTuqm3e, XJoRyfHI). Every avatar's ring was drawn with a blend mode
 * (shadcn's `after:mix-blend-darken`), which Chromium can't merge into a shared layer: each
 * avatar became a layer of its own and the rest of its row another, ~130 on a long History.
 * Brave on a Mac then left most of them undrawn (rows without their text, a blank search
 * dialog), which no headless browser shows; the layer count is what a test can see.
 */

// Full Chromium, as the user's browsers: the headless shell composites a blend mode with the rest
// (11 layers there before the fix too).
test.use({ channel: 'chromium' });

/** Composited layers that draw something, and who they are (for the failure message). */
async function layers(page: Page, cdp: CDPSession) {
  type Layer = { layerId: string; backendNodeId?: number; drawsContent: boolean };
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
  const parts: string[] = [];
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
            'function(){const e=this.nodeType===1?this:this.parentElement;return e?e.tagName.toLowerCase()+(e.dataset.slot?"["+e.dataset.slot+"]":"")+" "+String(e.className).slice(0,40):"?"}',
        });
        who = r.result.value as string;
      } catch {
        /* gone meanwhile */
      }
    parts.push(who);
  }
  await cdp.send('LayerTree.disable');
  // (No layer at all: the tree was never reported, and few of them would prove nothing.)
  expect(parts.length, 'layers reported').toBeGreaterThan(0);
  return parts;
}

test(
  'History with a long timeline, and search over it, stay a few composited layers',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      // A high-DPI screen (a Mac's: 2): Chromium scrolls the view on the compositor there, and
      // a scroller of its own is where the rows' layers split up (at 1, 10 layers before too).
      deviceScaleFactor: 2,
      colorScheme: 'dark',
    });
    const a = await ctx.newPage();
    await setUp(a, `e2e-history-layers-${Date.now()}`, async (s) => {
      const list = await s.list('Projects', {
        tasks: Array.from({ length: 40 }, (_, i) => `Task ${i + 1}`),
      });
      // Comments on the newest too: search's recent tasks then say who commented, with an avatar.
      for (let i = 31; i <= 40; i++)
        await createComment(s.engine, list.tasks[`Task ${i}`]!, {
          body: 'Noted',
          author: s.userId,
        });
      s.open('/activity');
    });
    // One card per task and the list's own (vdCQhbAj); the cards come in a few at a time.
    const cards = a.getByTestId('feed-card');
    await expect.poll(() => cards.count()).toBeGreaterThanOrEqual(41);
    await expect(cards.first().locator('[data-slot=avatar]').first()).toBeVisible();
    const cdp = await ctx.newCDPSession(a);

    // About 130 before (two per row); 13 once a ring no longer blends.
    const page = await layers(a, cdp);
    expect.soft(page.length, page.join('\n')).toBeLessThanOrEqual(25);

    // Search over it: its recent tasks, each with who changed it last.
    await a.getByTestId('sidebar-search').click();
    const popup = a.getByTestId('search-dialog');
    await expect(popup.getByTestId('search-input')).toBeFocused();
    await expect(
      popup.getByTestId('search-recent-change').locator('[data-slot=avatar]'),
    ).not.toHaveCount(0);
    await a.waitForTimeout(500);
    const searching = await layers(a, cdp);
    expect.soft(searching.length, searching.join('\n')).toBeLessThanOrEqual(30);
    await ctx.close();
  },
);
