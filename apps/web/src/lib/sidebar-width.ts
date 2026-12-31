/**
 * Desktop: the sidebar's width, dragged by its edge (Z4RkW8M7):
 * per device (`prefs`), double-click on the edge goes back to the default. Dragged well past the
 * narrowest, it folds away.
 *
 * Since the tool rail went into the sidebar the width is the whole sidebar's: its
 * head (the account, search, Updates and Tasks · Habits · Calendar) and the lists. The narrowest
 * is 270 (with the 12 px padding), and the
 * default stays 20 px wider than it (290).
 *
 * All of these are widths at the normal text size; `sidebarScale` is what they're shown at.
 */
export const SIDEBAR_DEFAULT = 290;
export const SIDEBAR_MIN = 270;
export const SIDEBAR_MAX = 480;
/** Dragged this far past the narrowest, the sidebar folds away. */
export const SIDEBAR_FOLD_PAST = 72;
/** The tool rail that used to stand beside the sidebar (px): a width saved before is this wider now */
export const OLD_RAIL = 64;

/** A width as the sidebar shows it: the default when there's none (or a broken one), else clamped. */
export function sidebarWidth(w: number | null | undefined): number {
  if (typeof w !== 'number' || !Number.isFinite(w)) return SIDEBAR_DEFAULT;
  return Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)));
}

/**
 * How much wider the sidebar is for a larger text size set in the browser (its words had the room of
 * half as many at 200 %, bOl5nuCD). `rem`: the root's font size (px). The app's own text sizes end
 * at 18 and the browsers' next one up is 20: those of the app alone leave it as it is.
 */
export const sidebarScale = (rem: number) => (rem >= 20 ? rem / 16 : 1);
/** The px a width is shown at (whole ones, as the boxes are measured; #boot-shell does the same) */
export const shownWidth = (w: number, scale: number) => Math.round(w * scale);

/** Where a drag that started at `from` is with the pointer `dx` px further: a width, or folded. */
export function draggedWidth(from: number, dx: number): number | 'fold' {
  const x = from + dx;
  if (x < SIDEBAR_MIN - SIDEBAR_FOLD_PAST) return 'fold';
  return sidebarWidth(x);
}

/**
 * The width saved before the rail went (`ensydo:sidebar-width`, the column beside the rail), as the
 * whole sidebar's: the rail's width more, so the list keeps its place. Null when none was saved.
 */
export function fromRailWidth(saved: string | null): number | null {
  if (saved === null) return null;
  let w: unknown;
  try {
    w = JSON.parse(saved);
  } catch {
    return null;
  }
  return typeof w === 'number' && Number.isFinite(w) && w > 0 ? w + OLD_RAIL : null;
}
