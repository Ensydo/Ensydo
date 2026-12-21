import { tagKey } from '@ensydo/kernel';

/** A row of the tag menu: a tag and how many of the tasks it's for have it. */
export interface TagPick {
  tag: string;
  count: number;
}

/**
 * The tag menu's rows (NN9A03kT): every tag once, with how many of `sets` (each task's tags; one
 * for a task's own menu, one per selected task in the selection bar) have it. The tags that were
 * on when the menu opened (`first`) come first, then the other tags in use (`suggestions`), then
 * new ones made since; nothing moves while tags are switched on and off.
 */
export function tagPicks(sets: string[][], suggestions: string[], first: string[]): TagPick[] {
  const counts = new Map<string, number>();
  for (const tags of sets)
    for (const k of new Set(tags.map(tagKey))) counts.set(k, (counts.get(k) ?? 0) + 1);
  const seen = new Set<string>();
  const rows: TagPick[] = [];
  for (const tag of [...first, ...suggestions, ...sets.flat()]) {
    const k = tagKey(tag);
    if (seen.has(k)) continue;
    seen.add(k);
    rows.push({ tag, count: counts.get(k) ?? 0 });
  }
  return rows;
}

/** The tags on any of `sets`, for `first` when the menu opens. */
export const appliedTags = (sets: string[][]) => tagPicks(sets, [], []).map((p) => p.tag);
