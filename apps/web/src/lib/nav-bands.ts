/** A line of a phone bar menu's card: one item, or a row of them (the tools; you and Settings) */
export interface NavLine {
  top: number;
  bottom: number;
  items: { id: string; left: number; right: number }[];
}

/**
 * While a finger slides up from the bar, each line takes a band of the whole screen's width: from
 * halfway to the line above to halfway to the one below (the first a little above it, the last a
 * little below). `lines` in any order, in screen coordinates.
 */
export function navBands(lines: NavLine[]) {
  const sorted = [...lines].sort((a, b) => a.top - b.top);
  return sorted.map((o, i) => {
    const prev = sorted[i - 1];
    const next = sorted[i + 1];
    return {
      items: o.items,
      top: prev ? (prev.bottom + o.top) / 2 : o.top - 24,
      bottom: next ? (o.bottom + next.top) / 2 : o.bottom + 6,
    };
  });
}

/** The item at a point: its line's, and in a row the one nearest across (null: none) */
export function navItemAt(lines: NavLine[], x: number, y: number): string | null {
  const line = navBands(lines).find((b) => y >= b.top && y < b.bottom);
  if (!line?.items.length) return null;
  const off = (i: { left: number; right: number }) =>
    x < i.left ? i.left - x : x > i.right ? x - i.right : 0;
  return line.items.reduce((a, b) => (off(b) < off(a) ? b : a)).id;
}
