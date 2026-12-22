/**
 * A list's own "Add a task" (AddRow's `fallback`) goes while the pointer is over a part that has
 * one of its own: marked `data-elsewhere` (layout.css). Was `[data-add-rows]:has(part:hover row)`,
 * which Chrome searched the whole list for on every restyle and every hover (aKZOf0oA).
 */
const PART = '[data-add-group], [data-add-part]';
const OWN = '[data-add-row]:not([data-fallback])';

export function hidesElsewhere(row: HTMLElement) {
  const list = row.closest<HTMLElement>('[data-add-rows]');
  if (!list) return;
  /** The part the pointer was last seen over: looked through once, not on every row passed */
  let last: Element | null = null;
  const at = (target: Element | null) => {
    const part = target?.closest(PART) ?? null;
    if (part === last) return;
    last = part;
    let own = false;
    for (let p = part; p && !own && list.contains(p); p = p.parentElement?.closest(PART) ?? null)
      own = !!p.querySelector(OWN);
    row.toggleAttribute('data-elsewhere', own);
  };
  const over = (e: Event) => at(e.target as Element);
  const leave = () => at(null);
  // (Made while the pointer is already over the list: no event says so.)
  if (list.matches(':hover')) at([...list.querySelectorAll(':hover')].at(-1) ?? null);
  list.addEventListener('pointerover', over, { passive: true });
  list.addEventListener('pointerleave', leave, { passive: true });
  return () => {
    list.removeEventListener('pointerover', over);
    list.removeEventListener('pointerleave', leave);
  };
}
