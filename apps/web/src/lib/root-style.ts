/**
 * Numbers from the root element's computed style (its font size, an inherited custom property),
 * kept until something could change them: the root's attributes (its classes, inline style, a
 * setting or a tuner's layout) or the window's size. Read in the middle of an update, as a menu or
 * dialog opens, the root's style restyled the whole page before its first frame (a dropdown's
 * margin, a menu's pop: TcoZlWCe). (Changes are seen as the observer reports them, after the task
 * that made them: a read in that same task still gets the value from before.)
 *
 * Forgotten, the numbers asked for before are read again after the next frame, when the page's
 * styles are up to date and reading them costs nothing: the root's attributes change with most
 * clicks that switch views (`data-writing`, `data-tool-switch`…), and the next click's first read
 * restyled the whole old page before the new one was built (screenRows: ~110 ms at 4× CPU when
 * Updates opened).
 */
const kept = new Map<string, number>();
/** The properties read so far, read again after a change (`refresh`) */
const asked = new Set<string>();
let watched = false;
/**
 * The root's inline style without where the islands' tool chip sits (`--ic-island`, islands.ts),
 * set with each tool switch: only a translate uses it.
 */
const withoutPlaces = (style: string | null | undefined) =>
  (style ?? '').replace(/--ic-island\s*:[^;]*;?/g, '').trim();
/**
 * The root's flags that only say what the page is doing (a tool switching, the islands' header,
 * input modality, a test's markers): no rule gives the root a number with them, and they come and
 * go with the clicks that switch views. (A flag added here must never set the root's font size
 * or a custom property it defines: layout.css's :root, data-density, data-text…)
 */
const STATE_ONLY = new Set([
  'data-tool-switch',
  'data-float-cards',
  'data-islands-noheader',
  'data-islands-instant',
  'data-islands-centred',
  'data-islands-more',
  'data-islands-scrolled',
  'data-islands-fade',
  'data-modality',
  'data-scroll-edge',
  'data-typing-card',
  'data-stepping',
  'data-writing',
  'data-linking',
  'data-backing',
  'data-pushing',
]);
let refreshing = false;

/** Reads what was asked for again once the next frame is drawn (styles are clean then). */
function refresh(doc: Document) {
  if (refreshing || typeof requestAnimationFrame !== 'function') return;
  refreshing = true;
  requestAnimationFrame(() =>
    setTimeout(() => {
      refreshing = false;
      for (const property of asked) if (!kept.has(property)) read(property, doc);
    }),
  );
}

function read(property: string, doc: Document) {
  const value = parseFloat(getComputedStyle(doc.documentElement).getPropertyValue(property));
  if (Number.isFinite(value)) kept.set(property, value);
  return value;
}

/**
 * A change in the head that gives the root no number: the page's title (its text, or the element
 * itself), changed with each view, or the editor's own style (tiptap adds it with each editor, as
 * Tasks opens with a task's notes).
 */
const quiet = (n: Node | null) =>
  !!n &&
  (n.nodeName === 'TITLE' ||
    (n.nodeName === 'STYLE' && (n as Element).hasAttribute('data-tiptap-style')));
const headOnly = (r: MutationRecord) =>
  quiet(r.target) ||
  quiet(r.target.parentNode) ||
  (r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].every(quiet));

function watch(doc: Document) {
  if (watched) return;
  watched = true;
  const forget = () => {
    kept.clear();
    refresh(doc);
  };
  const root = doc.documentElement;
  new MutationObserver((records) => {
    const style = records.find((r) => r.attributeName === 'style');
    if (
      records.some((r) => r.attributeName !== 'style' && !STATE_ONLY.has(r.attributeName ?? '')) ||
      (style && withoutPlaces(style.oldValue) !== withoutPlaces(root.getAttribute('style')))
    )
      forget();
  }).observe(root, { attributes: true, attributeOldValue: true });
  // (Styles added or rewritten later: a route's CSS, a tuner's root font size)
  if (doc.head)
    new MutationObserver((records) => {
      if (records.some((r) => !headOnly(r))) forget();
    }).observe(doc.head, {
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
  if (!doc?.documentElement) return NaN;
  // (Another document, a lab's frame: read as it is, not from the app's numbers. Nor where
  // nothing could say when they change.)
  if (doc !== globalThis.document || typeof MutationObserver === 'undefined')
    return parseFloat(
      (doc.defaultView ?? globalThis)
        .getComputedStyle(doc.documentElement)
        .getPropertyValue(property),
    );
  watch(doc);
  const known = kept.get(property);
  if (known !== undefined) return known;
  asked.add(property);
  return read(property, doc);
}

/** The root's font size in px (1rem), 16 without one */
export const remPx = () => rootNumber('font-size') || 16;
