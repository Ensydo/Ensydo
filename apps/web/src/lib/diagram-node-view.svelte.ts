import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, Selection } from '@tiptap/pm/state';
import type { EditorView, NodeView, ViewMutationRecord } from '@tiptap/pm/view';
import type { Editor } from '@tiptap/core';
import { mount, unmount } from 'svelte';
import DiagramView from './components/app/DiagramView.svelte';
import { isDiagramLanguage } from './diagram-source.js';
import { m } from './i18n.js';
import { codeLanguage, SafeCodeBlock } from './safe-markdown.js';

/**
 * ```mermaid blocks in the editor (Wg6OcCgl): shown as their diagram with a small Edit button
 * (option A of the /dev/diagram lab). Edit shows the code with the
 * diagram under it, following as you type; Done goes back to the diagram. The caret arriving in
 * the code some other way (arrow keys, a new ```mermaid block) opens it too, so nothing is ever
 * typed into hidden code. The Markdown stays the plain code block (CLI, other apps).
 * Other code blocks are drawn as SafeCodeBlock draws them.
 */

const CHECK =
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

/** Asks a diagram's view to show its code (the caret went into it) */
const OPEN = 'diagram-open';

function codeView(node: PMNode, prefix: string): NodeView {
  const dom = document.createElement('pre');
  const contentDOM = document.createElement('code');
  dom.append(contentDOM);
  const lang = codeLanguage(node.attrs.language as string | null);
  if (lang) contentDOM.className = prefix + lang;
  return {
    dom,
    contentDOM,
    update: (next) =>
      next.type === node.type &&
      !isDiagramLanguage(next.attrs.language as string) &&
      next.attrs.language === node.attrs.language,
  };
}

function diagramView(
  node: PMNode,
  editor: Editor,
  getPos: () => number | undefined,
  prefix: string,
): NodeView {
  let current = node;
  const dom = document.createElement('div');
  dom.className = 'diagram-block';
  dom.dataset.testid = 'diagram-block';
  const pre = document.createElement('pre');
  const contentDOM = document.createElement('code');
  contentDOM.className = `${prefix}mermaid`;
  pre.append(contentDOM);
  const host = document.createElement('div');
  host.contentEditable = 'false';
  host.className = 'diagram-picture';
  const done = document.createElement('button');
  done.type = 'button';
  done.contentEditable = 'false';
  done.className =
    'diagram-done bg-background text-foreground absolute top-2 right-2 flex h-7 items-center gap-1 rounded-md border px-2 text-xs shadow-xs';
  done.innerHTML = CHECK;
  done.append(m.diagram_done());
  dom.append(pre, host, done);

  const props = $state({
    source: node.textContent,
    preview: !node.textContent.trim(),
    onedit: undefined as (() => void) | undefined,
  });
  const editable = () => editor.isEditable;

  function show(editing: boolean) {
    props.preview = editing;
    props.onedit = editing || !editable() ? undefined : edit;
    pre.hidden = !editing;
    done.hidden = !editing;
    dom.toggleAttribute('data-editing', editing);
  }

  /** The code, with the caret at its end */
  function edit() {
    show(true);
    const pos = getPos();
    if (pos === undefined) return;
    const { view } = editor;
    const end = pos + 1 + current.content.size;
    view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(end), -1)));
    view.focus();
  }

  /** The diagram again; the caret after it (or out of the editor when nothing follows) */
  function finish() {
    show(false);
    const pos = getPos();
    const { view } = editor;
    if (pos === undefined) return;
    const after = Selection.findFrom(view.state.doc.resolve(pos + current.nodeSize), 1, true);
    if (after) {
      view.dispatch(view.state.tr.setSelection(after));
      view.focus();
    } else (view.dom as HTMLElement).blur();
  }

  done.addEventListener('click', finish);
  const open = () => {
    if (pre.hidden) show(true);
  };
  dom.addEventListener(OPEN, open);
  show(props.preview);
  const app = mount(DiagramView, { target: host, props });

  return {
    dom,
    contentDOM,
    update(next) {
      if (next.type !== current.type || !isDiagramLanguage(next.attrs.language as string))
        return false;
      current = next;
      props.source = next.textContent;
      return true;
    },
    // The diagram and its buttons are ours, not the editor's.
    stopEvent: (event) => {
      const target = event.target as Node | null;
      return !!target && (host.contains(target) || done.contains(target));
    },
    ignoreMutation: (mutation: ViewMutationRecord) =>
      mutation.type !== 'selection' && !contentDOM.contains(mutation.target),
    destroy() {
      done.removeEventListener('click', finish);
      dom.removeEventListener(OPEN, open);
      void unmount(app);
    },
  };
}

/** Opens the diagram whose code the caret is in */
function openAtCaret(view: EditorView) {
  // (Not for a selection set from outside, e.g. new content: only while it's being written)
  if (!view.hasFocus()) return;
  const at = view.state.selection.$from;
  for (let d = at.depth; d > 0; d--) {
    const node = at.node(d);
    if (node.type.name !== 'codeBlock') continue;
    if (isDiagramLanguage(node.attrs.language as string))
      view.nodeDOM(at.before(d))?.dispatchEvent(new CustomEvent(OPEN));
    return;
  }
}

/** SafeCodeBlock, with ```mermaid blocks drawn (the editor only; read only: diagrams.ts) */
export const DiagramCodeBlock = SafeCodeBlock.extend({
  addNodeView() {
    const prefix = this.options.languageClassPrefix ?? 'language-';
    return ({ node, editor, getPos }) =>
      isDiagramLanguage(node.attrs.language as string)
        ? diagramView(node, editor, getPos, prefix)
        : codeView(node, prefix);
  },
  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        view: () => ({
          update: (view, prev) => {
            if (!view.state.selection.eq(prev.selection) || !view.state.doc.eq(prev.doc))
              openAtCaret(view);
          },
        }),
      }),
    ];
  },
});
