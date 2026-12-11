/**
 * Whether the page was in the background (another app or tab, a locked phone) or frozen at some
 * point since a moment (`performance.now()`). Timers and requests stop there, so how long something
 * took then says nothing about the app. Before this module loaded: the browser's
 * 'visibility-state' entries (Chromium), and a page that opened in the background counts from 0.
 */
const openedHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
let lastHidden = openedHidden ? 0 : -Infinity;
/** When a page that opened in the background first came to the foreground (firstShown) */
let shownAt: number | undefined;
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') lastHidden = performance.now();
    else if (openedHidden) shownAt ??= performance.now();
  });
  // A page the browser froze (Page Lifecycle: a tab left in the background, a phone saving power)
  // stood still too; it may come back without ever having been hidden.
  document.addEventListener('resume', () => (lastHidden = performance.now()));
}

const hiddenEntry = (since: number) => {
  try {
    return performance
      .getEntriesByType('visibility-state')
      .some((e) => e.name === 'hidden' && e.startTime >= since);
  } catch {
    return false;
  }
};

export const hiddenSince = (since: number): boolean =>
  document.visibilityState === 'hidden' || lastHidden >= since || hiddenEntry(since);

/**
 * When the page, opened in the background (the desktop app at login, an update's reload in a
 * background tab), first came to the foreground (ms since the navigation); undefined while it
 * hasn't, or when it opened in the foreground. Before this module loaded: the browser's
 * 'visibility-state' entries (Chromium).
 */
export function firstShown(): number | undefined {
  try {
    const entries = performance.getEntriesByType('visibility-state');
    if (entries[0]?.name === 'hidden') {
      const shown = entries.find((e) => e.name === 'visible');
      if (shown) return shown.startTime;
    }
  } catch {
    // (No such entries: this module's own listener.)
  }
  return shownAt;
}
