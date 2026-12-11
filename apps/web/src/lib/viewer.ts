import type { default as PhotoSwipe, PhotoSwipeOptions } from 'photoswipe';

/**
 * The viewers' black, slightly see-through: the app shows faintly behind a picture, a PDF or a
 * video (ai1LgnJx). PhotoSwipe's `bgOpacity`; FileViewer's `bg-black/90`.
 */
export const VIEWER_BG_OPACITY = 0.9;

/** A picture for the viewer: an object URL and its size in pixels. */
export interface ViewerItem {
  src: string;
  width: number;
  height: number;
  alt: string;
  /** Edit is offered for it (`onedit`) */
  editable?: boolean;
}

/** What the viewer offers for the picture shown; each gets its index */
export interface ViewerActions {
  /** Hands it to another app (where files can be shared: `canShareFiles`) */
  onshare?: (i: number) => void;
  /** (Not for a diagram: there's no file) */
  ondownload?: (i: number) => void;
  onedit?: (i: number) => void;
  onremove?: (i: number) => void;
}

/**
 * Shows pictures full screen with PhotoSwipe (loaded on first use): pinch, double-tap, wheel or
 * click to zoom, drag to pan, swipe or arrow keys to the next one, swipe down or Escape to close.
 * Escape closes only the viewer, not what's underneath, and so does Back on phones and touch
 * screens (the gesture, Android's Back in the app); a swipe up closes it too. `onshare`,
 * `ondownload`, `onedit` (for pictures that are `editable`; the viewer closes) and `onremove` get
 * the index of the picture shown: on a touch screen on a row at the bottom, else at the top.
 * Returns once it's open.
 */
export async function openViewer(
  items: ViewerItem[],
  index: number,
  actions: ViewerActions,
  /** More of PhotoSwipe's options (the /dev/viewer-look lab: `trapFocus` off for its panel) */
  extra: Partial<PhotoSwipeOptions> = {},
): Promise<PhotoSwipe> {
  // (Loaded on first use: the viewer's code stays out of the app's start, start-budget.json.)
  const { openViewer: open } = await import('./viewer-open.js');
  return open(items, index, actions, extra);
}
