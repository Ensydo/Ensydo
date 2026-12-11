import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

/**
 * The empty line Tiptap keeps after a text that ends in a list, quote or code (its trailingNode,
 * so there's somewhere to type below them) takes no room until the cursor is in it: it isn't in
 * the Markdown, it can't be deleted, and the stand-ins shown before the editor (markdown-lite,
 * MarkdownEditor's `waiting`) don't have it, so what's below the description moved down a line
 * when the editor came (1dTkcExs). A click below the text or ↓ off the list puts the cursor in it,
 * and it shows.
 */
export const trailingLineKey = new PluginKey('trailingLine');

/** The doc's last child, when it's that line and the cursor isn't in it: where it starts */
export function hiddenTrailingLine(state: EditorState): number | null {
  const { doc, selection } = state;
  const last = doc.lastChild;
  if (doc.childCount < 2 || !last || last.type.name !== 'paragraph' || last.content.size)
    return null;
  const before = doc.child(doc.childCount - 2);
  // After a paragraph or heading an empty last line is the writer's own (it's in the Markdown).
  if (before.isTextblock && before.type.name !== 'codeBlock') return null;
  const at = doc.content.size - last.nodeSize;
  if (selection.to > at) return null;
  return at;
}

export const TrailingLine = Extension.create({
  name: 'trailingLine',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: trailingLineKey,
        props: {
          decorations(state) {
            const at = hiddenTrailingLine(state);
            if (at === null) return DecorationSet.empty;
            const node = state.doc.lastChild!;
            return DecorationSet.create(state.doc, [
              Decoration.node(at, at + node.nodeSize, { class: 'trailing-line' }),
            ]);
          },
        },
      }),
    ];
  },
});
