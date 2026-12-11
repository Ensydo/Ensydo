import { parseQuickAdd, reading } from './quickadd';
import type { ImportList, ImportTask } from './import';

/**
 * Reading pasted text or Markdown (Settings → Import): one task per line, for everything the
 * named importers don't read (Apple Notes, Notion, Obsidian, emails, Things' "copy as text").
 * Pure, so it can be tested; `import.ts` creates the result.
 *
 * - Indented lines (spaces, tabs) and nested list items are subtasks of the line above them.
 * - `- [ ]` / `- [x]` (and ☐ ☑ ✓ ✔ ✅) are open / done; bullets and numbering are dropped.
 * - `#`…`######` headings are sections. A first line that's the only top-level heading, above
 *   deeper ones ("# Trip" then "## Before"), names the list instead.
 * - Blank lines, rules (`---`) and lines with nothing but a bullet are skipped.
 * - Each title goes through quick add's parser: dates, #tags, !priority and {deadline} work.
 */

export interface Pasted extends ImportList {
  /** The list name the text suggests (its title heading), or null */
  title: string | null;
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^([-*_])(\s*\1){2,}\s*$/;
/** A bullet or number at the start of a line, with what follows it */
const BULLET = /^(?:[-*+•◦▪▫‣–—·]|\d{1,3}[.)])(?:\s+|$)/;
const BOX = /^(?:\[([ xX✓✔-])\]|([☐□])|([☑☒✓✔✅]))\s*/;

/** Columns a line's leading white space takes: tabs count 4 */
function indentOf(line: string): number {
  let n = 0;
  for (const c of line) {
    if (c === ' ' || c === ' ') n++;
    else if (c === '\t') n += 4 - (n % 4);
    else break;
  }
  return n;
}

export function parsePasted(
  text: string,
  now = new Date(),
  locale?: Parameters<typeof parseQuickAdd>[2],
): Pasted {
  // A pasted line can't be put right word by word: forms that are often not a date stay text.
  const silent = {
    ...(typeof locale === 'string' ? { language: locale } : (locale ?? reading())),
    silent: true,
  };
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const headings = lines.flatMap((l) => {
    const h = HEADING.exec(l.trim());
    return h && indentOf(l) < 4 ? [h[1]!.length] : [];
  });
  const firstLine = lines.find((l) => l.trim())?.trim() ?? '';
  const first = HEADING.exec(firstLine);
  const top = first ? first[1]!.length : 0;
  // "# Trip" over "## Before"/"## There": the trip is the list, the rest its sections.
  const titled = !!first && headings.filter((n) => n <= top).length === 1 && headings.length > 1;
  let title: string | null = titled ? first[2]! : null;

  const sections: string[] = [];
  const tasks: ImportTask[] = [];
  let section: string | null = null;
  /** The open parents: each line's indent and its task's key */
  let stack: { indent: number; key: string }[] = [];
  let skippedTitle = false;
  const doneAt = now.toISOString();

  for (const raw of lines) {
    // "> " quotes (an email's reply) read like the lines they quote.
    const unquoted = raw.replace(/^\s*(?:>\s?)+/, '');
    if (!unquoted.trim() || RULE.test(unquoted.trim())) continue;
    const indent = indentOf(unquoted);
    let line = unquoted.trim();
    const h = indent < 4 ? HEADING.exec(line) : null;
    if (h) {
      if (titled && !skippedTitle) {
        skippedTitle = true;
        continue;
      }
      section = h[2]!.trim() || null;
      if (section && !sections.includes(section)) sections.push(section);
      stack = [];
      continue;
    }
    line = line.replace(BULLET, '');
    let done = false;
    const box = BOX.exec(line);
    if (box) {
      done = !!box[3] || (!!box[1] && box[1] !== ' ' && box[1] !== '-');
      line = line.slice(box[0].length);
    }
    line = line.trim();
    if (!line) continue;
    while (stack.length && stack.at(-1)!.indent >= indent) stack.pop();
    const parent = stack.at(-1)?.key ?? null;
    const key = String(tasks.length);
    const q = parseQuickAdd(line, now, silent);
    tasks.push({
      key,
      parentKey: parent,
      kind: 'task',
      title: q.text || line,
      body: '',
      completedAt: done ? doneAt : null,
      cancelled: false,
      start: q.when,
      reminders: [],
      repeat: q.repeat,
      priority: q.priority,
      tags: q.tags,
      section,
      checklist: null,
      order: tasks.length,
      pinnedAt: null,
      deadline: q.deadline,
      evening: q.evening,
    });
    stack.push({ indent, key });
  }
  if (title !== null && !title.trim()) title = null;
  return { name: title ?? '', folder: null, title, sections, tasks };
}
