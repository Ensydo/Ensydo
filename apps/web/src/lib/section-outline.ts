/**
 * A list's sections as an outline in the margin beside it (desktop, SectionOutline.svelte): their
 * names while the margin has the room, short ticks while it has less, nothing while it has none
 * (B6UPcQs4). The header shows the section in view
 * itself while the outline doesn't name it (PageHeader).
 */

/** Sizes, in px: the room beside the list each form needs, and how far apart the sections are */
export const OUTLINE = {
  /** Names: room to the list, their column, room to the pane's edge */
  names: { gap: 48, width: 150, edge: 32, pitch: 27 },
  /** Ticks: the same, for a column of short lines */
  ticks: { gap: 32, width: 20, edge: 24, pitch: 14 },
  /** A name is cut after this many characters, so the column keeps one width */
  chars: 22,
} as const;

export type OutlineForm = 'names' | 'ticks' | 'none';

const need = (f: { gap: number; width: number; edge: number }) => f.gap + f.width + f.edge;

/** The outline's form for the room in the margin beside the list (px), with `sections` in it */
export function outlineForm(room: number, sections: number): OutlineForm {
  if (sections < 1) return 'none';
  if (room >= need(OUTLINE.names)) return 'names';
  if (room >= need(OUTLINE.ticks)) return 'ticks';
  return 'none';
}

/** A section's name as the outline shows it: cut after `max` characters, with an ellipsis */
export function shortName(name: string, max: number = OUTLINE.chars): string {
  const chars = [...name];
  return chars.length > max
    ? `${chars
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : name;
}

/**
 * The section in view: the last one whose heading has reached `line` (px from the top of the
 * list's box); scrolled to the end, the last one whose heading is in its upper half. With none
 * reached yet, the first.
 */
export function sectionInView(
  tops: { id: string; top: number }[],
  line: number,
  end: { atEnd: boolean; half: number } = { atEnd: false, half: 0 },
): string | null {
  let found: string | null = null;
  for (const { id, top } of tops)
    if (top <= line || (end.atEnd && top < end.half) || found === null) found = id;
  return found;
}
