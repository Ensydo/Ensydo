import { MAX_TAG_LENGTH } from './schema';
import { tagKey } from './tasks';

/**
 * Nested tags are a naming convention: "work/meeting" is inside "work". No tag records exist, so
 * the tree is derived from the names in use (a parent nobody uses is implied by its children).
 */

/** "work/meeting/a" → "work/meeting"; a top-level tag has none. */
export function parentTag(tag: string): string | null {
  const at = tag.lastIndexOf('/');
  return at > 0 ? tag.slice(0, at) : null;
}

/** The last part: "work/meeting" → "meeting" */
export const tagLabel = (tag: string) => tag.slice(tag.lastIndexOf('/') + 1);

/** The tag is `parent` or inside it (any depth), in any spelling. */
export function tagWithin(tag: string, parent: string): boolean {
  const key = tagKey(tag);
  const base = tagKey(parent);
  return key === base || key.startsWith(`${base}/`);
}

/** The task's tags include `tag` or one inside it. */
export const hasTagWithin = (tags: string[], tag: string) => tags.some((t) => tagWithin(t, tag));

/**
 * What's typed as a tag name, made valid: no "#", empty parts or spaces around the slashes, at
 * most 64 characters. Empty if nothing is left.
 */
export function cleanTagName(input: string): string {
  return input
    .replace(/^\s*#+/, '')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)
    .join('/')
    .slice(0, MAX_TAG_LENGTH)
    .replace(/\/+$/, '');
}

/**
 * A task's tags after `from` (and everything inside it) is renamed `to`. Tags that become the
 * same are merged (the first stays). Null if nothing changes.
 */
export function renameTags(tags: string[], from: string, to: string): string[] | null {
  // Part by part: a key can be longer or shorter than its spelling (NFD accents, "İ"), so the rest
  // of a name can't be cut at the key's length (review 06#15).
  const base = tagKey(from).split('/');
  let changed = false;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const tag of tags) {
    const parts = tag.split('/');
    const head = parts.slice(0, base.length);
    let next = tag;
    if (head.length === base.length && head.every((part, i) => tagKey(part) === base[i]))
      next = [to, ...parts.slice(base.length)].join('/');
    if (next !== tag) changed = true;
    const nextKey = tagKey(next);
    if (seen.has(nextKey)) {
      changed = true;
      continue;
    }
    seen.add(nextKey);
    out.push(next);
  }
  return changed ? out : null;
}

/**
 * The colours picked (by tag key) after a rename: those of the tag and the tags inside it move
 * to the new names. A colour the new name has already is kept; an old tag's colour fills in only
 * where the new name has none.
 */
export function renameColors(
  colors: Record<string, string>,
  from: string,
  to: string,
): Record<string, string> {
  const base = tagKey(from);
  const target = tagKey(to);
  const out: Record<string, string> = {};
  const moved: Record<string, string> = {};
  for (const [key, color] of Object.entries(colors)) {
    if (key === base) moved[target] = color;
    else if (key.startsWith(`${base}/`)) moved[target + key.slice(base.length)] = color;
    else out[key] = color;
  }
  return { ...moved, ...out };
}

export interface TagNode {
  /** The whole name, in the spelling found first ("work/meeting") */
  tag: string;
  /** Its last part, shown indented ("meeting") */
  label: string;
  depth: number;
  /** Open tasks with exactly this tag */
  own: number;
  /** Open tasks with this tag or one inside it */
  open: number;
  /** Nobody uses this tag itself; it's only the parent of those that are used */
  implied: boolean;
  children: TagNode[];
}

/** The tags in use as a tree, by name; a nested tag without its parent in use gets it implied. */
export function buildTagTree(tags: { tag: string; open: number }[]): TagNode[] {
  const nodes = new Map<string, TagNode>();
  const roots: TagNode[] = [];
  const node = (tag: string): TagNode => {
    const key = tagKey(tag);
    let n = nodes.get(key);
    if (n) return n;
    const parent = parentTag(tag);
    n = {
      tag,
      label: tagLabel(tag),
      depth: parent ? node(parent).depth + 1 : 0,
      own: 0,
      open: 0,
      implied: true,
      children: [],
    };
    nodes.set(key, n);
    (parent ? node(parent).children : roots).push(n);
    return n;
  };
  for (const { tag, open } of tags) {
    const n = node(tag);
    // The spelling of the tag itself, not the one its children's names implied.
    if (n.implied) Object.assign(n, { tag, label: tagLabel(tag), implied: false });
    n.own = open;
  }
  const sort = (list: TagNode[]) => {
    list.sort((a, b) => a.label.localeCompare(b.label));
    for (const n of list) {
      sort(n.children);
      n.open = n.own + n.children.reduce((sum, c) => sum + c.open, 0);
    }
  };
  sort(roots);
  return roots;
}

/** The tree as rows in reading order, without what's inside a folded tag (by key). */
export function visibleTagRows(roots: TagNode[], folded: ReadonlySet<string>): TagNode[] {
  const rows: TagNode[] = [];
  const walk = (list: TagNode[]) => {
    for (const n of list) {
      rows.push(n);
      if (!folded.has(tagKey(n.tag))) walk(n.children);
    }
  };
  walk(roots);
  return rows;
}

/**
 * The chips for a filter bar: the tags on the tasks, with how many of the tasks each covers
 * (a parent counts the tasks of its children too, and shows even if no task has it itself), by
 * name, so "work" and "work/meeting" are both there.
 */
export function filterTags(taskTags: string[][]): { tag: string; count: number }[] {
  const found = new Map<string, { tag: string; tasks: number }>();
  for (const tags of taskTags) {
    const keys = new Set<string>();
    for (const tag of tags) {
      for (let at: string | null = tag; at; at = parentTag(at)) {
        const key = tagKey(at);
        if (keys.has(key)) continue;
        keys.add(key);
        const entry = found.get(key) ?? { tag: at, tasks: 0 };
        entry.tasks++;
        found.set(key, entry);
      }
    }
  }
  return [...found.values()]
    .map((e) => ({ tag: e.tag, count: e.tasks }))
    .sort((a, b) => a.tag.localeCompare(b.tag));
}

/** A task is kept by a tag filter when it has every chosen tag (or one inside it). */
export const matchesTagFilter = (tags: string[], chosen: string[]) =>
  chosen.every((c) => hasTagWithin(tags, c));
