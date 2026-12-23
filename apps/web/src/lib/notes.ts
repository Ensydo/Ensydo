import { plainTitle } from './links';
import { anyAddress, asRead, hideEscapes, replaceLinks, replaceMarks } from './text-marks';

const SIGNS = ['**', '__', '*', '_', '~~', '`'];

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
    const text = hideEscapes(raw)
      .replace(/^\s*(#{1,6}\s+|>\s*)+/, '')
      .replace(/^\s*([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, '');
    const pictures = replaceLinks(
      text,
      { loose: true, pictures: 'only', address: anyAddress() },
      (label) => label,
    );
    const line = asRead(
      plainTitle(replaceMarks(pictures, { signs: SIGNS, long: true }, (inside) => inside)),
    ).trim();
    if (line) out.push(line);
  }
  return out;
}
