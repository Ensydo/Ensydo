/** C0 controls but tab and newline, DEL and C1: what a terminal may take for a command */
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g; // eslint-disable-line no-control-regex
const LINE_BREAKS = /\r\n?|[\n\u2028\u2029]/g;

/**
 * Text as the terminal gets it. Other people write most of what the CLI prints (a shared list's
 * titles, names and comments; the list name of an invitation from anyone on the server), and an
 * escape sequence in it could set the clipboard (OSC 52), rewrite or hide lines, or the window
 * title: control characters become U+FFFD; tabs and line breaks stay. --json prints the text as
 * it is (JSON escapes them).
 */
export const safe = (text: string) => text.replace(/\r\n/g, '\n').replace(CONTROLS, '\ufffd');

/** A title, name, tag or file name in a line of its own: its line breaks can't make more rows. */
export const oneLine = (text: string) => safe(text.replace(LINE_BREAKS, '↵').replace(/\t/g, ' '));

/** A text of several lines below a heading of ours: indented, so no line of it reads as one. */
export const quoted = (text: string) => safe(text.replace(LINE_BREAKS, '\n')).replace(/^/gm, '  ');
