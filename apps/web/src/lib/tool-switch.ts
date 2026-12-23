import { whenIdle } from './calm';

/**
 * Marks the page while its tool changes, `html[data-tool-switch]`: the page's own glides (its
 * sheet's edge, its colour) don't run for it (redesign.css). On for `ms`, and then until the page
 * is idle: taking the mark off restyles the whole page, and as the app starts the time was up
 * before the first page was painted, so that came first (30–40 ms, zQK6zDIE). Returns what takes
 * it off at once (another tool shown, or the page gone with the app, say logged out: its motion
 * comes back).
 */
export function markToolSwitch(root: HTMLElement, ms: number): () => void {
  let over = false;
  const off = () => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    delete root.dataset.toolSwitch;
  };
  root.dataset.toolSwitch = '';
  const timer = setTimeout(() => whenIdle(off, 1000), ms);
  return off;
}
