import { isNative } from './native/platform.js';

/**
 * A link's click in the app (the sidebar's items and tools): a plain click does `go`, as
 * a button would; with Ctrl/⌘, Shift or Alt held the browser does its own (a new tab or
 * window), and a middle click never comes here (auxclick). The Android app has no tabs: always
 * `go` there.
 */
export function inApp(go: () => void) {
  return (e: MouseEvent) => {
    if (!isNative && (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return;
    e.preventDefault();
    go();
  };
}

/** Opens a link of the app in a new tab (the right-click menu's Open in new tab) */
export function openInNewTab(href: string) {
  window.open(href, '_blank', 'noopener');
}
