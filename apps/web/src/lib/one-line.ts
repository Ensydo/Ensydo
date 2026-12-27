/**
 * A title's line breaks, with the space around them, as one space. (Every run of space is looked
 * at once: `\s*\n\s*` starts anew at each of its characters.)
 */
export const oneLine = (t: string): string =>
  t.replace(/\s+/g, (space) => (space.includes('\n') ? ' ' : space));
