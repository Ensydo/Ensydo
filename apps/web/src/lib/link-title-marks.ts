import { Extension } from '@tiptap/core';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { linkLabel, linkTitle } from './link-titles';

/**
 * In the description being written: a link that comes in as its address (typed and autolinked,
 * or pasted) gets its page's title as its text once it's known (link-titles.ts, u16iJLeB). Only
 * links new in this editor: what was there when it opened, or came from elsewhere (another
 * device), stays as it is. A link changed or removed before the title comes is left alone, and
 * Undo brings the address back.
 */

export type LinkTitlesOptions = {
  /** Whether titles are fetched (the platform and the user's setting) */
  enabled: () => boolean;
  /** Links that keep their address (links to tasks: they show as chips) */
  skip: (href: string) => boolean;
};

type State = { bare: Set<string>; fresh: string[] };

const key = new PluginKey<State>('linkTitles');

const strip = (s: string) =>
  s
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/$/, '');

/** The web links in `doc` whose text is their address */
function bareLinks(doc: PmNode): Set<string> {
  const found = new Set<string>();
  doc.descendants((node) => {
    if (!node.isText) return;
    const href = node.marks.find((m) => m.type.name === 'link')?.attrs.href as string | undefined;
    if (href && /^https?:\/\//i.test(href) && strip(node.text!) === strip(href)) found.add(href);
  });
  return found;
}

/** Writes `title` as the text of the links to `href` that still show their address. */
function giveTitle(view: EditorView, href: string, title: string) {
  if (view.isDestroyed) return;
  const label = linkLabel(title);
  if (!label) return;
  const { state } = view;
  const at: { from: number; to: number; node: PmNode }[] = [];
  state.doc.descendants((node, pos) => {
    if (!node.isText) return;
    const link = node.marks.find((m) => m.type.name === 'link');
    if (link?.attrs.href === href && strip(node.text!) === strip(href))
      at.push({ from: pos, to: pos + node.nodeSize, node });
  });
  if (!at.length) return;
  const tr = state.tr;
  for (const { from, to, node } of at.reverse())
    tr.replaceWith(from, to, state.schema.text(label, node.marks));
  view.dispatch(tr.setMeta(key, 'titled'));
}

export const LinkTitles = Extension.create<LinkTitlesOptions>({
  name: 'linkTitles',
  addOptions: () => ({ enabled: () => false, skip: () => false }),
  addProseMirrorPlugins() {
    const { enabled, skip } = this.options;
    return [
      new Plugin<State>({
        key,
        state: {
          init: (_, state) => ({ bare: bareLinks(state.doc), fresh: [] }),
          apply(tr, { bare }, _old, state) {
            if (!tr.docChanged) return { bare, fresh: [] };
            const now = bareLinks(state.doc);
            // Content set from outside (another device, the task changed) isn't being written.
            const outside = tr.getMeta('preventUpdate') === true || tr.getMeta(key) === 'titled';
            const fresh = outside ? [] : [...now].filter((h) => !bare.has(h) && !skip(h));
            return { bare: now, fresh };
          },
        },
        view: () => ({
          update(view) {
            const fresh = key.getState(view.state)?.fresh ?? [];
            if (!fresh.length || !enabled()) return;
            for (const href of fresh)
              void linkTitle(href).then((title) => title && giveTitle(view, href, title));
          },
        }),
      }),
    ];
  },
});
