/**
 * The user guide's topics in a language: English in src/content/guide/<topic>.md, German in
 * src/content/guide/de/<topic>.md (same topic names, i18n.ts). Every topic needs both: the build
 * stops on one that is missing, so the German guide can't silently fall behind.
 */
import { getCollection, type CollectionEntry } from 'astro:content';
import type { Lang } from '../i18n';

export type GuidePage = CollectionEntry<'guide'> & { topic: string };

export async function guidePages(lang: Lang): Promise<GuidePage[]> {
  const all = await getCollection('guide');
  const en = all.filter((p) => !p.id.includes('/'));
  const de = new Map(
    all.filter((p) => p.id.startsWith('de/')).map((p) => [p.id.slice(3), p] as const),
  );
  const missing = en.filter((p) => !de.has(p.id)).map((p) => p.id);
  if (missing.length)
    throw new Error(`German guide pages missing: src/content/guide/de/{${missing.join(',')}}.md`);
  const pages = lang === 'en' ? en : en.map((p) => de.get(p.id)!);
  return pages
    .map((p) => Object.assign(p, { topic: p.id.replace(/^de\//, '') }))
    .sort((a, b) => a.data.order - b.data.order);
}
