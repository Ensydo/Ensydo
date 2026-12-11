/**
 * All Lucide icons, for the list icon picker. Loaded on demand (about 150 KB gzipped), so the
 * app itself only bundles the icons it uses directly.
 */
import type { LucideIconNode } from '@lucide/svelte';

export type IconNode = LucideIconNode[];

export interface LucideSet {
  nodes: Record<string, IconNode>;
  tags: Record<string, string[]>;
  /** Category -> icon names (src/lib/icons/lucide-categories.json) */
  categories: Record<string, string[]>;
  /** Names Lucide renamed -> their current name (music -> eighth-notes; lucide-aliases.json) */
  aliases: Record<string, string>;
  /** Search words in the app's other languages: icon name -> "word word …" */
  keywords: Record<string, string>;
}

/**
 * Search words in the app's languages beside Lucide's English tags (BFysQHqP), all of them
 * whatever the app's language, so "Musik" finds the notes in English too: written once with Claude
 * from the icons' names and tags; `scripts/lucide-keywords.mjs` lists the icons a Lucide update
 * added, to fill in.
 */
const KEYWORDS = [() => import('./lucide-keywords.de.json')];

/** Each icon's words in all the languages, in one string */
function joinWords(languages: Record<string, string>[]): Record<string, string> {
  if (languages.length === 1) return languages[0]!;
  const out: Record<string, string> = {};
  for (const words of languages)
    for (const [name, w] of Object.entries(words)) out[name] = out[name] ? `${out[name]} ${w}` : w;
  return out;
}

let loading: Promise<LucideSet> | null = null;

export function loadLucide(): Promise<LucideSet> {
  loading ??= Promise.all([
    import('lucide-static/icon-nodes.json'),
    import('lucide-static/tags.json'),
    import('./lucide-categories.json'),
    import('./lucide-aliases.json'),
    Promise.all(KEYWORDS.map((load) => load())),
  ]).then(([nodes, tags, categories, aliases, languages]) => ({
    nodes: nodes.default as unknown as Record<string, IconNode>,
    tags: tags.default as Record<string, string[]>,
    categories: categories.default as Record<string, string[]>,
    aliases: aliases.default as Record<string, string>,
    keywords: joinWords(languages.map((l) => l.default)),
  }));
  return loading;
}

/** An icon's current name: a stored one Lucide renamed since resolves to the new one */
export const currentName = (set: Pick<LucideSet, 'aliases'>, name: string) =>
  set.aliases[name] ?? name;

/** Lowercase, umlauts and ß as their base letters: "Getränke" finds "getranke" and back */
const fold = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss');

type Searched = Pick<LucideSet, 'nodes' | 'tags'> &
  Partial<Pick<LucideSet, 'keywords' | 'aliases'>>;

/** Each icon's tags, old names and keywords, folded: made once per set, not on every keystroke */
const words = new WeakMap<object, Map<string, string[]>>();
function wordsOf(set: Searched): Map<string, string[]> {
  let byName = words.get(set);
  if (byName) return byName;
  byName = new Map();
  for (const name of Object.keys(set.nodes))
    byName.set(
      name,
      [...(set.tags[name] ?? []), ...(set.keywords?.[name]?.split(' ') ?? [])].map(fold),
    );
  for (const [old, now] of Object.entries(set.aliases ?? {})) byName.get(now)?.push(old);
  words.set(set, byName);
  return byName;
}

/**
 * Icon names matching every word of `query`, in the name, the English tags or the keywords in
 * the app's other languages. Name matches come first, so "cart" finds shopping-cart before icons
 * merely tagged with it.
 */
export function searchIcons(set: Searched, query: string, limit = 200): string[] {
  const wanted = fold(query).split(/\s+/).filter(Boolean);
  if (!wanted.length) return [];
  const inName: string[] = [];
  const inTags: string[] = [];
  for (const [name, tags] of wordsOf(set)) {
    if (wanted.every((w) => name.includes(w))) inName.push(name);
    else if (wanted.every((w) => name.includes(w) || tags.some((t) => t.includes(w))))
      inTags.push(name);
  }
  return [...inName, ...inTags].slice(0, limit);
}
