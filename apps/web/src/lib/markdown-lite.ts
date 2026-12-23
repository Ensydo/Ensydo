/**
 * Markdown as HTML shaped like the editor's (Tiptap's getHTML), without loading it: what
 * LazyMarkdownEditor shows until the editor has loaded, so a description takes its room from the
 * first frame instead of pushing what's below it down when the editor comes (a layout shift of a
 * whole list on phones). Only for showing: the common blocks (paragraphs, headings,
 * lists and checklists, quotes, code, rules) and inline marks. Everything is escaped; links get
 * no href (they work once the editor is there, a moment later).
 */

import { anyAddress, replaceLinks, replaceMarks, type LinkForm } from './text-marks';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ESC[c]!);
/** Text, where Markdown keeps entities (&nbsp;, &#39;) as they are */
const escText = (s: string) =>
  s.replace(/&(?![a-zA-Z]+;|#\d+;|#x[0-9a-fA-F]+;)|[<>"]/g, (c) => ESC[c]!);

/** A paragraph; an empty one (or only &nbsp;) a line tall, as the editor shows it */
const para = (text: string) => {
  const html = inline(text);
  return /^(\s|&nbsp;)*$/.test(html) ? '<p><br></p>' : `<p>${html}</p>`;
};

const notInWord = (char: string) => !/[*\w]/.test(char);

/** A link's address in escaped text, maybe with a title (`(address "title")`) */
function escapedAddress(): LinkForm['address'] {
  const toClose = anyAddress();
  const url = /(?:[^()\s]|\([^()\s]*\))*/y;
  const title = /\s+&quot;/y;
  return (text, at) => {
    url.lastIndex = at;
    const address = url.exec(text)![0];
    const end = at + address.length;
    if (text[end] === ')') return { end: end + 1, url: address };
    title.lastIndex = end;
    if (!title.test(text)) return null;
    const rest = toClose(text, title.lastIndex);
    return rest?.url.endsWith('&quot;') ? { end: rest.end, url: address } : null;
  };
}

/** Whether the tags in `html` close in the order they open */
function balanced(html: string): boolean {
  const open: string[] = [];
  for (const [, end, tag] of html.matchAll(/<(\/?)(\w+)>/g)) {
    if (!end) open.push(tag!);
    else if (open.pop() !== tag) return false;
  }
  return !open.length;
}

/**
 * Inline marks of one block's text: code, links, bold, italic, strikethrough
 */
export function inline(text: string): string {
  // Code spans first: nothing inside them is a mark.
  const codes: string[] = [];
  let s = text.replace(/`([^`]+)`/g, (_, c: string) => {
    codes.push(`<code>${esc(c)}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  // Each mark only around text whose tags close inside it ("***x***" was
  // <strong><em>x</strong></em>, u6vvre0Z); bold italic as the editor nests it.
  const around = (open: string, close: string) => (t: string) =>
    balanced(t) ? open + t + close : null;
  // (A picture is shown as a link to it, markdown-schema.ts.)
  s = replaceLinks(
    escText(s),
    { loose: true, pictures: 'too', address: escapedAddress() },
    (label) => `<a>${label}</a>`,
  )
    .replace(/&lt;((?:https?:\/\/|mailto:)[^\s&]+)&gt;/g, '<a>$1</a>')
    .replace(/(^|[\s(])((?:https?:\/\/|www\.)[^\s<]*[^\s<.,;:!?)])/g, '$1<a>$2</a>');
  s = replaceMarks(s, { signs: ['***', '___'] }, around('<strong><em>', '</em></strong>'))
    // A run of three split between them, as the editor writes bold inside italic ("***a** b*")
    // and italic at the end of bold ("**bold *it***"). Each part closes its own tags: a link
    // that begins in one and ends in the other would be crossed.
    .replace(
      /\*\*\*(?=\S)([^*]+?)(?<=\S)\*\*(?!\*)([^*]*?)(?<=\S)\*(?!\*)/g,
      (m, a: string, b: string) =>
        balanced(a) && balanced(b) ? `<em><strong>${a}</strong>${b}</em>` : m,
    )
    .replace(/\*\*(?=\S)([^*]+?)\*(?=\S)([^*]+?)(?<=\S)\*\*\*/g, (m, a: string, b: string) =>
      balanced(a) && balanced(b) ? `<strong>${a}<em>${b}</em></strong>` : m,
    );
  s = replaceMarks(s, { signs: ['**', '__'] }, around('<strong>', '</strong>'));
  s = replaceMarks(
    s,
    { signs: ['*', '_'], after: notInWord, before: notInWord },
    around('<em>', '</em>'),
  );
  s = replaceMarks(s, { signs: ['~~'] }, around('<s>', '</s>'));
  // eslint-disable-next-line no-control-regex -- the placeholders put in above
  return s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => codes[Number(i)]!);
}

// Linear on any line: `[^|]*\S[^|]*\|` (the same) backtracked quadratically on a long line without
// a '|' (19,000 '>' took seconds).
const TABLE_ROW = /^\s*\|.*\|\s*$|^\s*[^|\s][^|]*\|.*\S/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
/** A table row's cells (`\|` is a bar in a cell's text) */
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, '|'));

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TASK = /^\[([ xX])\]\s+(.*)$/;

interface Item {
  indent: number;
  ordered: boolean;
  task: boolean;
  checked: boolean;
  /** Its paragraphs, each of its lines */
  paras: string[][];
}

/** Items into nested lists, by indentation: an item indented past the one before goes in it */
function lists(items: Item[]): string {
  let html = '';
  let i = 0;
  const level = (indent: number): string => {
    let out = '';
    let open: { ordered: boolean; task: boolean } | null = null;
    while (i < items.length && items[i]!.indent >= indent) {
      const item = items[i]!;
      if (item.indent > indent) {
        // Deeper without a parent here: its own list at this level.
        out += level(item.indent);
        continue;
      }
      if (!open || open.ordered !== item.ordered || open.task !== item.task) {
        if (open) out += open.ordered ? '</ol>' : '</ul>';
        open = { ordered: item.ordered, task: item.task };
        out += item.ordered ? '<ol>' : item.task ? '<ul data-type="taskList">' : '<ul>';
      }
      i++;
      const body = item.paras.map((p) => para(p.join('\n'))).join('');
      const nested = i < items.length && items[i]!.indent > indent ? level(items[i]!.indent) : '';
      out += item.task
        ? `<li data-checked="${item.checked}" data-type="taskItem"><label><input type="checkbox" disabled${item.checked ? ' checked' : ''}><span></span></label><div>${body}${nested}</div></li>`
        : `<li>${body}${nested}</li>`;
    }
    if (open) out += open.ordered ? '</ol>' : '</ul>';
    return out;
  };
  while (i < items.length) html += level(items[i]!.indent);
  return html;
}

/** The HTML the editor would show for `markdown` (an empty paragraph, with a placeholder, when there's none) */
export function markdownLite(markdown: string, placeholder = ''): string {
  if (!markdown.trim())
    return `<p class="is-editor-empty" data-placeholder="${esc(placeholder)}"><br></p>`;
  return withoutTrailingLine(blocksOf(markdown));
}

/**
 * An empty last line after a list, quote, code, table or rule takes no room in the editor until
 * the cursor goes there (trailing-line.ts): none here either, else what's below moved up a line
 * once the editor came (SximaIG3). After a paragraph or heading it's the writer's own and stays.
 */
export function withoutTrailingLine(html: string): string {
  const EMPTY = /<p>(<br[^>]*>)?<\/p>$/;
  const end = EMPTY.exec(html);
  if (!end) return html;
  const before = html.slice(0, end.index);
  return /<\/(p|h[1-6])>$/.test(before) || !before ? html : before;
}

/** A heading's text without the #s that close it ("# Title ##") */
function withoutClosing(heading: string): string {
  const text = heading.trimEnd();
  let end = text.length;
  while (text[end - 1] === '#') end--;
  return end < text.length && /\s/.test(text[end - 1] ?? '')
    ? text.slice(0, end).trimEnd()
    : heading;
}

/** Quotes nest this deep at most; deeper '>' stay text (one call per level overflowed the stack). */
const MAX_QUOTE_DEPTH = 10;

function blocksOf(markdown: string, depth = 0): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: string[] = [];
  let text: string[] = [];
  let items: Item[] = [];
  const flush = () => {
    if (text.length) blocks.push(para(text.join('\n')));
    text = [];
    if (items.length) blocks.push(lists(items));
    items = [];
  };
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n]!;
    const fence = /^\s*(```|~~~)\s*(?:([\w+-]{1,20})(?=\s|$))?/.exec(line);
    if (fence) {
      flush();
      const code: string[] = [];
      for (n++; n < lines.length && !lines[n]!.trimStart().startsWith(fence[1]!); n++)
        code.push(lines[n]!);
      // Its language as the editor's class (safe-markdown.ts): ```mermaid draws (diagrams.ts).
      const lang = fence[2] ? ` class="language-${fence[2]}"` : '';
      blocks.push(`<pre><code${lang}>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    if (!line.trim()) {
      // In a list, a blank line goes on with it when an item or an indented paragraph of the
      // last item follows.
      let next = n + 1;
      while (next < lines.length && !lines[next]!.trim()) next++;
      const after = lines[next] ?? '';
      if (items.length && (LIST_ITEM.test(after) || /^\s+\S/.test(after))) {
        if (!LIST_ITEM.test(after)) items.at(-1)!.paras.push([]);
        n = next - 1;
        continue;
      }
      flush();
      // Blank lines past the one between blocks are empty paragraphs: one for every two more
      // (between blocks), every two at the end.
      const run = next - n;
      const empty = next >= lines.length ? Math.floor(run / 2) : Math.floor((run - 1) / 2);
      for (let k = 0; k < empty; k++) blocks.push('<p><br></p>');
      n = next - 1;
      continue;
    }
    // A table: a row of cells, then the row of dashes under its headings.
    if (TABLE_ROW.test(line) && TABLE_RULE.test(lines[n + 1] ?? '')) {
      flush();
      const aligns = cells(lines[n + 1]!).map((c) =>
        /^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : /^:/.test(c) ? 'left' : '',
      );
      // Short rows get their missing cells, up to this many in a table.
      let room = 10_000;
      const row = (line: string, tag: string) => {
        const own = cells(line);
        room -= aligns.length;
        return `<tr>${(room >= 0 ? aligns : aligns.slice(0, own.length))
          .map((align, k) => {
            const text = own[k] ?? '';
            return `<${tag}${align ? ` data-align="${align}"` : ''}><p>${inline(text) || '<br>'}</p></${tag}>`;
          })
          .join('')}</tr>`;
      };
      let html = row(line, 'th');
      for (n += 2; n < lines.length && lines[n]!.trim() && lines[n]!.includes('|'); n++)
        html += row(lines[n]!, 'td');
      n--;
      blocks.push(`<div class="tableWrapper"><table><tbody>${html}</tbody></table></div>`);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const h = heading[1]!.length;
      blocks.push(`<h${h}>${inline(withoutClosing(heading[2]!))}</h${h}>`);
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      blocks.push('<hr>');
      continue;
    }
    if (depth < MAX_QUOTE_DEPTH && /^\s*>/.test(line)) {
      flush();
      const quoted: string[] = [];
      for (; n < lines.length && /^\s*>/.test(lines[n]!); n++)
        quoted.push(lines[n]!.replace(/^\s*>\s?/, ''));
      n--;
      blocks.push(`<blockquote>${blocksOf(quoted.join('\n'), depth + 1)}</blockquote>`);
      continue;
    }
    const li = LIST_ITEM.exec(line);
    if (li) {
      if (text.length) flush();
      const task = TASK.exec(li[3]!);
      items.push({
        indent: li[1]!.replace(/\t/g, '    ').length,
        ordered: /\d/.test(li[2]!),
        task: !!task && !/\d/.test(li[2]!),
        checked: !!task && task[1] !== ' ',
        paras: [[task && !/\d/.test(li[2]!) ? task[2]! : li[3]!]],
      });
      continue;
    }
    // A line right under an item, indented or not: more of its text.
    if (items.length) {
      items.at(-1)!.paras.at(-1)!.push(line.trim());
      continue;
    }
    text.push(line.trim());
  }
  flush();
  return blocks.join('');
}
