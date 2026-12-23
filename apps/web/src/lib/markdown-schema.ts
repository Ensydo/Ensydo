import {
  Extension,
  InputRule,
  Node,
  type AnyExtension,
  type Attributes,
  type JSONContent,
  type MarkdownParseHelpers,
  type MarkdownParseResult,
  type MarkdownToken,
} from '@tiptap/core';
import { Paragraph } from '@tiptap/extension-paragraph';
import StarterKit from '@tiptap/starter-kit';
import { Heading } from '@tiptap/extension-heading';
import { ListItem, OrderedList, TaskItem, TaskList } from '@tiptap/extension-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { Fragment, Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Markdown } from '@tiptap/markdown';
import { noteBlocks } from './markdown-source.js';
import type { marked } from 'marked';
import { markdownParser } from './markdown-parser.js';
import { safeHref } from './links.js';
import { SafeLink } from './safe-markdown.js';

/**
 * What a description's Markdown is made of in the editor (MarkdownEditor.svelte), apart from its
 * code blocks (which draw diagrams there): here, without the editor's view, so what's read and
 * written back can be tested on its own (markdown-schema.test.ts). Anything Markdown has that
 * isn't here is lost when a text is edited: tables and pictures were, until fgpL7LMM.
 */

/** `[text](address)` typed out becomes the link (a pasted one does through `MarkdownPaste`). */
const TYPED_LINK = /(?<!!)\[([^[\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)$/;
/** `![text](address)` typed out */
const TYPED_PICTURE = /!\[([^[\]\n]*)\]\(((?:[^()\s]|\([^()\s]*\))+)\)$/;

export const MarkdownLink = SafeLink.extend({
  parseMarkdown(token, helpers) {
    // (The editor writes a typed address's "&" as "&amp;": read as it is, the link led elsewhere.)
    const href = String(token.href ?? '')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&');
    return helpers.applyMark('link', helpers.parseInline(token.tokens ?? []), {
      href,
      title: (token.title as string | null | undefined) || null,
    });
  },
  addInputRules() {
    return [
      ...(this.parent?.() ?? []),
      new InputRule({
        find: TYPED_LINK,
        handler: ({ state, range, match }) => {
          const href = safeHref(match[2]!);
          if (!href) return null;
          const { tr, schema } = state;
          tr.replaceWith(
            range.from,
            range.to,
            schema.text(match[1]!, [this.type.create({ href })]),
          ).removeStoredMark(this.type);
        },
      }),
    ];
  },
});

/**
 * A picture in the text (`![what it shows](address)`): kept, and shown as a link to it. The app
 * loads nothing from addresses in a text by itself (whoever wrote it would learn who read it,
 * and when).
 */
export const PictureLink = Node.create({
  name: 'image',
  group: 'inline',
  inline: true,
  atom: true,
  markdownTokenName: 'image',
  addAttributes() {
    return {
      src: { default: '' },
      alt: { default: '' },
      title: { default: null },
    };
  },
  parseHTML() {
    return [
      {
        tag: 'img[src]',
        getAttrs: (el) => ({
          src: el.getAttribute('src'),
          alt: el.getAttribute('alt') ?? '',
          title: el.getAttribute('title'),
        }),
      },
      {
        tag: 'a[data-picture]',
        // Before the link mark's own rule for `a`.
        priority: 60,
        getAttrs: (el) => ({
          src: el.getAttribute('data-src') ?? el.getAttribute('href'),
          alt: el.getAttribute('data-picture') ?? '',
          title: el.getAttribute('title'),
        }),
      },
    ];
  },
  renderHTML({ node }) {
    const { src, alt } = node.attrs as { src: string; alt: string };
    return [
      'a',
      {
        href: safeHref(src) ?? '',
        // Its address as written, where the link's is another ("images/a.png").
        'data-src': safeHref(src) === src ? undefined : src,
        'data-picture': alt,
        target: '_blank',
        rel: 'noopener noreferrer nofollow',
      },
      alt || src,
    ];
  },
  renderText: ({ node }) => (node.attrs.alt as string) || (node.attrs.src as string),
  parseMarkdown: (token, helpers) =>
    helpers.createNode('image', {
      src: token.href ?? '',
      alt: token.text ?? '',
      title: token.title ?? null,
    }),
  renderMarkdown: (node) => {
    const { src = '', alt = '', title } = (node.attrs ?? {}) as Record<string, string | null>;
    return title ? `![${alt}](${src} "${title}")` : `![${alt}](${src})`;
  },
  addInputRules() {
    return [
      new InputRule({
        find: TYPED_PICTURE,
        handler: ({ state, range, match }) => {
          if (!safeHref(match[2]!)) return null;
          state.tr.replaceWith(
            range.from,
            range.to,
            this.type.create({ src: match[2], alt: match[1] }),
          );
        },
      }),
    ];
  },
});

/** At a line's start: a list's marker (tiptap reads letters and numerals too, "z. B." and "24. May") */
const MARKER = /^(\s*(?:\d+|[a-z]{1,2}|[A-Z]{1,2}|[ivxlcdm]+|[IVXLCDM]+))(?=[.)](?:\s|$))/;
/** The line under a table's head ("--|:-:"), which makes the line above it one */
const UNDER_HEAD = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

/**
 * A paragraph's Markdown whose lines stay text: one that starts like a heading or a list, or is a
 * rule or an underline, gets a backslash there. Without it "Dr. Who" and "# x" came back as a list
 * and a heading, and the next edit saved them so (6oMzaW6t).
 */
function plainLines(markdown: string, item: boolean, first: boolean): string {
  return markdown
    .split('\n')
    .map((line, i) => {
      const start = first && i === 0;
      // (Four spaces before it make a line code: the first of them is written so it's text.)
      if (!i && /^ *(?:\t| {4})[ \t]*\S/.test(line)) return `&#32;${line.slice(1)}`;
      const sign = /^\s*(?:[-+](?=\s|$)|-+\s*$|#{1,6}(?=\s|$))/.test(line);
      // (An underline, and in an item a "#tag", are something only below another line.)
      if (
        sign ||
        (i && (/^\s*=+\s*$/.test(line) || UNDER_HEAD.test(line) || (item && /^\s*#/.test(line))))
      )
        return line.replace(/\S/, '\\$&');
      // (Alone in an item, a cell's edge makes a table with the line above.)
      if (item && start && /^\s*\|\s*$/.test(line)) return line.replace('|', '\\|');
      // (Read as text: a number first in an item, else the item's `markedText`, and any but 1 below
      // a paragraph's line.)
      if ((item && start) || (!item && i && !/^\s*0*1[.)]/.test(line))) return line;
      return line.replace(MARKER, '$1\\');
    })
    .join('\n');
}

/**
 * A line that's only a picture stays a paragraph: Tiptap's own takes the picture out of it (for
 * its Image, a block), which our inline one can't be (a document the editor then crashed on).
 */
const PictureParagraph = Paragraph.extend({
  parseMarkdown(token, helpers) {
    const tokens = token.tokens ?? [];
    if (tokens.length === 1 && tokens[0]!.type === 'image')
      return helpers.createNode('paragraph', undefined, helpers.parseInline(tokens));
    return this.parent!(token, helpers);
  },
  renderMarkdown(node, helpers, context) {
    const out = this.parent!(node, helpers, context);
    const { parentType = '', index } = context;
    // (A cell's text, which the table writes as its own child, starts no block.)
    if (parentType === 'table') return out;
    return plainLines(out, parentType === 'listItem' || parentType === 'taskItem', !index);
  },
});

/**
 * A list item's paragraphs as Markdown means them, without
 * - the line break the parser leaves at the end of an item's text that reads like a list of its
 *   own ("- 1. milk" before an empty line came in as "1. milk\n": one more empty line every time
 *   the description was written back, found by markdown-schema.property.test.ts, u6vvre0Z);
 * - the spaces a line in them starts with: they only place it in the item, and kept as text they
 *   moved with every write (EAlziNGt).
 */
function tidyItem(item: JSONContent): JSONContent {
  if (!item.content) return item;
  const content = item.content.map((child) => {
    if (child.type !== 'paragraph' || !child.content) return child;
    const inline = child.content.map((node) =>
      node.type === 'text' &&
      node.text?.includes('\n') &&
      !node.marks?.some((m) => m.type === 'code')
        ? { ...node, text: node.text.replace(/\n[ \t]+/g, '\n') }
        : node,
    );
    // (An empty checkbox's text can start on the line below it.)
    if (inline[0]?.type === 'text' && inline[0].text?.startsWith('\n')) {
      const text = inline[0].text.trimStart();
      inline.splice(0, 1, ...(text ? [{ ...inline[0], text }] : []));
    }
    const last = inline.at(-1);
    if (last?.type !== 'text' || !last.text?.endsWith('\n')) return { ...child, content: inline };
    const text = last.text.replace(/\n+$/, '');
    const rest = inline.slice(0, -1);
    return { ...child, content: text ? [...rest, { ...last, text }] : rest };
  });
  return { ...item, content };
}
/** What a list item's parseMarkdown made, its paragraphs tidied */
const tidied = <T>(out: T): T =>
  (Array.isArray(out)
    ? out.map(tidyItem)
    : out && typeof out === 'object'
      ? tidyItem(out as JSONContent)
      : out) as T;
/** Such a line, without the spaces before it, starts a block, it doesn't go on with the text above */
const BLOCK_START = /^(?:$|[-+*](?:\s|$)|\w+[.)](?:\s|$)|#{1,6}(?:\s|$)|>|`{3}|~{3}|\||[-=_*\s]+$)/;
/** Tiptap's own reading of a list item (it uses no `this`) */
const readListItem = ListItem.config.parseMarkdown as (
  token: MarkdownToken,
  helpers: MarkdownParseHelpers,
) => MarkdownParseResult;
/** A list item as the editor holds it */
function readItem(token: MarkdownToken, helpers: MarkdownParseHelpers) {
  // Text after another block in the item is a paragraph as well: as it came, it was put into the
  // item bare, which the editor can't hold, and its marks were plain text (EAlziNGt).
  const tokens = token.tokens?.map((t, i) => {
    // An empty item in a list is written as "&nbsp;", which some came back with as their text.
    if (!i && t.raw?.trim() === '&nbsp;') return { ...t, type: 'paragraph', tokens: [] };
    return i && t.type === 'text' ? { ...t, type: 'paragraph' } : t;
  });
  // (With a paragraph among them, Tiptap reads all of them as blocks, the first one too.)
  if (tokens?.some((t) => t.type === 'paragraph') && tokens[0]?.type === 'text')
    tokens[0] = { ...tokens[0], type: 'paragraph' };
  return tidied(readListItem(tokens ? { ...token, tokens } : token, helpers));
}
/**
 * A bulleted item that is nothing but numbered lines ("- 1. a\n  1. b") is read as their text, so
 * they need no backslash. With one, a line below an empty one left the item (6oMzaW6t).
 */
function numberedLines(markdown: string): string {
  const sign = /^\S+ \d+([.)])\s/.exec(markdown)?.[1];
  const lines = markdown.split('\n');
  const number = /^\d+(?=\\([.)])(?:\s|$))/;
  // (Another sign, or other text below an empty line, makes it more than one list.)
  const one = lines.every((line, i) => {
    if (!i || !line.trim()) return true;
    const found = number.exec(line)?.[1];
    return found ? found === sign : !!lines[i - 1]!.trim();
  });
  if (!sign || !one) return markdown;
  return lines.map((line) => line.replace(/^(\d+)\\(?=[.)](?:\s|$))/, '$1')).join('\n');
}
/**
 * With something below its text, a bulleted item's "24. May" or "A. Smith" is read as a list, and
 * the number or letter was gone: it gets its backslash (6oMzaW6t).
 */
const markedText = (markdown: string): string =>
  markdown.replace(/^- (.*)/, (first, line: string) =>
    // (Without the spaces before it, which moved the item's text away from what's below.)
    MARKER.test(line) ? `- ${line.trimStart().replace(MARKER, '$1\\')}` : first,
  );
const MarkdownListItem = ListItem.extend({
  parseMarkdown: readItem,
  renderMarkdown(node, helpers, context) {
    const own = this.parent!(node, helpers, context);
    const alone = node.content?.length === 1;
    const out =
      context.parentType !== 'bulletList' ? own : alone ? numberedLines(own) : markedText(own);
    const [first = '', ...rest] = out.split('\n');
    // An empty item's "- " with nothing after the space isn't one to the parser, "-" is; nor does
    // a numbered list start with "1. " there: it went on with the list above.
    if (first === '- ' || (context.index === 0 && /^\S+ $/.test(first)))
      return [first.trimEnd(), ...rest].join('\n');
    // A line of the item's own text that would start a list or a heading stays the item's only
    // when it's under its text ("- 1. a\n  2. b").
    const text = node.content?.[0];
    if (!rest.length || !text) return out;
    const more = helpers.renderChildren([text]).split('\n').length - 1;
    const indent = ' '.repeat(/^\S+ /.exec(first)?.[0].length ?? 2);
    return [
      first,
      ...rest.map((line, i) =>
        i < more && line.trim() && BLOCK_START.test(line.trimStart()) ? indent + line : line,
      ),
    ].join('\n');
  },
});
/**
 * A numbered list whose items are read as a bulleted list's are: Tiptap's own reading of them
 * left an empty one without its paragraph (a document the editor can't hold) and took the marks
 * and links of some for plain text (EAlziNGt).
 */
const MarkdownOrderedList = OrderedList.extend({
  parseMarkdown(token, helpers) {
    const list = this.parent!({ ...token, items: [] }, helpers);
    if (Array.isArray(list) || !('type' in list)) return list;
    // (Without the empty lines after an item as paragraphs: they're the list's, not the item's.)
    const plain = { ...helpers, parseBlockChildren: undefined };
    const content = (token.items ?? []).flatMap((item) =>
      item.type === 'list_item'
        ? (readItem(item, plain) as JSONContent)
        : helpers.parseChildren([item]),
    );
    return { ...list, content };
  },
});
const MarkdownTaskItem = TaskItem.extend({
  parseMarkdown(token, helpers) {
    // (Text after another block under it: a paragraph, as in `readItem`.)
    const nestedTokens = (token.nestedTokens as MarkdownToken[] | undefined)?.map((t) =>
      t.type === 'text' ? { ...t, type: 'paragraph' } : t,
    );
    return tidied(this.parent!({ ...token, nestedTokens }, helpers));
  },
});

/**
 * A heading with a line break in it (only `Title\n---` can hold one), written that way again: as
 * `## Title` its second line came back as a paragraph (EAlziNGt). A level or text that can't be
 * written so goes on one line.
 */
const MarkdownHeading = Heading.extend({
  renderMarkdown(node, helpers, context) {
    const out = this.parent!(node, helpers, context);
    // (Signs at its end would only close it.)
    if (!out.includes('\n')) return out.replace(/(?<=\s)#(?=#*\s*$)/, '\\#');
    const level = (node.attrs?.level as number | undefined) ?? 1;
    const lines = out
      .replace(/^#+ /, '')
      .split('\n')
      .map((line) => line.trim());
    return level <= 2 && !lines.some((line) => BLOCK_START.test(line))
      ? [...lines, level === 1 ? '===' : '---'].join('\n')
      : `${'#'.repeat(level)} ${lines.filter(Boolean).join(' ')}`;
  },
});

/**
 * A table written without the empty line Tiptap's puts before and after it (between blocks there's
 * one already). It gets the cells' texts with their spaces in a row made one, which it does too,
 * but only after a search for line ends that tried from every one of them.
 */
const MarkdownTable = Table.extend({
  renderMarkdown(node, helpers, context) {
    const renderChildren: typeof helpers.renderChildren = (...of) =>
      helpers.renderChildren(...of).replace(/[ \t]{2,}/g, ' ');
    return (this.parent?.(node, { ...helpers, renderChildren }, context) ?? '').trim();
  },
});

const ALIGNED = ['left', 'center', 'right'];
/**
 * A cell's own attributes never come from a member's raw HTML: only how its text is lined up,
 * which is shown by a `data-align` the app's styles read (an inline style isn't one of them).
 */
export function cellAttributes(parent: Attributes | undefined): Attributes {
  const fixed = (value: number | null) => ({ default: value, parseHTML: () => value });
  return {
    ...parent,
    colspan: fixed(1),
    rowspan: fixed(1),
    colwidth: fixed(null),
    align: {
      default: null,
      parseHTML: (el) => {
        const align = el.getAttribute('data-align') ?? el.getAttribute('align') ?? '';
        return ALIGNED.includes(align) ? align : null;
      },
      renderHTML: ({ align }: { align?: unknown }) =>
        typeof align === 'string' && ALIGNED.includes(align) ? { 'data-align': align } : {},
    },
  };
}
const SafeTableCell = TableCell.extend({
  addAttributes() {
    return cellAttributes(this.parent?.());
  },
});
const SafeTableHeader = TableHeader.extend({
  addAttributes() {
    return cellAttributes(this.parent?.());
  },
});

/**
 * `- [ ] ` typed the way Markdown writes a checkbox: the `- ` has made a bulleted item by then,
 * which the checkbox's own rule (`[ ] ` at a line's start) can't turn into one.
 */
const DashCheckbox = Extension.create({
  name: 'dashCheckbox',
  addInputRules() {
    return [
      new InputRule({
        find: /^\[([ xX]?)\]\s$/,
        handler: ({ state, range, match }) => {
          const at = state.selection.$from;
          if (at.depth < 2) return null;
          const item = at.node(at.depth - 1);
          const list = at.node(at.depth - 2);
          if (item.type.name !== 'listItem' || list.type.name !== 'bulletList') return null;
          // Only from the item's first line.
          const index = at.index(at.depth - 2);
          if (at.index(at.depth - 1) !== 0) return null;
          const { taskList, taskItem } = state.schema.nodes;
          const listAt = at.before(at.depth - 2);
          const tr = state.tr.delete(range.from, range.to);
          // The item as a checkbox in a list of its own; the items before and after it stay
          // the bulleted lists they were.
          const now = tr.doc.nodeAt(listAt)!;
          let size = 0;
          for (let k = 0; k < index; k++) size += now.child(k).nodeSize;
          const before = now.content.cut(0, size);
          const after = now.content.cut(before.size + now.child(index).nodeSize);
          const checked = !!match[1] && match[1] !== ' ';
          const parts = [
            ...(before.size ? [now.copy(before)] : []),
            taskList!.create(null, taskItem!.create({ checked }, now.child(index).content)),
            ...(after.size ? [now.copy(after)] : []),
          ];
          tr.replaceWith(listAt, listAt + now.nodeSize, parts);
          const inside = listAt + (before.size ? before.size + 2 : 0) + 3;
          tr.setSelection(TextSelection.near(tr.doc.resolve(inside)));
        },
      }),
    ];
  },
});

/**
 * HTML that only styles its lines (spans, divs, paragraphs, breaks: what a text editor or a chat
 * copies beside the text), with nothing Markdown could have said: no lists, headings, links, etc.
 */
export function textOnlyHtml(html: string): boolean {
  // (The app's own copy: ProseMirror's slice comes back exactly as it was.)
  if (html.includes('data-pm-slice')) return false;
  const tags = html.match(/<\/?\s*([a-z][a-z0-9]*)/gi) ?? [];
  return tags.every((t) => TEXT_TAGS.has(t.replace(/^<\/?\s*/, '').toLowerCase()));
}
const TEXT_TAGS = new Set([
  'html',
  'head',
  'body',
  'meta',
  'style',
  'span',
  'div',
  'p',
  'br',
  'font',
]);

/** Text that's written as Markdown: something only Markdown would have at a line's start, or a link */
export function looksLikeMarkdown(text: string): boolean {
  return (
    /^ {0,3}(#{1,6} \S|[-*+] \S|\d{1,9}[.)] \S|> ?\S|```|~~~)/m.test(text) ||
    /^ {0,3}\|.*\|[ \t]*\n {0,3}\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/m.test(
      text,
    ) ||
    /!?\[[^[\]\n]+\]\([^()\s]+\)/.test(text) ||
    /(\*\*|__)\S(.*?\S)?\1/.test(text) ||
    /`[^`\n]+`/.test(text)
  );
}

/**
 * Pasted text that's Markdown comes in as what it says (headings, lists, checkboxes, links,
 * tables), not as its signs: until fgpL7LMM only bold and italic did, and the rest was saved with
 * backslashes before every sign. Plain text stays line by line as before; so does a paste
 * without formatting (Ctrl+Shift+V) and one into code.
 */
export const MarkdownPaste = Extension.create({
  name: 'markdownPaste',
  addProseMirrorPlugins() {
    const { editor } = this;
    let shift = false;
    /** Markdown text as what it says; null for plain text or what the schema can't hold */
    const parsed = (text: string) => {
      if (!editor.markdown || !looksLikeMarkdown(text)) return null;
      try {
        const doc = editor.schema.nodeFromJSON(editor.markdown.parse(text));
        // (Thrown at what the schema can't hold: pasted line by line then, as before.)
        doc.check();
        return Slice.maxOpen(Fragment.from(doc.content));
      } catch {
        return null;
      }
    };
    return [
      new Plugin({
        key: new PluginKey('markdownPaste'),
        props: {
          clipboardTextParser: (text, _context, plain) =>
            (!plain && parsed(text)) || (null as never),
          // Most apps copy an HTML twin beside the text: styled lines only (a text editor's, a
          // chat's), it hid the Markdown, so `- [x] done` came in as its signs (6qjSrLSf).
          // (Not a paste without formatting, nor one into code, as above.)
          handlePaste: (view, e) => {
            const html = e.clipboardData?.getData('text/html');
            if (shift || !html || !textOnlyHtml(html)) return false;
            if (view.state.selection.$from.parent.type.spec.code) return false;
            const slice = parsed(e.clipboardData!.getData('text/plain'));
            if (!slice) return false;
            view.dispatch(
              view.state.tr
                .replaceSelection(slice)
                .scrollIntoView()
                .setMeta('paste', true)
                .setMeta('uiEvent', 'paste'),
            );
            return true;
          },
          // Shift held for Ctrl+Shift+V, as ProseMirror tells a paste without formatting.
          handleDOMEvents: {
            keydown: (_view, e) => {
              shift = e.keyCode === 16 || e.shiftKey;
              return false;
            },
            keyup: (_view, e) => {
              if (e.keyCode === 16) shift = false;
              return false;
            },
          },
        },
      }),
    ];
  },
});

/**
 * Tiptap's Markdown with a parser of its own. Without one, every editor adds its rules (lists,
 * checkboxes, tables) to the one parser the page shares and never takes them off: with 100 tasks
 * opened, a description took ten times as long to read as with the first (tPOajhXZ).
 */
export const ownMarkdown = () =>
  Markdown.extend({
    // It notes where the blocks are in what it reads (markdown-source.ts), the editor's first
    // content too: that's read here, once it does.
    onBeforeCreate(event) {
      const { options } = this.editor;
      const { content, contentType } = options;
      options.contentType = undefined;
      this.parent?.(event);
      options.contentType = contentType;
      const manager = noteBlocks(this.editor.markdown!);
      if (contentType !== 'markdown' || typeof content !== 'string') return;
      const read = manager.parse(content);
      // (Nothing in it: ProseMirror makes the empty line it needs.)
      if (read.content?.length) options.content = read;
    },
  }).configure({ marked: markdownParser() as unknown as typeof marked });

/** The schema of a description's Markdown; `codeBlock` is the caller's (shown, or drawn). */
export function markdownSchema({ readonly }: { readonly: boolean }): AnyExtension[] {
  return [
    StarterKit.configure({
      // No Markdown for underlines.
      underline: false,
      // Below, without the attributes a member's raw HTML could set (safe-markdown.ts).
      link: false,
      codeBlock: false,
      heading: false,
      paragraph: false,
      listItem: false,
      orderedList: false,
      // Only to type below a list or a quote; read only, it's an empty line at the end.
      ...(readonly ? { trailingNode: false as const } : {}),
    }),
    PictureParagraph,
    // All of Markdown's: a level left out is drawn as the first one.
    MarkdownHeading.configure({ levels: [1, 2, 3, 4, 5, 6] }),
    // Opened by the editor, so the app can use the system's browser.
    MarkdownLink.configure({ openOnClick: false, autolink: true, defaultProtocol: 'https' }),
    PictureLink,
    MarkdownListItem,
    MarkdownOrderedList,
    TaskList,
    MarkdownTaskItem.configure({ nested: true }),
    MarkdownTable.configure({ resizable: false, renderWrapper: true }),
    TableRow,
    SafeTableHeader,
    SafeTableCell,
    ...(readonly ? [] : [DashCheckbox]),
  ];
}
