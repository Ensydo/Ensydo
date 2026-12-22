/**
 * The Markdown of a description being typed. Tiptap's `getMarkdown()` writes the whole document
 * again on every key, which held up typing in a long one; here a block (and an item of a list) is
 * written again only when it changed (TvcCSzE8). ProseMirror keeps the node of what an edit didn't
 * touch, so the node is the key. The same text, byte for byte: markdown-writer.test.ts.
 */
import type { JSONContent } from '@tiptap/core';
import type { MarkdownManager } from '@tiptap/markdown';
import type { Node } from '@tiptap/pm/model';

const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);

/** A function that writes a document's Markdown, for one editor */
export function markdownWriter(manager: MarkdownManager): (doc: Node) => string {
  const written = new WeakMap<Node, { place: string; markdown: string }>();

  /** `node` written, or as it was written before in the same `place` (all that it depends on) */
  function once(node: Node, place: string, write: () => string): string {
    const before = written.get(node);
    if (before?.place === place) return before.markdown;
    const markdown = write();
    written.set(node, { place, markdown });
    return markdown;
  }

  /** What Tiptap writes for the child `index` of a `parent`, whose other children it doesn't read */
  function child(node: Node, parent: JSONContent, index: number, level: number, before?: Node) {
    const content: JSONContent[] = [];
    if (before) content[index - 1] = { type: before.type.name };
    content[index] = node.toJSON() as JSONContent;
    return manager.renderNodeToMarkdown(content[index], { ...parent, content }, index, level);
  }

  /** A list: its items, a line each. An item depends on its number and the list's kind. */
  function list(node: Node): string {
    const parent = { type: node.type.name, attrs: node.attrs };
    const kind = `${parent.type} ${JSON.stringify(node.attrs)}`;
    return node.children
      .map((item, i) =>
        once(item, `${kind} ${i}`, () => child(item, parent, i, 1, node.children[i - 1])),
      )
      .join('\n');
  }

  return (doc) => {
    const markdown = doc.children
      .map((block, i) => {
        const before = doc.children[i - 1];
        // (An empty line after an empty line is written as `&nbsp;`.)
        const afterEmpty = before?.type.name === 'paragraph' && !before.childCount;
        return once(block, `block ${afterEmpty}`, () =>
          LISTS.has(block.type.name)
            ? list(block)
            : child(block, { type: 'doc' }, i, 0, afterEmpty ? before : undefined),
        );
      })
      .join('\n\n');
    // Nothing but empty lines is no text (`isEmptyOutput`).
    return markdown.replaceAll('&nbsp;', '').trim() ? markdown : '';
  };
}
