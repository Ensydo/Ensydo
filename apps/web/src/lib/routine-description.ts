/**
 * A routine's description (PPEBEJPI): one line of Markdown under its name, inline marks and links
 * only, as typed. Shown as HTML by routine-description-html.ts (its own module: only the lazy
 * description line loads markdown-lite for it, the editor at start needs only these).
 */

/** One line, as typed or pasted: line breaks and tabs become spaces, other control characters go */
export const oneLine = (s: string) =>
  s
    .replace(/\s+/g, (space) => (/[\r\n]/.test(space) ? ' ' : space))
    .replace(/\t/g, ' ')
    // eslint-disable-next-line no-control-regex -- control characters are what goes
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();

/** The longest line the apps let one type (the record takes more, from elsewhere) */
export const DESCRIPTION_MAX = 500;
