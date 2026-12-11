/**
 * The preload's half of the title bar (src/titlebar.ts): the page's colour under the window
 * buttons, reported to the main process, which colours them to match. In the page, so nothing of
 * Node's here (the preload is sandboxed).
 */

/** `rgb()`/`rgba()` as the canvas reads back a colour, as `#rrggbb` (null for anything else) */
export function rgbToHex(css: string): string | null {
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(css.trim());
  if (!m || (m[4] !== undefined && Number(m[4]) < 1)) return null;
  return `#${[m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The page's colour under the window buttons (the preload, in the page), as `#rrggbb`: the first
 * opaque background from the app's shell up (the desk; on phones the page), before the app the
 * element there (the start's skeleton, the start screen). Not what's there in the app: a
 * dialog's scrim would give the page's colour behind it. Computed colours can be in any space
 * (oklab for the desk): a canvas turns them into sRGB. Null where nothing opaque is there yet.
 */
export function pageColour(doc: Document, win: Window): string | null {
  let el =
    doc.querySelector('[data-slot=sidebar-wrapper]') ?? doc.elementFromPoint(win.innerWidth - 1, 1);
  const ctx = doc.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  for (; el; el = el.parentElement) {
    const bg = win.getComputedStyle(el).backgroundColor;
    if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') continue;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    // Translucent (a dimming layer, a tint): what's under it shows the band's colour.
    if (a !== 255) continue;
    return rgbToHex(`rgb(${r}, ${g}, ${b})`);
  }
  return null;
}

/**
 * Reports the page's colour under the window buttons whenever it may have changed: the theme or
 * the layout (attributes on <html>, the theme colour), the window's size, the band coming back
 * after full screen. Once per change, when the page is idle; only while the window has the band.
 */
export function watchPageColour(doc: Document, win: Window, report: (colour: string) => void) {
  const overlay = (
    win.navigator as Navigator & { windowControlsOverlay?: EventTarget & { visible: boolean } }
  ).windowControlsOverlay;
  if (!overlay) return;
  let last: string | null = null;
  let queued = false;
  const check = () => {
    queued = false;
    if (!overlay.visible || doc.visibilityState !== 'visible') return;
    const colour = pageColour(doc, win);
    if (colour && colour !== last) report((last = colour));
  };
  const queue = () => {
    if (queued) return;
    queued = true;
    win.requestIdleCallback(check, { timeout: 300 });
  };
  overlay.addEventListener('geometrychange', queue);
  doc.addEventListener('visibilitychange', queue);
  const watch = () => {
    const observer = new MutationObserver(queue);
    observer.observe(doc.documentElement, {
      attributes: true,
      attributeFilter: [
        'class',
        'data-islands',
        'data-glass-phone',
        'data-shell',
        'data-light-bg',
        'data-dark-bg',
      ],
    });
    // The theme colour, and the start's skeleton giving way to the app or a login
    observer.observe(doc.head, { subtree: true, attributes: true, attributeFilter: ['content'] });
    observer.observe(doc.body, { childList: true });
    queue();
  };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', watch, { once: true });
  else watch();
}
