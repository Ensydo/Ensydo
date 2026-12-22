import { stored } from '../stored.svelte';

/** How many searches are kept */
export const RECENT_SEARCHES = 5;

/**
 * The searches run last on this device: the text typed, filters included, newest
 * first. Kept when a result is picked or Enter is pressed, until a logout (forget-places.ts).
 */
const kept = stored<string[]>('ensydo:recent-searches', []);

export const recentSearches = {
  /** A recent search tapped in the bar's card: the floating search starts with it */
  next: null as string | null,
  get current(): string[] {
    return kept.current;
  },
  remember(query: string) {
    const q = query.trim();
    if (!q) return;
    kept.current = [q, ...kept.current.filter((x) => x !== q)].slice(0, RECENT_SEARCHES);
  },
  forget(query: string) {
    kept.current = kept.current.filter((x) => x !== query);
  },
};
