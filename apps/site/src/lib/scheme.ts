/**
 * Light or dark: the marketing pages (home, features, download, privacy, …) are light only (a
 * dark marketing page was hard to make look good).
 * They have no theme switch. The developer pages, the guide (/guide/, layouts/Guide.astro) and the
 * docs (Starlight, /docs/), keep it: they follow the system's light or dark until the reader picks
 * one (layouts/Base.astro, Starlight's own menu; one pick for both). Dark there is
 * styles/tokens.css's graphite.
 */
import { unlocalize } from '../i18n';

/** Whether the page at `path` (any language) has light and dark (the system's, or a pick) */
export function followsSystem(path: string): boolean {
  const en = unlocalize(path);
  return en.startsWith('/guide') || en.startsWith('/docs');
}
