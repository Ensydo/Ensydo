import type { List, Section } from './tasks.js';

/**
 * The sections a list shows: all of them; a shopping list's groups of the shop only with something
 * in them (MwduwHc4), or what `keep` names (one being renamed or written in). Going by what's
 * stored, so a group stays while its last item is dragged out.
 */
export function shownSections(
  list: Pick<List, 'sections' | 'shopping' | 'open'>,
  keep: readonly (string | null | undefined)[] = [],
): Section[] {
  if (!list.shopping || !list.sections.some((s) => s.group)) return list.sections;
  const filled = new Set([...keep, ...list.open.map((t) => t.section)]);
  return list.sections.filter((s) => !s.group || filled.has(s.id));
}

/**
 * Where a section goes among all of a list's when it's put between two of those shown: right after
 * `before`, else right before `after`. The orders it has to lie between.
 */
export function placeBetween(
  all: readonly Section[],
  id: string,
  before: string | undefined,
  after: string | undefined,
): [string | null, string | null] {
  const others = all.filter((s) => s.id !== id);
  const at = others.findIndex((s) => s.id === (before ?? after));
  const next = before ? at + 1 : at;
  return at < 0 ? [null, null] : [others[next - 1]?.order ?? null, others[next]?.order ?? null];
}
