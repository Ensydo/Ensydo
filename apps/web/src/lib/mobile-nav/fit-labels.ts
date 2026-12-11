/**
 * The bar's names when they don't fit their buttons (a big font size on a narrow phone, sxMMh4jY):
 * `data-icons-only` on the row, and its CSS (MobileNav) shows only the icons, the open tab keeping
 * its name. Hidden names keep their width, so they're measured the same either way.
 */
/** Room a name keeps from its button's edges, both sides together */
const ROOM_PX = 8;

export function fitBarLabels(row: HTMLElement) {
  const labels = () => Array.from(row.querySelectorAll<HTMLElement>('.pill-label'));
  const range = document.createRange();
  const check = () => {
    const tight = labels().some((label) => {
      const button = label.parentElement;
      // (A hidden button, e.g. under the batch bar, doesn't count.)
      if (!button?.offsetParent) return false;
      // The text's own width, cut off or not; the buttons sit edge to edge, so names that only
      // just fit run into each other ("TodaySearchBrowse"): some room on each side.
      range.selectNodeContents(label);
      return range.getBoundingClientRect().width + ROOM_PX > button.clientWidth;
    });
    if (tight) row.dataset.iconsOnly = '';
    else delete row.dataset.iconsOnly;
  };
  const resized = new ResizeObserver(check);
  const watch = () => {
    resized.disconnect();
    resized.observe(row);
    for (const label of labels()) resized.observe(label);
  };
  // A name changed (another place in a slot, the language) or a button came or went.
  const changed = new MutationObserver(() => {
    watch();
    check();
  });
  changed.observe(row, { childList: true, characterData: true, subtree: true });
  watch();
  check();
  let live = true;
  void document.fonts?.ready.then(() => live && check());
  return () => {
    live = false;
    resized.disconnect();
    changed.disconnect();
    delete row.dataset.iconsOnly;
  };
}
