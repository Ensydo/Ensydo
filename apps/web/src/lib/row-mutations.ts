/**
 * Whether a change to the page is only about a list's rows: a chunk of them built or dropped as the
 * list scrolls (WindowedRows), or something inside a row. What lays out the page around the list
 * (the islands, the glass) needn't look through all of it for those: in a list of thousands of
 * tasks they come on nearly every frame of a scroll (TvcCSzE8).
 */
export function onlyRows(r: MutationRecord): boolean {
  if (r.type === 'attributes') return false;
  const at =
    r.target.nodeType === Node.ELEMENT_NODE ? (r.target as Element) : r.target.parentElement;
  if (at?.closest('[data-rows-chunk], main [data-testid=task]')) return true;
  let boxes = 0;
  for (const nodes of [r.addedNodes, r.removedNodes])
    for (const n of nodes) {
      if (n.nodeType === Node.ELEMENT_NODE) {
        if (!(n as Element).matches('[data-rows-chunk], [data-rows-hidden]')) return false;
        boxes++;
      } else if (n.nodeType === Node.TEXT_NODE && n.nodeValue) return false;
    }
  return boxes > 0;
}

/**
 * A scroll and the rows it brings rest once none came for this long (ms): then all is laid out
 * once more, for what changed meanwhile without saying so (a sidebar resized with the keys, the
 * room Undo leaves at a list's end).
 */
export const ROWS_REST_MS = 200;
