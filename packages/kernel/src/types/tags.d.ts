/**
 * Nested tags are a naming convention: "work/meeting" is inside "work". No tag records exist, so
 * the tree is derived from the names in use (a parent nobody uses is implied by its children).
 */
/** "work/meeting/a" → "work/meeting"; a top-level tag has none. */
export declare function parentTag(tag: string): string | null;
/** The last part: "work/meeting" → "meeting" */
export declare const tagLabel: (tag: string) => string;
/** The tag is `parent` or inside it (any depth), in any spelling. */
export declare function tagWithin(tag: string, parent: string): boolean;
/** The task's tags include `tag` or one inside it. */
export declare const hasTagWithin: (tags: string[], tag: string) => boolean;
/**
 * What's typed as a tag name, made valid: no "#", empty parts or spaces around the slashes, at
 * most 64 characters. Empty if nothing is left.
 */
export declare function cleanTagName(input: string): string;
/**
 * A task's tags after `from` (and everything inside it) is renamed `to`. Tags that become the
 * same are merged (the first stays). Null if nothing changes.
 */
export declare function renameTags(tags: string[], from: string, to: string): string[] | null;
/**
 * The colours picked (by tag key) after a rename: those of the tag and the tags inside it move
 * to the new names. A colour the new name has already is kept; an old tag's colour fills in only
 * where the new name has none.
 */
export declare function renameColors(
  colors: Record<string, string>,
  from: string,
  to: string,
): Record<string, string>;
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
export declare function buildTagTree(
  tags: {
    tag: string;
    open: number;
  }[],
): TagNode[];
/** The tree as rows in reading order, without what's inside a folded tag (by key). */
export declare function visibleTagRows(roots: TagNode[], folded: ReadonlySet<string>): TagNode[];
/**
 * The chips for a filter bar: the tags on the tasks, with how many of the tasks each covers
 * (a parent counts the tasks of its children too, and shows even if no task has it itself), by
 * name, so "work" and "work/meeting" are both there.
 */
export declare function filterTags(taskTags: string[][]): {
  tag: string;
  count: number;
}[];
/** A task is kept by a tag filter when it has every chosen tag (or one inside it). */
export declare const matchesTagFilter: (tags: string[], chosen: string[]) => boolean;
