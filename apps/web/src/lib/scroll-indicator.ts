/** The smallest thumb, so a long view's stays easy to see */
export const MIN_THUMB = 36;

/**
 * A phone view's scroll indicator (ScrollIndicator.svelte, YfRgQ4nY): its track runs from `top`
 * to `bottom` (px on the screen, between the glass header and the nav pill), its thumb as long as
 * the share of the content in sight, at least `MIN_THUMB` (and at most the track). Null when
 * there's nothing to scroll or no room for a track.
 */
export function scrollThumb(p: {
  top: number;
  bottom: number;
  viewport: number;
  content: number;
}): { top: number; track: number; thumb: number } | null {
  const track = p.bottom - p.top;
  if (p.content <= p.viewport + 1 || track < MIN_THUMB) return null;
  const thumb = Math.min(track, Math.max(MIN_THUMB, (track * p.viewport) / p.content));
  return { top: p.top, track, thumb };
}
