/**
 * The desktop sidebar brings the open place into sight when it changes by other means than a
 * click on it (a link, Undo's Show, a key, the page's start), folded to the strip too (L2Ar5nwD;
 * SidebarColumn calls `follow` for each place, and as the data comes in): its row, or its folded
 * area's or Filters' heading, with a row's room past it for the edge's fade; a row already in
 * sight stays where it is. Again while what's above it still comes in (the page's start), for a
 * second at most or till a hand scrolls it. Loaded on first use, off the start's budget.
 */
const litIn = (s: Element) =>
  s.querySelector('[data-sidebar=menu-button][aria-current=page]') ??
  s.querySelector('[data-open-area] > :first-child, [data-open-filters] > :first-child');

/** Per sidebar column: the place seen last, whether it's in sight, what stops the bringing */
const columns = new WeakMap<Element, { seen: string; done: boolean; stop: () => void }>();

export function follow(column: Element, place: string) {
  let c = columns.get(column);
  if (c?.seen !== place) {
    c?.stop();
    c = { seen: place, done: false, stop: () => {} };
    columns.set(column, c);
  }
  const s = column.querySelector<HTMLElement>('[data-slot=sidebar-content]');
  if (c.done || !s || !litIn(s)) return;
  c.done = true;
  const until = performance.now() + 1000;
  let frame = 0;
  const stop = (c.stop = () => {
    cancelAnimationFrame(frame);
    s.removeEventListener('wheel', stop);
    s.removeEventListener('pointerdown', stop);
  });
  const bring = () => {
    const [b, r] = [s.getBoundingClientRect(), litIn(s)?.getBoundingClientRect()];
    if (r?.height && r.top < b.top - 1) s.scrollTop -= Math.ceil(b.top - r.top + r.height);
    else if (r?.height && r.bottom > b.bottom + 1)
      s.scrollTop += Math.ceil(r.bottom - b.bottom + r.height);
    if (performance.now() < until && s.isConnected) frame = requestAnimationFrame(bring);
    else stop();
  };
  s.addEventListener('wheel', stop, { passive: true });
  s.addEventListener('pointerdown', stop);
  bring();
}
