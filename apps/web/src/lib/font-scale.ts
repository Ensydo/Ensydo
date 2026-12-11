/**
 * The phone's font size as the page sees it (sxMMh4jY): Android's WebView zooms every font size by
 * it, px ones too. app.html measures it into `<html data-font-scale>`; 1 where nothing zooms.
 * A size written in px shows `fontScale()` times larger, so one meant to show at S is S / f.
 */
export function fontScale(root: HTMLElement = document.documentElement): number {
  const f = Number(root.dataset.fontScale);
  return f > 0 ? f : 1;
}
