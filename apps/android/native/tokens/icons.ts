/**
 * The native Android app's icon and emoji pickers' data, from the web app's (BFysQHqP): every
 * Lucide icon of the web's `lucide-static` as SVG path data (its circles, rects, lines and
 * polygons turned into paths, as `Ico` draws them), with its English tags, the German keywords,
 * old names, Lucide's categories and the Popular icons; and the emoji of the web's
 * `@emoji-mart/data` set, by category, with their names and keywords.
 *
 *   pnpm icons:android          writes app/src/main/assets/lucide.json and emoji.json
 *
 * icons.test.ts fails when the files are stale (a Lucide or emoji-mart update, a new keyword).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../../..');
const web = join(root, 'apps/web');
const icons = join(web, 'src/lib/icons');
const ASSETS = join(root, 'apps/android/native/app/src/main/assets');
export const LUCIDE_OUT = join(ASSETS, 'lucide.json');
export const EMOJI_OUT = join(ASSETS, 'emoji.json');

const require = createRequire(join(web, 'package.json'));
const json = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

type Node = [string, Record<string, string | number>];

const n = (v: string | number | undefined) => Number(v ?? 0);

const NUM = String.raw`[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)`;
const FLAG = String.raw`[\s,]*([01])`;
const ARC = new RegExp(NUM.repeat(3) + FLAG.repeat(2) + NUM.repeat(2), 'gi');

/**
 * Path data with its arcs' flags apart: SVG may write them run together with the next number
 * (`0 0012 2` for `0 0 0 12 2`, as Lucide does), which Compose's `PathParser` draws wrongly.
 */
const spacedArcs = (d: string) =>
  d.replace(
    /([aA])([^a-df-zA-DF-Z]*)/g,
    (_, a: string, args: string) =>
      a + [...args.matchAll(ARC)].map((m) => m.slice(1).join(' ')).join(' '),
  );

/** An SVG shape as path data (Lucide draws strokes only, on a 24 viewport). */
export function pathOf([tag, a]: Node): string {
  switch (tag) {
    case 'path':
      return spacedArcs(String(a.d));
    case 'line':
      return `M${n(a.x1)} ${n(a.y1)}L${n(a.x2)} ${n(a.y2)}`;
    case 'polyline':
    case 'polygon': {
      const p = String(a.points)
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      let d = '';
      for (let i = 0; i + 1 < p.length; i += 2) d += `${i ? 'L' : 'M'}${p[i]} ${p[i + 1]}`;
      return tag === 'polygon' ? `${d}Z` : d;
    }
    case 'circle':
    case 'ellipse': {
      const cx = n(a.cx);
      const cy = n(a.cy);
      const rx = tag === 'circle' ? n(a.r) : n(a.rx);
      const ry = tag === 'circle' ? n(a.r) : n(a.ry);
      return `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
    }
    case 'rect': {
      const x = n(a.x);
      const y = n(a.y);
      const w = n(a.width);
      const h = n(a.height);
      const rx = Math.min(n(a.rx ?? a.ry), w / 2);
      const ry = Math.min(n(a.ry ?? a.rx), h / 2);
      if (!rx || !ry) return `M${x} ${y}h${w}v${h}h${-w}Z`;
      return (
        `M${x + rx} ${y}h${w - 2 * rx}a${rx} ${ry} 0 0 1 ${rx} ${ry}v${h - 2 * ry}` +
        `a${rx} ${ry} 0 0 1 ${-rx} ${ry}h${-(w - 2 * rx)}a${rx} ${ry} 0 0 1 ${-rx} ${-ry}` +
        `v${-(h - 2 * ry)}a${rx} ${ry} 0 0 1 ${rx} ${-ry}Z`
      );
    }
    default:
      throw new Error(`a Lucide shape the app can't draw: ${tag}`);
  }
}

/** The Popular icons (`icons/popular.ts`: `LIST_ICONS`' names, then its own), read from the source. */
function popular(): string[] {
  const names = (src: string) =>
    [...src.matchAll(/^\s+'?([a-z0-9-]+)'?(?::|,)/gm)].map((m) => m[1]!);
  const list = readFileSync(join(web, 'src/lib/list-icons.ts'), 'utf8');
  const listIcons = list.slice(list.indexOf('export const LIST_ICONS'));
  const own = readFileSync(join(icons, 'popular.ts'), 'utf8');
  return [
    ...names(listIcons.slice(0, listIcons.indexOf('};'))),
    ...names(own.slice(own.indexOf('...Object.keys(LIST_ICONS),') + 1)),
  ];
}

/** Everyday topics first in the category row (`icons/categories.ts` `FIRST`), read from the source. */
function firstCategories(): string[] {
  const src = readFileSync(join(icons, 'categories.ts'), 'utf8');
  const first = src.slice(src.indexOf('const FIRST = ['));
  return [...first.slice(0, first.indexOf('];')).matchAll(/'([a-z-]+)'/g)].map((m) => m[1]!);
}

/**
 * The category row's order in each of the app's languages (`sortCategories`): the everyday
 * topics first, then the rest by their name in that language (`icons_cat_*`, else the ID's words).
 */
function categoryOrder(ids: string[]): Record<string, string[]> {
  const first = firstCategories();
  const rank = (id: string) => (first.includes(id) ? first.indexOf(id) : first.length);
  return Object.fromEntries(
    ['en', 'de'].map((lang) => {
      const messages = json<Record<string, string>>(join(web, `messages/${lang}.json`));
      const label = (id: string) => {
        const own = messages[`icons_cat_${id.replace(/-/g, '_')}`];
        if (own) return own;
        const s = id.replace('-', ' & ').replace(/-/g, ' ');
        return s.charAt(0).toUpperCase() + s.slice(1);
      };
      const order = [...ids].sort(
        (a, b) => rank(a) - rank(b) || label(a).localeCompare(label(b), lang),
      );
      return [lang, order];
    }),
  );
}

export function lucide(): string {
  const nodes = json<Record<string, Node[]>>(require.resolve('lucide-static/icon-nodes.json'));
  const tags = json<Record<string, string[]>>(require.resolve('lucide-static/tags.json'));
  const names = Object.keys(nodes).sort();
  const categories = json<Record<string, string[]>>(join(icons, 'lucide-categories.json'));
  // Read once: per icon (~1,600 of them) its 116 KB parse took most of the 2 s this takes, and
  // the test's 5 s timeout under CI's coverage load (VZbYkqFI).
  const keywordsDe = json<Record<string, string>>(join(icons, 'lucide-keywords.de.json'));
  const out = {
    /** name -> its paths */
    icons: Object.fromEntries(names.map((name) => [name, nodes[name]!.map(pathOf)])),
    /** name -> its English tags and the German keywords, in one string */
    words: Object.fromEntries(
      names.map((name) => {
        const de = keywordsDe[name];
        return [name, [...(tags[name] ?? []), ...(de ? de.split(' ') : [])].join(' ')];
      }),
    ),
    aliases: json<Record<string, string>>(join(icons, 'lucide-aliases.json')),
    categories,
    /** The categories' order in the row, per language */
    order: categoryOrder(Object.keys(categories)),
    popular: popular(),
  };
  for (const name of out.popular)
    if (!out.icons[name]) throw new Error(`a Popular icon Lucide doesn't have: ${name}`);
  return `${JSON.stringify(out)}\n`;
}

interface EmojiData {
  categories: { id: string; emojis: string[] }[];
  emojis: Record<string, { name: string; keywords: string[]; skins: { native: string }[] }>;
}

export function emoji(): string {
  const data = json<EmojiData>(require.resolve('@emoji-mart/data'));
  const out = {
    /** The categories, in the picker's order: each emoji as [its character, its words, its skin tones] */
    categories: data.categories.map((c) => ({
      id: c.id,
      emojis: c.emojis.map((id) => {
        const e = data.emojis[id]!;
        const words = [id, e.name.toLowerCase(), ...e.keywords].join(' ');
        const skins = e.skins.slice(1).map((s) => s.native);
        return skins.length ? [e.skins[0]!.native, words, skins] : [e.skins[0]!.native, words];
      }),
    })),
    /** Every emoji's character in emoji-mart's own order: the order search results come in (`EmojiPicker`) */
    search: Object.values(data.emojis).map((e) => e.skins[0]!.native),
  };
  return `${JSON.stringify(out)}\n`;
}

if (import.meta.main) {
  writeFileSync(LUCIDE_OUT, lucide());
  writeFileSync(EMOJI_OUT, emoji());
}
