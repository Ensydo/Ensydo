import type { default as PhotoSwipe, PhotoSwipeOptions } from 'photoswipe';
import { backCloses, backEntry } from './back.svelte.js';
import { holdDarkBars } from './dark-bars.js';
import { m } from './i18n';
import { touchOnly } from './pointer.js';
import { VIEWER_BG_OPACITY, type ViewerActions, type ViewerItem } from './viewer.js';

/* The pictures' viewer itself (lib/viewer.ts `openViewer` loads this on first use, so its
   icons and buttons stay out of the app's start: start-budget.json, bekZmSxz). */

// Lucide's icons, as PhotoSwipe takes its buttons as HTML: thin line icons like the rest of the
// app instead of PhotoSwipe's thick filled ones (bekZmSxz). Their size and stroke are viewer.css's.
const icon = (paths: string) =>
  `<svg class="viewer-icn" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const CLOSE = icon('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>');
// (zoom-in; PhotoSwipe hides `pswp__zoom-icn-bar-v` once zoomed in: zoom-out)
const ZOOM = icon(
  '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/><path d="M8 11h6"/><path class="pswp__zoom-icn-bar-v" d="M11 8v6"/>',
);
const PREV = icon('<path d="m15 18-6-6 6-6"/>');
const NEXT = icon('<path d="m9 18 6-6-6-6"/>');
const SHARE = icon(
  '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/>',
);
const DOWNLOAD = icon(
  '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
);
const PENCIL = icon(
  '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
);
const TRASH = icon(
  '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
);

/** One of the viewer's actions on the picture shown */
interface Action {
  name: string;
  label: string;
  /** Under its icon on the bottom row, when `label` is too long for it */
  short?: string;
  html: string;
  onClick: (pswp: PhotoSwipe) => void;
  /** Offered for this picture (Edit: only the ones it can edit) */
  shown?: (i: number) => boolean;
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
  const [{ default: PhotoSwipe }] = await Promise.all([
    import('photoswipe'),
    import('photoswipe/style.css'),
    import('./viewer.css'),
  ]);
  const pswp = new PhotoSwipe({
    dataSource: items,
    index,
    bgOpacity: VIEWER_BG_OPACITY,
    wheelToZoom: true,
    showHideAnimationType: 'fade',
    closeTitle: m.viewer_close(),
    zoomTitle: m.viewer_zoom(),
    arrowPrevTitle: m.viewer_previous(),
    arrowNextTitle: m.viewer_next(),
    errorMsg: m.attachment_load_failed(),
    indexIndicatorSep: ' / ',
    closeSVG: CLOSE,
    zoomSVG: ZOOM,
    arrowPrevSVG: PREV,
    arrowNextSVG: NEXT,
    // No room kept for the bars: a picture fits the whole screen, in its middle, and a tall one (a
    // screenshot) takes the full width up to the screen's height, under the buttons (bekZmSxz). PhotoSwipe's default padding is none.
    ...extra,
  });
  const list: Action[] = [];
  if (actions.onshare)
    list.push({
      name: 'share',
      label: m.attachment_share(),
      html: SHARE,
      onClick: (p) => actions.onshare!(p.currIndex),
    });
  if (actions.onedit)
    list.push({
      name: 'edit',
      label: m.picture_edit(),
      short: m.viewer_label_edit(),
      html: PENCIL,
      shown: (i) => !!items[i]?.editable,
      onClick: (p) => {
        const i = p.currIndex;
        p.close();
        actions.onedit!(i);
      },
    });
  if (actions.ondownload)
    list.push({
      name: 'download',
      label: m.attachment_download(),
      html: DOWNLOAD,
      onClick: (p) => actions.ondownload!(p.currIndex),
    });
  if (actions.onremove)
    list.push({
      name: 'remove',
      label: m.attachment_remove(),
      short: m.viewer_label_remove(),
      html: TRASH,
      onClick: (p) => {
        const i = p.currIndex;
        p.close();
        actions.onremove!(i);
      },
    });
  /** Hidden on the pictures it isn't for, as the viewer goes from one to the next */
  const follow = (el: HTMLElement, a: Action, p: PhotoSwipe) => {
    if (!a.shown) return;
    const show = () => (el.hidden = !a.shown!(p.currIndex));
    show();
    p.on('change', show);
  };
  // On a touch screen the actions sit on a row at the bottom, in the thumb's reach, each with its
  // name under it; Close stays at the top right (5flV9Rrl, bekZmSxz). With a mouse, all
  // at the top.
  const bottom = touchOnly() && list.length > 0;
  pswp.on('uiRegister', () => {
    if (bottom) {
      pswp.ui?.registerElement({
        name: 'actions',
        appendTo: 'root',
        order: 9,
        isButton: false,
        onInit: (el, p) => {
          el.dataset.testid = 'viewer-actions';
          for (const a of list) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `pswp__action pswp__action--${a.name}`;
            b.title = a.label;
            b.setAttribute('aria-label', a.label);
            b.innerHTML = a.html;
            const name = document.createElement('span');
            name.className = 'pswp__action-label';
            name.ariaHidden = 'true';
            name.textContent = a.short ?? a.label;
            b.append(name);
            b.addEventListener('click', () => a.onClick(p));
            follow(b, a, p);
            el.append(b);
          }
        },
      });
      return;
    }
    // (Edit and Remove after the loading indicator (7), whose margin pushes them to the right
    // with the others; at 6 Edit sat alone on the left, w0R3Voru. Download at 8.)
    for (const a of list)
      pswp.ui?.registerElement({
        name: a.name,
        title: a.label,
        ariaLabel: a.label,
        order: a.name === 'download' || a.name === 'share' ? 8 : 7,
        isButton: true,
        html: a.html,
        onInit: (el, p) => follow(el, a, p),
        onClick: (_e, _el, p) => a.onClick(p),
      });
  });
  // The details (a sheet, a panel) close on Escape too: let it reach only the viewer.
  const escape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    pswp.close();
  };
  window.addEventListener('keydown', escape, true);
  const bars = holdDarkBars();
  pswp.on('destroy', () => {
    window.removeEventListener('keydown', escape, true);
    bars();
  });
  pswp.init();
  if (backCloses() || touchOnly()) {
    // PhotoSwipe ignores close() while it's still opening: then once it's open.
    const back = () => {
      if (pswp.opener.isOpening) pswp.on('openingAnimationEnd', () => pswp.close());
      else pswp.close();
    };
    pswp.on('close', backEntry(back));
  }
  return pswp;
}
