/**
 * Mermaid diagrams in descriptions and notes (Wg6OcCgl): the parts that need no DOM. A diagram's
 * text comes from other members of a shared list, so nothing in it may configure Mermaid: its
 * `%%{init: …}%%` directives and front-matter `config:` are dropped here before Mermaid sees the
 * text, and `MERMAID_SECURE` keeps every key we set out of reach of the rest (Mermaid's own
 * `secure` list). Drawing and sanitising the SVG: diagram-render.ts.
 */

/** Longest diagram text drawn (Mermaid's own default is 50 000). Longer: shown as code. */
export const MAX_DIAGRAM_TEXT = 20_000;
/** Most edges in one flowchart (Mermaid's default 500). */
export const MAX_DIAGRAM_EDGES = 400;

/** A directive, `%%{ … }%%`; Mermaid also reads one that's never closed, so this does too. */
const DIRECTIVE = /%%\{(?:(?!\}%%)[\s\S])*(?:\}%%)?/g;
/** Front matter: `---` on the first line, up to the next `---` line. */
const FRONT_MATTER = /^\s*---[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*---[ \t]*(?:\r?\n|$)/;

/**
 * The diagram's text with nothing that configures Mermaid: no directives, and of front matter
 * only a plain one-line `title:` (Mermaid draws it). Everything else stays as written.
 */
export function cleanDiagramSource(source: string): string {
  let text = source.replace(DIRECTIVE, '');
  const front = FRONT_MATTER.exec(text);
  if (front) {
    const title = /^title:[ \t]*([^\r\n]*)$/m.exec(front[1]!)?.[1]?.trim();
    // (A title with YAML syntax in it isn't worth parsing: dropped.)
    const keep =
      title && /^[^{}[\]&*!|>'"%@`#:]+$/.test(title) ? `---\ntitle: ${title}\n---\n` : '';
    text = keep + text.slice(front[0].length);
  }
  return text.trim();
}

/** Whether a code block's language is a diagram we draw */
export function isDiagramLanguage(language: string | null | undefined): boolean {
  return language?.toLowerCase() === 'mermaid';
}

/**
 * Every config key the app sets, plus Mermaid's own secure ones: none can be changed from a
 * diagram's text (defence in depth: cleanDiagramSource already drops directives).
 */
export const MERMAID_SECURE = [
  'secure',
  'securityLevel',
  'startOnLoad',
  'maxTextSize',
  'maxEdges',
  'suppressErrorRendering',
  'dompurifyConfig',
  'htmlLabels',
  'markdownAutoWrap',
  'flowchart',
  'sequence',
  'theme',
  'themeCSS',
  'themeVariables',
  'darkMode',
  'fontFamily',
  'altFontFamily',
  'fontSize',
  'look',
  'layout',
  'elk',
  'arrowMarkerAbsolute',
  'deterministicIds',
  'deterministicIDSeed',
  'legacyMathML',
  'forceLegacyMathML',
];

/** Mermaid's settings, without the theme's colours (diagram-render.ts adds them). */
export function mermaidConfig(themeVariables: Record<string, string | boolean>) {
  return {
    startOnLoad: false,
    securityLevel: 'strict' as const,
    // SVG <text> labels only: no <foreignObject> with HTML in it.
    htmlLabels: false,
    markdownAutoWrap: true,
    maxTextSize: MAX_DIAGRAM_TEXT,
    maxEdges: MAX_DIAGRAM_EDGES,
    suppressErrorRendering: true,
    secure: MERMAID_SECURE,
    theme: 'base' as const,
    themeVariables,
    // No external font (the app's own stack, read from the page).
    fontFamily: String(themeVariables.fontFamily ?? 'sans-serif'),
    flowchart: { htmlLabels: false, curve: 'basis' as const, padding: 12, wrappingWidth: 200 },
    sequence: { mirrorActors: false, messageAlign: 'center' as const },
  };
}

/** Same (source, theme) → same drawing: the cache key. */
export function diagramKey(source: string, theme: 'light' | 'dark'): string {
  return `${theme}\u0000${source}`;
}

/**
 * A short hash of a diagram's text (FNV-1a, 32 bits): the key its size is remembered under.
 * Too short to tell anything about the text (it's in the device's storage).
 */
export function diagramHash(source: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < source.length; i++) {
    h ^= source.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export type DiagramSize = { width: number; height: number };

const SIZES_KEY = 'ensydo:diagram-sizes';
/** Sizes kept (the newest) */
export const MAX_SIZES = 200;
let sizes: Map<string, DiagramSize> | null = null;

function loadSizes(): Map<string, DiagramSize> {
  if (sizes) return sizes;
  sizes = new Map();
  try {
    const saved = JSON.parse(localStorage.getItem(SIZES_KEY) ?? '[]') as unknown;
    if (Array.isArray(saved))
      for (const entry of saved as unknown[]) {
        if (!Array.isArray(entry)) continue;
        const [k, w, h] = entry as unknown[];
        if (
          typeof k === 'string' &&
          typeof w === 'number' &&
          typeof h === 'number' &&
          w > 0 &&
          h > 0
        )
          sizes.set(k, { width: w, height: h });
      }
  } catch {
    // Storage blocked or spoilt: sizes are learnt again.
  }
  return sizes;
}

/**
 * The size this diagram had when last drawn (the same on every theme), so its place is kept
 * before it draws again: nothing below it moves when it comes (reserved height).
 */
export function knownSize(source: string): DiagramSize | null {
  return loadSizes().get(diagramHash(source.trim())) ?? null;
}

export function rememberSize(source: string, size: DiagramSize) {
  if (!(size.width > 0 && size.height > 0)) return;
  const all = loadSizes();
  const key = diagramHash(source.trim());
  const had = all.get(key);
  if (had && had.width === size.width && had.height === size.height) return;
  all.delete(key);
  all.set(key, { width: Math.round(size.width), height: Math.round(size.height) });
  while (all.size > MAX_SIZES) all.delete(all.keys().next().value!);
  try {
    localStorage.setItem(
      SIZES_KEY,
      JSON.stringify([...all].map(([k, s]) => [k, s.width, s.height])),
    );
  } catch {
    // Storage full or blocked: kept for this page only.
  }
}

/** For the tests: forget what's loaded. */
export function resetSizes() {
  sizes = null;
}
