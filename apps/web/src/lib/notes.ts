import { plainTitle } from './links';

/**
 * The first lines of a note's Markdown as plain text, for its row: without heading, list, quote
 * and checkbox marks, emphasis and code ticks, links as their text. Empty lines are skipped.
 */
export function notePreview(body: string, lines = 2): string[] {
  const out: string[] = [];
  for (const raw of body.split('\n')) {
    if (out.length >= lines) break;
    // Code fences and rules: no text of their own.
    if (/^\s*(---+|\*\*\*+|```.*)\s*$/.test(raw)) continue;
    const line = plainTitle(
      raw
        .replace(/^\s*(#{1,6}\s+|>\s*)+/, '')
        .replace(/^\s*([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, '')
        .replace(/!\[([^\]]{0,2000})\]\([^)]{0,2000}\)/g, '$1')
        .replace(/(\*\*|__|\*|_|~~|`)(\S(?:.{0,2000}?\S)?)\1/g, '$2'),
    ).trim();
    if (line) out.push(line);
  }
  return out;
}
