import {
  cleanDiagramSource,
  diagramKey,
  mermaidConfig,
  MAX_DIAGRAM_TEXT,
  rememberSize,
} from './diagram-source.js';

/**
 * Draws a Mermaid diagram as SVG markup that's safe to put in the page (Wg6OcCgl). The text is
 * another member's input: Mermaid runs strict (diagram-source.ts), and its SVG goes through
 * DOMPurify again with only SVG allowed, no links, images or foreignObject, no references
 * outside the drawing itself, and only CSS rules scoped to the drawing's own id.
 * Mermaid and DOMPurify load on the first diagram (their own chunks, never in the start).
 */

export type Drawn =
  | { svg: string; width: number; height: number }
  /** `offline`: Mermaid's files couldn't be loaded (tried again next time) */
  | { error: string; offline?: boolean };

let count = 0;
const cache = new Map<string, Promise<Drawn>>();
/** The drawings that are done, to show at once (no frame of the placeholder) */
const settled = new Map<string, Drawn>();
let configured: string | null = null;

/** The page's colour token as `#rrggbb` (Mermaid's colour maths can't read oklch). */
function token(el: Element, name: string, fallback: string): string {
  const canvas = new OffscreenCanvas(1, 1);
  const ctx = canvas.getContext('2d');
  const value = getComputedStyle(el).getPropertyValue(name).trim();
  if (!ctx || !value) return fallback;
  ctx.fillStyle = dark(el) ? '#000' : '#fff';
  ctx.fillRect(0, 0, 1, 1);
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((c) => c!.toString(16).padStart(2, '0')).join('')}`;
}

const dark = (el: Element) => !!el.closest('.dark');

/** Mermaid's colours from the app's tokens where the diagram sits (`el`). */
export function themeVariables(el: Element) {
  const isDark = dark(el);
  const bg = token(el, '--background', isDark ? '#1f1f23' : '#fffdf9');
  const fg = token(el, '--foreground', isDark ? '#ececee' : '#1a1a1a');
  const muted = token(el, '--muted', isDark ? '#2a2a2e' : '#f5f4f1');
  const mutedFg = token(el, '--muted-foreground', '#808080');
  const border = token(el, '--border', isDark ? '#3a3a3e' : '#e6e4e0');
  const card = token(el, '--card', bg);
  return {
    darkMode: isDark,
    fontFamily: getComputedStyle(el).fontFamily,
    fontSize: '14px',
    background: bg,
    primaryColor: card,
    primaryTextColor: fg,
    primaryBorderColor: mutedFg,
    secondaryColor: muted,
    tertiaryColor: muted,
    lineColor: mutedFg,
    textColor: fg,
    mainBkg: card,
    nodeBorder: mutedFg,
    clusterBkg: muted,
    clusterBorder: border,
    edgeLabelBackground: bg,
    titleColor: fg,
    actorBkg: card,
    actorBorder: mutedFg,
    actorTextColor: fg,
    actorLineColor: border,
    signalColor: mutedFg,
    signalTextColor: fg,
    noteBkgColor: muted,
    noteBorderColor: border,
    noteTextColor: fg,
  };
}

/** Keeps only `url(#…)` references in CSS: no request may leave the drawing. */
function cleanCss(css: string): string {
  return css
    .replace(/@import[^;]*;?/gi, '')
    .replace(/url\(\s*(['"]?)(?!#)[^)]*\)/gi, 'none')
    .replace(/(?:-webkit-)?image-set\((?:[^()]|\([^()]*\))*\)/gi, 'none')
    .replace(/expression\s*\(/gi, '');
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Links (Mermaid's `click`) become plain groups: same place on the drawing, nowhere to go. */
function unlink(svg: string): string {
  // (As HTML: Mermaid's markup isn't always well-formed XML.)
  const doc = new DOMParser().parseFromString(`<body>${svg}</body>`, 'text/html');
  const root = doc.body.querySelector('svg');
  if (!root) return svg;
  for (const a of [...root.querySelectorAll('a')]) {
    const g = doc.createElementNS(SVG_NS, 'g');
    for (const name of ['class', 'transform', 'id'])
      if (a.hasAttribute(name)) g.setAttribute(name, a.getAttribute(name)!);
    g.append(...a.childNodes);
    a.replaceWith(g);
  }
  return root.outerHTML;
}

/**
 * The SVG with nothing but drawing in it. Exported for the tests (e2e/diagram-security.spec.ts).
 */
export async function sanitizeSvg(svg: string, id: string): Promise<string> {
  const { default: DOMPurify } = await import('dompurify');
  const purify = DOMPurify(window);
  purify.addHook('uponSanitizeAttribute', (_node, data) => {
    const name = data.attrName.toLowerCase();
    if (name === 'href' || name === 'xlink:href') {
      if (!data.attrValue.trim().startsWith('#')) data.keepAttr = false;
    } else if (name === 'style') {
      const { style } = document.createElement('span');
      style.cssText = data.attrValue;
      style.removeProperty('position');
      data.attrValue = cleanCss(style.cssText);
    } else if (/url\(/i.test(data.attrValue)) {
      // marker-end="url(#…)", fill="url(#…)": only to the drawing's own parts.
      data.attrValue = cleanCss(data.attrValue);
    }
  });
  purify.addHook('uponSanitizeElement', (node, data) => {
    if (data.tagName !== 'style') return;
    // Only rules aimed at this drawing: nothing that styles the app around it.
    const sheet = new CSSStyleSheet();
    try {
      sheet.replaceSync(node.textContent ?? '');
    } catch {
      node.textContent = '';
      return;
    }
    const scope = `#${id}`;
    const kept: string[] = [];
    for (const rule of sheet.cssRules) {
      // (Browsers without nested rules have no `cssRules` on one.)
      if (!(rule instanceof CSSStyleRule) || (rule.cssRules as CSSRuleList | undefined)?.length)
        continue;
      const selectors = rule.selectorText.split(',').map((s) => s.trim());
      if (
        !selectors.every(
          (s) =>
            s === scope ||
            ((s.startsWith(`${scope} `) || s.startsWith(`${scope}.`)) &&
              !/^[^\s>~+]+\s*[~+]/.test(s)),
        )
      )
        continue;
      rule.style.removeProperty('position');
      kept.push(cleanCss(rule.cssText));
    }
    node.textContent = kept.join('\n');
  });
  const clean = purify.sanitize(unlink(svg), {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: ['style'],
    FORBID_TAGS: [
      'a',
      'image',
      'foreignObject',
      'script',
      'iframe',
      'animate',
      'set',
      'animateMotion',
    ],
    FORBID_ATTR: ['onclick', 'onload', 'onerror', 'onmouseover'],
    ALLOW_DATA_ATTR: false,
  });
  purify.removeAllHooks();
  return clean;
}

async function draw(source: string, el: Element): Promise<Drawn> {
  const text = cleanDiagramSource(source);
  if (!text) return { error: 'empty' };
  if (text.length > MAX_DIAGRAM_TEXT) return { error: 'too long' };
  let mermaid: typeof import('mermaid').default;
  try {
    mermaid = (await import('mermaid')).default;
  } catch {
    // Offline before the worker had them (lib/lazy.svelte.ts): shown as code meanwhile.
    return { error: 'offline', offline: true };
  }
  const theme = dark(el) ? 'dark' : 'light';
  if (configured !== theme) {
    mermaid.initialize(mermaidConfig(themeVariables(el)));
    configured = theme;
  }
  const id = `diagram-${++count}`;
  try {
    const { svg } = await mermaid.render(id, text);
    const clean = await sanitizeSvg(svg, id);
    const box = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/.exec(clean);
    const size = { width: Number(box?.[1] ?? 0), height: Number(box?.[2] ?? 0) };
    rememberSize(source, size);
    return { svg: clean, ...size };
  } catch (error) {
    document.getElementById(id)?.remove();
    document.getElementById(`d${id}`)?.remove();
    return { error: error instanceof Error ? error.message.split('\n')[0]! : 'cannot draw' };
  }
}

const themeOf = (el: Element) => (dark(el) ? 'dark' : 'light');

/** The diagram for this text in the theme where `el` sits, drawn once (one at a time: Mermaid isn't reentrant). */
let queue: Promise<unknown> = Promise.resolve();
export function drawDiagram(source: string, el: Element): Promise<Drawn> {
  const key = diagramKey(source, themeOf(el));
  let drawn = cache.get(key);
  if (!drawn) {
    drawn = queue.then(() => draw(source, el));
    queue = drawn.catch(() => {});
    cache.set(key, drawn);
    void drawn.then((d) => {
      // Not loaded (offline): tried again next time it's shown.
      if ('offline' in d && d.offline) cache.delete(key);
      else settled.set(key, d);
    });
    if (cache.size > 100) {
      const first = cache.keys().next().value!;
      cache.delete(first);
      settled.delete(first);
    }
  }
  return drawn;
}

/** The drawing, if it's done already (else null: drawDiagram) */
export function drawnNow(source: string, el: Element): Drawn | null {
  return settled.get(diagramKey(source, themeOf(el))) ?? null;
}

/**
 * The drawing as a picture for the full-size viewer (lib/viewer.ts): on the page's background
 * (the viewer's is black), at twice its size so zooming in has room. An object URL: revoke it.
 */
export function diagramPicture(
  drawn: Extract<Drawn, { svg: string }>,
  el: Element,
): { src: string; width: number; height: number } {
  // (As HTML, as unlink() does: then written out as XML, which an <img> needs.)
  const svg = new DOMParser()
    .parseFromString(`<body>${drawn.svg}</body>`, 'text/html')
    .body.querySelector('svg');
  if (!svg) return { src: '', width: 1, height: 1 };
  const width = Math.max(1, Math.round(drawn.width * 2));
  const height = Math.max(1, Math.round(drawn.height * 2));
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.removeAttribute('style');
  const bg = token(el, '--card', dark(el) ? '#1f1f23' : '#ffffff');
  svg.setAttribute('style', `background-color: ${bg}`);
  const text = new XMLSerializer().serializeToString(svg);
  return {
    src: URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' })),
    width,
    height,
  };
}
