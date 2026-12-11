import { rootNumber } from './root-style';

/** A popover's room from the edge of what it lies over (px) */
const POPOVER_MARGIN = 8;

/** The islands from the window's edges (px; islands.css --island-inset) */
export const ISLAND_INSET = 10;

/**
 * How far a popover keeps from the window's edges (its collision padding): 8 px from the edge of
 * what it lies over. On the desktop's desk that's the islands' edge, --island-inset in from the
 * window's: 8 px from the window put a popover on the task panel's edge or past it (the date
 * popover opened in the side panel ended on the panel's right edge).
 */
export function popoverMargin(doc: Document | undefined = globalThis.document): number {
  const html = doc?.documentElement;
  if (!html?.hasAttribute('data-islands') || html.hasAttribute('data-glass-phone'))
    return POPOVER_MARGIN;
  const inset = rootNumber('--island-inset', doc);
  return (Number.isFinite(inset) ? inset : ISLAND_INSET) + POPOVER_MARGIN;
}
