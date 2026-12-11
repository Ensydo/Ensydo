/**
 * The overlap probe (azenI0jP, from /dev/far's): every frame, where the title moving between a
 * row and its card (`[data-moving-title]`: the card's own title while it rides) is
 * drawn over another text that can be seen. A text can't be seen when it's transparent (its
 * opacity and its parents', < 0.1), hidden, cut off (a scroller, a clip-path), or under an open
 * card's opaque surface (its clip-path as it grows) while it's not in that card. Sampled after
 * the frame's animation callbacks and layout, right before paint (a ResizeObserver on a box
 * resized every animation frame; a plain rAF sampler ran before the card's own callbacks and saw
 * the frame before).
 */

type Rect = { left: number; top: number; right: number; bottom: number };

export type Overlap = {
  /** The frame's number since `watch` and its time (ms) */
  frame: number;
  ms: number;
  /** The other text, cut to 40 characters */
  text: string;
  /** How much of it the title covers, px² */
  area: number;
};
export type OverlapReport = {
  /** Frames sampled, frames with a title moving, the overlaps (one per text per frame) */
  frames: number;
  moving: number;
  overlaps: Overlap[];
};

const cut = (a: Rect, b: Rect): Rect | null => {
  const r = {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
  return r.right > r.left && r.bottom > r.top ? r : null;
};
const area = (r: Rect | null) => (r ? (r.right - r.left) * (r.bottom - r.top) : 0);

/** `inset(t r b l round …)` of a computed clip-path, as a viewport box of `el` */
function insetBox(el: Element, clip: string): Rect | null {
  const m = /^inset\(([^)]*)\)/.exec(clip);
  if (!m) return null;
  const nums = m[1]!
    .split(' round ')[0]!
    .trim()
    .split(/\s+/)
    .map((v) => parseFloat(v) || 0);
  const [t = 0, r = t, b = t, l = r] = nums;
  const box = el.getBoundingClientRect();
  const html = el as HTMLElement;
  const k = html.offsetWidth ? box.width / html.offsetWidth : 1;
  return {
    left: box.left + l * k,
    top: box.top + t * k,
    right: box.right - r * k,
    bottom: box.bottom - b * k,
  };
}

/** What of `r` (a box of text in `el`) isn't cut away by `el`'s clip-path and its parents' */
function shown(el: Element, r: Rect, win: Window): Rect | null {
  let out: Rect | null = r;
  for (let a: Element | null = el; a && out; a = a.parentElement) {
    const cs = win.getComputedStyle(a);
    if (cs.clipPath && cs.clipPath !== 'none') {
      const b = insetBox(a, cs.clipPath);
      if (b && out) out = cut(out, b);
    }
    if (out && a !== el && (cs.overflowX !== 'visible' || cs.overflowY !== 'visible'))
      out = cut(out, a.getBoundingClientRect());
  }
  return out;
}

/** How opaque `el` is drawn (its opacity times its parents'); 0 when hidden */
function alpha(el: Element, win: Window) {
  if (win.getComputedStyle(el).visibility !== 'visible') return 0;
  let k = 1;
  for (let a: Element | null = el; a && k > 0; a = a.parentElement)
    k *= parseFloat(win.getComputedStyle(a).opacity) || 0;
  return k;
}

/** Each line box of the text in `node` */
function lines(node: Text, doc: Document): Rect[] {
  const range = doc.createRange();
  range.selectNodeContents(node);
  return [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
}

/** What lays a textarea's text out: copied to the mirror that measures its lines */
const FIELD_LAYOUT = [
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-feature-settings',
  'font-variant-ligatures',
  'letter-spacing',
  'word-spacing',
  'line-height',
  'text-indent',
  'text-transform',
  'tab-size',
  'white-space',
  'word-break',
  'overflow-wrap',
  'box-sizing',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
] as const;

/**
 * Each line box of a textarea's text, as drawn (its value isn't a text node with boxes of its
 * own): measured on a hidden copy laid out as it is, then moved and scaled to where it's drawn.
 * Its whole box would count the empty rest of its lines as title (the row's details riding
 * beside the title's last word, oXynJnwB).
 */
function fieldLines(m: HTMLTextAreaElement, doc: Document, win: Window): Rect[] {
  const cs = win.getComputedStyle(m);
  const mirror = doc.createElement('div');
  for (const p of FIELD_LAYOUT) mirror.style.setProperty(p, cs.getPropertyValue(p));
  Object.assign(mirror.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    width: `${m.offsetWidth}px`,
    borderStyle: 'solid',
    borderColor: 'transparent',
    visibility: 'hidden',
    pointerEvents: 'none',
  });
  mirror.dataset.probeIgnore = '';
  mirror.textContent = m.value;
  doc.body.append(mirror);
  const base = mirror.getBoundingClientRect();
  const found = mirror.firstChild ? lines(mirror.firstChild as Text, doc) : [];
  mirror.remove();
  const box = m.getBoundingClientRect();
  const k = m.offsetWidth ? box.width / m.offsetWidth : 1;
  return found.map((r) => ({
    left: box.left + (r.left - base.left) * k,
    top: box.top + (r.top - base.top) * k,
    right: box.left + (r.right - base.left) * k,
    bottom: box.top + (r.bottom - base.top) * k,
  }));
}

/**
 * Watches the stage's window `win` until `stop()`, which says what it saw. Texts only count when
 * at least 6 px² of them are under the title (an anti-aliased edge isn't an overlap).
 */
export function watchOverlaps(win: Window = window): { stop: () => OverlapReport } {
  const doc = win.document;
  const report: OverlapReport = { frames: 0, moving: 0, overlaps: [] };
  const t0 = win.performance.now();
  const pulse = doc.createElement('div');
  Object.assign(pulse.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    width: '1px',
    height: '1px',
    pointerEvents: 'none',
    opacity: '0',
  });
  pulse.dataset.probeIgnore = '';
  doc.body.append(pulse);
  let on = true;
  let flip = false;
  const sample = () => {
    report.frames++;
    const movers = [...doc.querySelectorAll<HTMLElement>('[data-moving-title]')];
    const titles: Rect[] = [];
    for (const m of movers) {
      if (alpha(m, win) < 0.1) continue;
      const walk = doc.createTreeWalker(m, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null)
        for (const r of lines(n, doc)) {
          const s = shown(m, r, win);
          if (s) titles.push(s);
        }
      // (A field's own text: a textarea's value isn't a text node.)
      if (m instanceof (win as Window & typeof globalThis).HTMLTextAreaElement)
        for (const r of fieldLines(m, doc, win)) {
          const s = shown(m, r, win);
          if (s) titles.push(s);
        }
    }
    if (!titles.length) return;
    report.moving++;
    const span = titles.reduce((a, b) => ({
      left: Math.min(a.left, b.left),
      top: Math.min(a.top, b.top),
      right: Math.max(a.right, b.right),
      bottom: Math.max(a.bottom, b.bottom),
    }));
    // The open cards' surfaces, where they're drawn and opaque.
    const covers: { card: Element; box: Rect }[] = [];
    for (const card of doc.querySelectorAll('[data-float-card]')) {
      if (alpha(card, win) < 0.95) continue;
      const box = shown(card, card.getBoundingClientRect(), win);
      if (box) covers.push({ card, box });
    }
    const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
      const el = n.parentElement;
      if (!el || !n.data.trim()) continue;
      if (el.closest('[data-moving-title], [data-probe-ignore], script, style')) continue;
      const near = lines(n, doc).filter((r) => cut(r, span));
      if (!near.length || alpha(el, win) < 0.1) continue;
      let hit = 0;
      for (const r of near) {
        const s = shown(el, r, win);
        if (!s) continue;
        for (const t of titles) {
          const o = cut(s, t);
          if (!o) continue;
          // (Under a card it isn't in: as much of it as the surface covers can't be seen.)
          const under = covers
            .filter((c) => !c.card.contains(el))
            .reduce((most, c) => Math.max(most, area(cut(o, c.box))), 0);
          hit += area(o) - under;
        }
      }
      if (hit >= 6)
        report.overlaps.push({
          frame: report.frames,
          ms: Math.round(win.performance.now() - t0),
          text: n.data.trim().slice(0, 40),
          area: Math.round(hit),
        });
    }
  };
  const ro = new (win as Window & typeof globalThis).ResizeObserver(() => on && sample());
  ro.observe(pulse);
  const tick = () => {
    if (!on) return;
    flip = !flip;
    pulse.style.width = flip ? '2px' : '1px';
    win.requestAnimationFrame(tick);
  };
  win.requestAnimationFrame(tick);
  return {
    stop() {
      on = false;
      ro.disconnect();
      pulse.remove();
      return report;
    },
  };
}
