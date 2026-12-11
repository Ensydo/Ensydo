/**
 * The website's languages (SW25j5J5): English at `/`, German under `/de/` with the
 * same page names, so switching is adding or dropping `/de`. The marketing pages and the guide come
 * in both; the docs (Starlight, /docs/) stay English. Each page's text sits in its own file as an
 * `{ en, de }` pair (`pick`), so a change to one language shows the other one next to it.
 *
 * Which language a reader sees: the one they picked in the header's button, else their system's
 * (layouts/Base.astro). Only ever English → German by itself: crawlers read with English settings,
 * so a redirect away from `/de/` would take the German pages out of search results.
 */
export const LANGS = ['en', 'de'] as const;
export type Lang = (typeof LANGS)[number];

/** The language a site path is in */
export function langOf(path: string): Lang {
  return path === '/de' || path.startsWith('/de/') ? 'de' : 'en';
}

/** A site path (`/`, `/download/`, `/guide/today/`, `#pricing`) in `lang`. Docs and the app stay as they are. */
export function localize(lang: Lang, path: string): string {
  if (lang === 'en' || !path.startsWith('/') || path.startsWith('/docs')) return path;
  return path === '/' ? '/de/' : `/de${path}`;
}

/** The English path of a site path */
export function unlocalize(path: string): string {
  if (path === '/de' || path === '/de/') return '/';
  return path.startsWith('/de/') ? path.slice(3) : path;
}

/** One of a page's texts, in `lang` */
export function pick<T>(lang: Lang, text: { en: T; de: T }): T {
  return text[lang];
}

/** For `Intl` and `<html lang>` */
export const LOCALE: Record<Lang, string> = { en: 'en', de: 'de' };
