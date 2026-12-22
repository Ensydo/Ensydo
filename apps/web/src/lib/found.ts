/**
 * The elements in `root` that match `selector`, in the page's order, kept between asks: what
 * measures on every frame of a scroll asked the browser for them each time, and in a long list
 * that searched thousands of elements for the few headings (TvcCSzE8). Searched again only once
 * one came, went or changed whether it matches, so `all()` is always what a search would find.
 *
 * `own`: the attributes of an element `selector` asks about; `around`: those of what it's in.
 */
export function found<T extends Element = HTMLElement>(
  root: Element,
  selector: string,
  { own, around = [] }: { own: string[]; around?: string[] },
): { all: () => readonly T[]; stop: () => void } {
  let kept: Set<T> | null = null;
  let list: readonly T[] = [];
  const holds = (n: Node) =>
    n.nodeType === Node.ELEMENT_NODE &&
    ((n as Element).matches(selector) || !!(n as Element).querySelector(selector));
  /** Whether what's kept no longer holds after `r` */
  const changes = (r: MutationRecord) => {
    if (r.type === 'childList')
      return (
        [...r.addedNodes].some(holds) ||
        // (Moved within `root`, one may no longer match where it is now.)
        (r.removedNodes.length > 0 &&
          list.some((el) => !root.contains(el) || !el.matches(selector)))
      );
    if (around.includes(r.attributeName!)) return true;
    return kept!.has(r.target as unknown as T) !== (r.target as Element).matches(selector);
  };
  const note = (records: MutationRecord[]) => {
    if (kept && records.some(changes)) kept = null;
  };
  const mo = new MutationObserver(note);
  mo.observe(root, { childList: true, subtree: true, attributeFilter: [...own, ...around] });
  return {
    all: () => {
      note(mo.takeRecords());
      if (!kept) {
        list = [...root.querySelectorAll<T>(selector)];
        kept = new Set(list);
      }
      return list;
    },
    stop: () => mo.disconnect(),
  };
}
