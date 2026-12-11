/**
 * Element sites for the e2e coverage map (iycdHf3G): which elements of the app's .svelte files a
 * spec acted on or looked at, so dev/affected-specs can pick the specs a markup-only change (a
 * class, a text) can alter instead of every page that rendered the component.
 *
 * The coverage build only (SOURCEMAP=1, vite.config.ts): `sitesPreprocess` tags every element of
 * the app's own .svelte files with `data-s="<site>"` and passes every component tag a prop
 * `data-sc-<site>=""`, which reaches the DOM where the component spreads its rest props (the ui/
 * ones do) and stacks there, one attribute per tag on the way. e2e/sites.ts records the sites per
 * spec; dev/coverage-map.ts parses the same files again with `elementSites` to place them.
 * The release and gate builds never run it.
 */
import { createHash } from 'node:crypto';
import { relative } from 'node:path';
import { parse } from 'svelte/compiler';

/** One element or component tag in a .svelte file, offsets in its source. */
export type Site = {
  id: string;
  /** 'el' an element (data-s), 'comp' a component tag (data-sc-<id>) */
  kind: 'el' | 'comp';
  start: number;
  /** Right after the tag's name: where the attribute goes */
  name: number;
  /** The start tag's `>` (inclusive) */
  tagEnd: number;
  end: number;
};

/** A site's ID: 8 base-36 characters of its file (relative to apps/web) and offset. */
export const siteId = (file: string, offset: number) =>
  BigInt(`0x${createHash('sha1').update(`${file}#${offset}`).digest('hex').slice(0, 12)}`)
    .toString(36)
    .padStart(8, '0')
    .slice(-8);

const ELEMENT = new Set(['RegularElement', 'SvelteElement']);
const COMPONENT = new Set(['Component', 'SvelteComponent', 'SvelteSelf']);
/** Not walked at all: what's inside never reaches the page's body as markup of its own. */
const SKIP = new Set(['SvelteHead', 'SvelteOptions', 'Comment', 'Text']);
/** Parts of a node that hold markup (fragments); attributes and expressions don't. */
const NOT_MARKUP = new Set(['attributes', 'expression', 'metadata', 'parent', 'name', 'key']);

/**
 * Every element and component tag of a .svelte file, in source order. `file` is its path
 * relative to apps/web (`src/lib/…`), part of the IDs. A file that doesn't parse has none.
 */
export function elementSites(source: string, file: string): Site[] {
  let ast: { fragment: unknown };
  try {
    ast = parse(source, { modern: true }) as unknown as { fragment: unknown };
  } catch {
    return [];
  }
  const out: Site[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    const n = node as {
      type?: string;
      name?: string;
      start?: number;
      end?: number;
      attributes?: { end: number }[];
    };
    if (n.type && SKIP.has(n.type)) return;
    if (
      n.type &&
      (ELEMENT.has(n.type) || COMPONENT.has(n.type)) &&
      typeof n.start === 'number' &&
      typeof n.end === 'number' &&
      n.name
    ) {
      const name = n.start + 1 + n.name.length;
      const last = n.attributes?.length ? n.attributes.at(-1)!.end : name;
      const close = source.indexOf('>', last);
      out.push({
        id: siteId(file, n.start),
        kind: ELEMENT.has(n.type) ? 'el' : 'comp',
        start: n.start,
        name,
        tagEnd: close < 0 ? n.end - 1 : close,
        end: n.end,
      });
    }
    for (const [k, v] of Object.entries(n)) if (!NOT_MARKUP.has(k)) walk(v);
  };
  walk(ast.fragment);
  return out.sort((a, b) => a.start - b.start);
}

/** The attribute a site's tag gets. */
export const siteAttribute = (s: Site) =>
  s.kind === 'el' ? ` data-s="${s.id}"` : ` data-sc-${s.id}=""`;

/**
 * The Svelte preprocessor of the coverage build: the sites' attributes on every element and
 * component tag of the app's own files under `root` (apps/web), lines unchanged.
 */
export function sitesPreprocess(root: string) {
  return {
    name: 'e2e-sites',
    markup({ content, filename }: { content: string; filename?: string }) {
      if (!filename || filename.includes('node_modules')) return;
      const file = relative(root, filename).split('\\').join('/');
      if (!file.startsWith('src/')) return;
      const sites = elementSites(content, file);
      if (!sites.length) return;
      // Inserted within lines, so the coverage map's lines stay the file's (no source map needed:
      // only lines count there).
      let code = '';
      let at = 0;
      for (const site of sites) {
        code += content.slice(at, site.name) + siteAttribute(site);
        at = site.name;
      }
      return { code: code + content.slice(at) };
    },
  };
}
