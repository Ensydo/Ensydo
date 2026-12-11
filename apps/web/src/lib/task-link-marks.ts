import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { m } from './i18n.js';
import { safeHref } from './links.js';
import { openLink } from './open.js';
import { bareLink, taskChip, taskLinkCode } from './task-links.svelte.js';

/**
 * Links to tasks in the description being written look like the chips elsewhere (task-links):
 * a decoration around the link's text. A pasted link (its text is its address) shows the task's
 * title instead, until the cursor goes into it: then its address shows, to edit it.
 */
export const taskLinkKey = new PluginKey('taskLinks');

function decorations(state: EditorState, view: EditorView | null): DecorationSet {
  const link = state.schema.marks.link;
  if (!link) return DecorationSet.empty;
  const found: Decoration[] = [];
  const editing = !!view?.hasFocus();
  const { from: selFrom, to: selTo } = state.selection;
  let run: { from: number; to: number; href: string; text: string } | null = null;
  const flush = () => {
    if (!run) return;
    const href = safeHref(run.href);
    const code = href && taskLinkCode(href);
    if (code) {
      const chip = taskChip(code, m.untitled());
      const inside = editing && selFrom <= run.to && selTo >= run.from;
      const bare = bareLink(run.text, href) && !inside;
      found.push(
        Decoration.inline(run.from, run.to, {
          class: bare
            ? 'task-link task-link-bare'
            : inside
              ? 'task-link task-link-editing'
              : 'task-link',
          'data-state': chip.state,
          title: chip.label,
          ...(bare ? { 'data-title': chip.label } : {}),
        }),
      );
    }
    run = null;
  };
  state.doc.descendants((node, pos) => {
    if (!node.isText) {
      flush();
      return true;
    }
    const href = node.marks.find((mark) => mark.type === link)?.attrs.href as string | undefined;
    if (run && href === run.href && pos === run.to) {
      run.to += node.nodeSize;
      run.text += node.text ?? '';
      return;
    }
    flush();
    if (href) run = { from: pos, to: pos + node.nodeSize, href, text: node.text ?? '' };
  });
  flush();
  return found.length ? DecorationSet.create(state.doc, found) : DecorationSet.empty;
}

export const TaskLinkMarks = Extension.create({
  name: 'taskLinkMarks',
  addProseMirrorPlugins() {
    let view: EditorView | null = null;
    return [
      new Plugin({
        key: taskLinkKey,
        view: (v) => {
          view = v;
          return { destroy: () => (view = null) };
        },
        props: {
          decorations: (state) => decorations(state, view),
          handleDOMEvents: {
            // A chip is pressed, not written in: it opens the task, the cursor stays where it
            // was (going into it would show its address). With the cursor in it, it's a link
            // being written (MarkdownEditor's LinkMenu).
            mousedown: (_, event) => {
              const chip = (event.target as Element | null)?.closest?.('.task-link-bare');
              const href = safeHref(chip?.closest('a[href]')?.getAttribute('href') ?? '');
              if (!href || event.button !== 0) return false;
              event.preventDefault();
              void openLink(href);
              return true;
            },
          },
        },
      }),
    ];
  },
});

/** Draws the chips again (the tasks' titles changed, or the editor got or lost focus). */
export function redrawTaskLinks(view: EditorView) {
  if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(taskLinkKey, true));
}
