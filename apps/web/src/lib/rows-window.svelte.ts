/** What WindowedRows.svelte shares with the rest of the app. */
import { SvelteSet } from 'svelte/reactivity';

/** Tasks that must be rendered wherever they are in a long list (revealTask: scrolled to). */
export const wanted = new SvelteSet<string>();

/** The task IDs of chunks not rendered now, by their placeholder (see rowIdsInOrder). */
export const hiddenIds = new WeakMap<Element, string[]>();

/**
 * The IDs of the task rows inside `root` in the order shown, rendered or not (a range picked
 * with Shift goes over rows scrolled far away too).
 */
export function rowIdsInOrder(root: ParentNode = document): string[] {
  const ids: string[] = [];
  for (const el of root.querySelectorAll<HTMLElement>('[data-task-id], [data-rows-hidden]')) {
    const hidden = hiddenIds.get(el);
    if (hidden) ids.push(...hidden);
    else if (el.dataset.taskId) ids.push(el.dataset.taskId);
  }
  return ids;
}

/**
 * The row of `el` while it's in a chunk that came in as the list scrolled (`data-rows-late`, a
 * screen ahead of what's in sight) and the browser hasn't drawn it yet (no `data-near`,
 * lib/near.ts): what measures rows (their title's cut, where their details go) waits for it to come
 * near (`whenNear`). Measured at once, a 50-row chunk had all its rows laid out in the frame it came
 * in, though `content-visibility` skips those out of sight (0oEBKe3X). Null: measure now.
 */
export function rowNotDrawn(el: Element): HTMLElement | null {
  if (!el.closest('[data-rows-late]')) return null;
  // (Only rows the browser may skip: `main [data-testid=task]` in layout.css, not drawn in full by
  // a motion, lib/motion/measure.svelte.ts `drawn`. The others would never say they came near.)
  const row = el.closest<HTMLElement>('main [data-testid=task]');
  if (!row || 'near' in row.dataset || row.style.contentVisibility) return null;
  return row;
}
