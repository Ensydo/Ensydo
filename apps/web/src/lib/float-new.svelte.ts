/**
 * A new task written in the open task's card over the list (L2LOsbUH, FloatNewCards): the one
 * added, by the key of its card, until its row comes (NewTaskCard's mark in the list goes with the
 * same update, so the rows below move once, by what the row takes more than the mark).
 */
export const floatAdded = $state<{ key: number | null; id: string | null }>({
  key: null,
  id: null,
});

/**
 * A row's room in the list and its title's top in it (px): the smallest step between the rows
 * on screen (a one-line row and its gap), for a mark that keeps a new task's place.
 */
export function rowRoom() {
  const rows = [...document.querySelectorAll<HTMLElement>('main [data-task-id]')].filter(
    (r) =>
      !r.parentElement?.closest('[data-task-id]') &&
      !r.closest('[data-float-card]') &&
      r.querySelector('[data-testid=task-title]'),
  );
  let room = Infinity;
  let title = 10;
  for (let i = 0; i < Math.min(rows.length, 12); i++) {
    const r = rows[i]!.getBoundingClientRect();
    const next = rows[i + 1]?.getBoundingClientRect();
    const step = next && next.top > r.top ? next.top - r.top : r.height;
    if (step > 0 && step < room) {
      room = step;
      title =
        rows[i]!.querySelector('[data-testid=task-title]')!.getBoundingClientRect().top - r.top;
    }
  }
  return { room: Number.isFinite(room) ? Math.round(room) : 40, title: Math.round(title) };
}
