/**
 * Numbers from the root element's computed style (its font size, an inherited custom property),
 * kept until something could change them: the root's attributes (its classes, inline style, a
 * setting or a tuner's layout) or the window's size. Read in the middle of an update, as a menu or
 * dialog opens, the root's style restyled the whole page before its first frame (a dropdown's
 * margin, a menu's pop: TcoZlWCe). (Changes are seen as the observer reports them, after the task
 * that made them: a read in that same task still gets the value from before.)
 */
const kept = new Map<string, number>();
let watched = false;

function watch(doc: Document) {
  if (watched) return;
  watched = true;
  const forget = () => kept.clear();
  new MutationObserver(forget).observe(doc.documentElement, { attributes: true });
  // (Styles added or rewritten later: a route's CSS, a tuner's root font size)
  if (doc.head)
    new MutationObserver(forget).observe(doc.head, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  doc.defaultView?.addEventListener('resize', forget);
  // (A stylesheet loaded later, a font size setting's: nothing above says so.)
  doc.fonts?.addEventListener?.('loadingdone', forget);
}

/** The root's `property` (e.g. `font-size`, `--island-inset`) as a number (px), NaN without one */
export function rootNumber(property: string, doc: Document | undefined = globalThis.document) {
  if (!doc?.documentElement || typeof MutationObserver === 'undefined') return NaN;
  // (Another document, a lab's frame: read as it is, not from the app's numbers.)
  if (doc !== globalThis.document)
    return parseFloat(
      (doc.defaultView ?? globalThis)
        .getComputedStyle(doc.documentElement)
        .getPropertyValue(property),
    );
  watch(doc);
  const known = kept.get(property);
  if (known !== undefined) return known;
  const value = parseFloat(getComputedStyle(doc.documentElement).getPropertyValue(property));
  if (Number.isFinite(value)) kept.set(property, value);
  return value;
}
