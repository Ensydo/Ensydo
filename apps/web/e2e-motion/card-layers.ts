/**
 * The compositor layers of a card in place that went as its motion ended (card-frames.spec.ts, also on
 * the emulator's Chrome with MOTION_ANDROID). See docs/motion.md, "Layers that end with
 * the motion can leave a blank frame".
 */
import type { CDPSession } from '@playwright/test';

export type LayerTree = { backendNodeId?: number; layerId: string }[];

/**
 * Layers of elements inside the card (or sheet) that were there during the motion and aren't at its
 * end, it still open and they still drawn (not the card's own: Chrome keeps a second one for its
 * clip while it moves).
 */
export async function layersGone(
  cdp: CDPSession,
  trees: LayerTree[],
  /** What stays open: the card (card-frames.spec.ts's CARD), or a sheet over it */
  root: string,
) {
  const last = trees.at(-1);
  if (!last) return [];
  const now = new Set(last.map((l) => l.backendNodeId).filter(Boolean));
  const seen = new Set<number>();
  for (const tree of trees.slice(0, -1))
    for (const l of tree)
      if (l.backendNodeId && !now.has(l.backendNodeId)) seen.add(l.backendNodeId);
  const gone: string[] = [];
  for (const backendNodeId of seen) {
    try {
      const { object } = await cdp.send('DOM.resolveNode', { backendNodeId });
      const r = await cdp.send('Runtime.callFunctionOn', {
        objectId: object.objectId!,
        returnByValue: true,
        arguments: [{ value: root }],
        functionDeclaration: `function (root) {
          const card = document.querySelector(root);
          const el = this.nodeType === 1 ? this : this.parentElement;
          if (!card || !el || el === card || !card.contains(el)) return null;
          // (Not drawn any more, e.g. a bar card switched away from: nothing of it can flash.)
          if (!el.checkVisibility()) return null;
          const id = el.dataset.testid ? '[data-testid=' + el.dataset.testid + ']' : el.dataset.probe ? '[data-probe=' + el.dataset.probe + ']' : '';
          return el.tagName.toLowerCase() + id + (el.matches('[data-detail-title]') ? '[data-detail-title]' : '') + (id ? '' : '.' + String(el.className).split(' ').slice(0, 3).join('.'));
        }`,
      });
      if (r.result.value) gone.push(r.result.value as string);
    } catch {
      // Not in the page any more.
    }
  }
  return gone;
}
