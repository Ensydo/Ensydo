/**
 * A task's description in one line, for its row (the view option): its lines without Markdown's
 * leading marks (headings, quotes, list bullets, checkboxes), empty ones dropped, joined with " · ".
 * The row cuts it off where its line ends.
 */
export function descriptionLine(body: string): string {
  return body
    .split('\n')
    .map((line) =>
      line
        .trim()
        .replace(/^(?:#{1,6}\s+|>\s*|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)/, '')
        .trim(),
    )
    .filter(Boolean)
    .join(' · ');
}
