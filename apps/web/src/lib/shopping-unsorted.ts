import type { LocalRecord } from '@ensydo/kernel';

type Fields = Record<string, unknown>;

/** Times before this are the sorting's own and its Undo's ("just after never"), not a person's */
const REAL = '000000002';

/** When a field was last set (the kernel's `time_of`) */
const setAt = (p: { ts?: Record<string, string>; t?: string }, name: string) =>
  p.ts?.[name] ?? p.t ?? '';

/**
 * The shopping lists (MwduwHc4) with something to sort: an open task no section was ever set on
 * (from an older app, an import), or a group that was deleted there and isn't noted with the list,
 * or that went as the list was turned off on another device and still has something in it. What
 * this misses only waits; what it names, the kernel looks at itself.
 */
export function unsortedLists(records: LocalRecord[]): string[] {
  const lists = new Map<string, { since: string; fields: Fields }>();
  for (const { id, payload } of records) {
    if (payload?.type !== 'list') continue;
    const fields = payload.fields as Fields;
    if ((fields.shopping as { on?: boolean } | null)?.on === true && !fields.deletedAt)
      lists.set(id, { since: setAt(payload, 'shopping'), fields });
  }
  if (!lists.size) return [];
  const live = new Set<string>();
  const unsorted = new Set<string>();
  /** Sections that went before their list was turned on, by ID: list and group */
  const before = new Map<string, string>();
  const loose: { spaceId: string; section: string }[] = [];
  const deleted: { spaceId: string; group: string }[] = [];
  for (const { id, spaceId, payload } of records) {
    const list = lists.get(spaceId);
    if (!list || !payload) continue;
    const f = (payload as { fields?: Fields }).fields ?? {};
    if (payload.type === 'section' && typeof f.group === 'string') {
      const { group } = f;
      if (!f.deletedAt) live.add(`${spaceId} ${group}`);
      else if (setAt(payload, 'deletedAt') > list.since) deleted.push({ spaceId, group });
      else before.set(id, group);
    } else if (payload.type === 'item' && !f.deletedAt && !f.completedAt && !f.parent) {
      if (f.kind && f.kind !== 'task') continue;
      if (typeof f.section === 'string') loose.push({ spaceId, section: f.section });
      else if (!('section' in f) || setAt(payload, 'section') < REAL) unsorted.add(spaceId);
    }
  }
  for (const { spaceId, group } of deleted)
    if (lists.get(spaceId)!.fields[`group:${group}`] !== 'off') unsorted.add(spaceId);
  for (const { spaceId, section } of loose) {
    const group = before.get(section);
    if (group && !live.has(`${spaceId} ${group}`)) unsorted.add(spaceId);
  }
  return [...unsorted];
}
