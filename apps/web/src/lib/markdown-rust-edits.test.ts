// @vitest-environment happy-dom
/**
 * The parity scenarios of the native notes editor's edits (AhwwSInz): each starts from a description
 * with the caret marked `‸`, plays steps (typing, keys, a paste) on the web's real Tiptap editor (the
 * editable extensions of MarkdownEditor.svelte, headless) and records what the description is
 * after each step, the caret marked again. crates/ensydo-core (`markdown::apply`) must give the same
 * for the same steps (tests/markdown_edits.rs), so an edit on Android writes a description as the
 * same edit on the web would.
 * After changing the scenarios, the schema or Tiptap:
 * `UPDATE_RUST_FIXTURES=1 pnpm vitest run markdown-rust-edits` (in apps/web).
 *
 * The editor runs in happy-dom (`@vitest-environment`) with a real element, so ProseMirror's view is
 * there and a paste is a real `paste` event, with the text and, for some scenarios, the HTML twin
 * most apps copy beside it (`pasteTwin`; `pasteHtml` and `pasteCopied`, a table's, the native editor
 * gets too). Keys and typing are handed to the plugins' props as the
 * view would (`press`, `typeInto`): what happy-dom has no keyboard or input events for.
 * Left out of the editor: the placeholder, the task-link chips, the empty line at the end that's
 * drawn only when the cursor is in it and the links' page titles (they only draw, or need the
 * network).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { Editor } from '@tiptap/core';
import { Markdown } from '@tiptap/markdown';
import { NodeSelection, Selection, TextSelection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { describe, expect, it } from 'vitest';
import { safeHref } from './links.js';
import { MarkdownPaste, markdownSchema } from './markdown-schema.js';
import { SafeCodeBlock } from './safe-markdown.js';

const file = `${cwd()}/../../crates/ensydo-core/fixtures/markdown/edits.json`;
/** Marks the caret in a description */
const CARET = '‸';
/** The caret while it's written: no sign, which a mark's edge treats in its own way */
const PLACED = '\uE000';

/** One step, as the Rust side takes it (`Edit`, serde `{"op":"replace",…}`) */
type Step =
  | { op: 'replace'; from: number; to: number; text: string }
  | { op: 'enter' | 'shiftEnter' | 'backspace' | 'tab' | 'shiftTab' | 'toggleCheck' }
  | { op: 'paste'; text: string; html?: string }
  | { op: 'setLink'; from: number; to: number; text: string; href: string }
  | { op: 'unlink'; from: number; to: number }
  | { op: 'selectCells' | 'arrow'; dir: Dir }
  | { op: 'dragCells'; table: number[]; anchor: [number, number]; head: [number, number] }
  | { op: 'extendCells'; table: number[]; head: [number, number] }
  | { op: 'toggleMark'; mark: 'bold' | 'italic' | 'strike' | 'code'; anchor?: number }
  | { op: 'cut' }
  | { op: 'copy' };

/** An arrow key's direction */
type Dir = 'left' | 'right' | 'up' | 'down';

/** What a scenario says: typing and deleting at the caret are written short, and made into `replace`s */
type Plan =
  | Step
  | { type: string }
  | { del: number }
  | { fwd: number }
  | { select: [number, number]; text: string }
  | { op: 'paste'; text: string; html: string }
  | { pasteHtml: string; text: string }
  | { copyHtml: true }
  | { pasteCopied: true };

function makeEditor(md: string): Editor {
  const element = document.createElement('div');
  document.body.append(element);
  return new Editor({
    element,
    extensions: [...markdownSchema({ readonly: false }), SafeCodeBlock, Markdown, MarkdownPaste],
    content: md,
    contentType: 'markdown',
  });
}

/** What `view.someProp` does: the first plugin whose prop answers true */
function someProp(editor: Editor, name: string, f: (prop: never) => unknown): unknown {
  for (const plugin of editor.state.plugins) {
    const prop = (plugin.props as Record<string, unknown>)[name];
    if (!prop) continue;
    const result = f(prop as never);
    if (result) return result;
  }
  return undefined;
}

/** The editor holding a description with its caret (`‸`) taken out and the selection put there */
function open(md: string): Editor {
  const editor = makeEditor(md);
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at >= 0 || !node.isText) return;
    const i = node.text!.indexOf(CARET);
    if (i >= 0) at = pos + i;
  });
  if (at < 0) throw new Error(`no caret in ${JSON.stringify(md)}`);
  const tr = editor.state.tr.delete(at, at + CARET.length);
  tr.setSelection(TextSelection.create(tr.doc, at));
  // (As the click that puts the caret there: the empty line below a list, quote or code that the
  // editor keeps comes with the first change.)
  editor.view.dispatch(tr);
  return editor;
}

/**
 * Where the caret is when a table is selected whole (Backspace right after one selects it): the
 * native editor keeps it at the start of the textblock after the table, and says the table is
 * selected (its caret's `table`). Null when no table is selected whole.
 */
function afterSelectedTable(editor: Editor): number | null {
  const { selection } = editor.state;
  if (!(selection instanceof CellSelection) || inCells.has(editor)) return null;
  if (!selection.isRowSelection() || !selection.isColSelection()) return null;
  const start = selection.$anchorCell.before(-1);
  return start + selection.$anchorCell.node(-1).nodeSize + 1;
}

/**
 * The editors whose cell selection a cell step made (Shift and an arrow, a drag): the native
 * editor keeps those as a range of cells (its caret's `cells`), its caret at the start of the head
 * cell's first textblock. A table selected whole by Backspace after it is the same selection on
 * the web, which the native editor keeps as its caret's `table`.
 */
const inCells = new WeakSet<Editor>();

/** The cell range's anchor cell, `[row, column]` in its table, null when no cells are selected */
function cellAnchor(editor: Editor): [number, number] | null {
  const { selection } = editor.state;
  if (!(selection instanceof CellSelection) || !inCells.has(editor)) return null;
  const $cell = selection.$anchorCell;
  return [$cell.index(-1), $cell.index()];
}

/** Where the native editor's caret is in a cell range: the start of the head cell's first textblock */
function cellCaret(editor: Editor): number | null {
  const { selection, doc } = editor.state;
  if (!(selection instanceof CellSelection) || !inCells.has(editor)) return null;
  return Selection.findFrom(doc.resolve(selection.$headCell.pos + 1), 1, true)?.head ?? null;
}

/** The cell at `[row, column]` of the table at a path of child indices */
function cellAt(editor: Editor, table: number[], [row, col]: [number, number]) {
  let pos = 0;
  let node = editor.state.doc;
  for (const i of [...table, row, col]) {
    for (let k = 0; k < i; k++) pos += node.child(k).nodeSize;
    node = node.child(i);
    pos += 1;
  }
  return editor.state.doc.resolve(pos - 1);
}

/** What the last `copy` or `cut` step put on the clipboard */
let copied: string | null = null;
/** The HTML the last `copy` or `cut` step put on the clipboard beside the text */
let copiedHtml: string | null = null;
/** The text and HTML of the scenario's last `copy` or `cut`, for a `pasteCopied` */
let lastCopy: { text: string; html: string } = { text: '', html: '' };

/** The clipboard's text after a `copy` or `cut` event on the editor (prosemirror-view's handlers); its HTML in `copiedHtml` */
function clipboard(editor: Editor, type: 'copy' | 'cut'): string {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const data: Record<string, string> = {};
  Object.defineProperty(event, 'clipboardData', {
    value: {
      clearData: () => {},
      setData: (t: string, v: string) => (data[t] = v),
      getData: (t: string) => data[t] ?? '',
    },
  });
  editor.view.dom.dispatchEvent(event);
  copiedHtml = data['text/html'] ?? null;
  lastCopy = { text: data['text/plain'] ?? '', html: data['text/html'] ?? '' };
  return data['text/plain'] ?? '';
}

/**
 * After a table pasted into a cell (`prosemirror-tables`' `insertCells` selects the pasted cells):
 * the caret at the end of the last one's text, where the native editor puts it.
 */
function caretAfterPastedCells(editor: Editor) {
  const { selection, doc } = editor.state;
  if (!(selection instanceof CellSelection)) return;
  const $cell = selection.$headCell;
  const cell = $cell.nodeAfter;
  if (!cell) return;
  let end = -1;
  cell.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    end = $cell.pos + 1 + pos + 1 + node.content.size;
    return false;
  });
  if (end >= 0) editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(doc, end)));
}

/** The description, the caret marked where it is (typed in as text would be) */
function written(editor: Editor): string {
  const { state } = editor;
  const at = afterSelectedTable(editor) ?? cellCaret(editor) ?? state.selection.head;
  const tr = state.tr.insertText(PLACED, at);
  return editor.markdown!.serialize(tr.doc.toJSON()).replaceAll(PLACED, CARET);
}

/** The selection's other end in the caret's textblock, null for a caret (or a selection across textblocks, which the native editor has no place for) */
function anchor(editor: Editor): number | null {
  if (afterSelectedTable(editor) !== null || cellCaret(editor) !== null) return null;
  const { $anchor, $head, empty } = editor.state.selection;
  return !empty && $anchor.sameParent($head) ? $anchor.parentOffset : null;
}

/** The caret's place in its textblock, as the native editor counts it */
function offset(editor: Editor): number {
  if (afterSelectedTable(editor) !== null || cellCaret(editor) !== null) return 0;
  return editor.state.selection.$head.parentOffset;
}

/** A key, as the keymaps of the extensions take it */
function press(editor: Editor, key: string, shiftKey = false, ctrlKey = false): boolean {
  const event = { key, shiftKey, altKey: false, ctrlKey, metaKey: false, keyCode: 0 };
  return !!someProp(editor, 'handleKeyDown', (f: (v: unknown, e: unknown) => boolean) =>
    f(editor.view, event),
  );
}

/** Text typed over `from`..`to`: the input rules first, else the plain insert (ProseMirror's input) */
function typeInto(editor: Editor, from: number, to: number, text: string) {
  const start = editor.state.selection.$head.start();
  const [f, t] = [start + from, start + to];
  const { selection } = editor.state;
  // (Typed over the text that is selected: its stored marks stay, as in the browser.)
  const over = selection instanceof TextSelection && selection.from === f && selection.to === t;
  if (!over && (!selection.empty || selection.head !== t))
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, t)));
  if (!text) {
    editor.view.dispatch(editor.state.tr.delete(f, t));
    return;
  }
  const handled = someProp(
    editor,
    'handleTextInput',
    (g: (v: unknown, a: number, b: number, c: string, d: () => unknown) => boolean) =>
      g(editor.view, f, t, text, () => editor.state.tr.insertText(text, f, t)),
  );
  if (!handled) editor.view.dispatch(editor.state.tr.insertText(text, f, t));
}

/**
 * Text pasted as the browser pastes it: a real `paste` event on the editor's element, with a
 * clipboard holding the text (and its HTML twin, `html`), that prosemirror-view's own handler,
 * the clipboard parsers and `handlePaste` props of the extensions read.
 */
function pasteInto(editor: Editor, text: string, html = '') {
  // (Browsers' style sheets have `rules`, which prosemirror-view reads to inline the pasted HTML's
  // styles; happy-dom's only `cssRules`.)
  if (!('rules' in CSSStyleSheet.prototype))
    Object.defineProperty(CSSStyleSheet.prototype, 'rules', {
      get(this: CSSStyleSheet) {
        return this.cssRules;
      },
    });
  const event = new Event('paste', { bubbles: true, cancelable: true });
  const data: Record<string, string> = { 'text/plain': text, 'text/html': html };
  Object.defineProperty(event, 'clipboardData', {
    value: { getData: (type: string) => data[type] ?? '', files: [], items: [], types: [] },
  });
  editor.view.dom.dispatchEvent(event);
}

/** The arrow keys' names */
const ARROW = { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown' };

/**
 * A key pressed as the browser sends it: a real `keydown` on the editor's element, which the view
 * hands to the plugins' `handleKeyDown` and then to its own `captureKeyDown` (it reads `keyCode`).
 */
function keydown(editor: Editor, key: string, keyCode: number) {
  const event = new KeyboardEvent('keydown', { key, keyCode, bubbles: true, cancelable: true });
  editor.view.dom.dispatchEvent(event);
}

/**
 * The selection's start in its textblock when it's an inline node selected (an image after an
 * arrow onto it: prosemirror-view's `selectHorizontally`), null otherwise. The native editor
 * keeps it as its caret's `anchor` with `node`, the caret at the node's end (NodeSelection's head).
 */
function nodeFrom(editor: Editor): number | null {
  const { selection } = editor.state;
  return selection instanceof NodeSelection && selection.node.isInline
    ? selection.$from.parentOffset
    : null;
}
/**
 * Whether Backspace now undoes an input rule: the rule's transaction the input rules plugin keeps
 * until the next change of the document or the selection (`@tiptap/core`'s `undoInputRule`). The
 * native editor's caret carries it as `undo`.
 */
function undoable(editor: Editor): boolean {
  return editor.state.plugins.some(
    (plugin) =>
      (plugin.spec as { isInputRules?: boolean }).isInputRules && !!plugin.getState(editor.state),
  );
}

/** StarterKit's shortcuts for the marks (Ctrl is `Mod` off a Mac) */
const MARK_KEY = {
  bold: ['b', false],
  italic: ['i', false],
  strike: ['s', true],
  code: ['e', false],
} as const;

/** The text selected from `anchor` (in the caret's textblock) to the caret, unless it already is */
function select(editor: Editor, anchor: number) {
  const { $head, $anchor } = editor.state.selection;
  if ($anchor.pos === $head.start() + anchor) return;
  editor.view.dispatch(
    editor.state.tr.setSelection(
      TextSelection.create(editor.state.doc, $head.start() + anchor, $head.pos),
    ),
  );
}

/** What a step does in the web's editor */
function play(editor: Editor, step: Step, html = '') {
  switch (step.op) {
    // A cell range (`prosemirror-tables`: Shift and an arrow at the edge of a cell, a drag across
    // cells; an arrow leaves the range) and what the keys do on it.
    case 'selectCells':
      if (press(editor, ARROW[step.dir], true)) inCells.add(editor);
      return;
    case 'arrow':
      // On a range, or at a cell's edge (`prosemirror-tables`' `arrow`); left and right also reach
      // the view's own `selectHorizontally` (an image next to the caret selected as a node, the
      // caret put before or after a selected one). Elsewhere the browser moves the caret, which
      // happy-dom doesn't: the core's answer is then no change either.
      if (step.dir === 'left' || step.dir === 'right')
        keydown(editor, ARROW[step.dir], step.dir === 'left' ? 37 : 39);
      else press(editor, ARROW[step.dir]);
      return;
    case 'dragCells': {
      const sel = new CellSelection(
        cellAt(editor, step.table, step.anchor),
        cellAt(editor, step.table, step.head),
      );
      editor.view.dispatch(editor.state.tr.setSelection(sel));
      inCells.add(editor);
      return;
    }
    case 'extendCells': {
      // A click with Shift on a cell: prosemirror-tables' `handleMouseDown`, with the cell under
      // the pointer (jsdom has no layout for `posAtCoords`).
      const { view } = editor;
      const $cell = cellAt(editor, step.table, step.head);
      const dom = view.nodeDOM($cell.pos) as HTMLElement;
      const posAtCoords = view.posAtCoords.bind(view);
      view.posAtCoords = () => ({ pos: $cell.pos + 2, inside: -1 });
      dom.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, cancelable: true, shiftKey: true }),
      );
      dom.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      view.posAtCoords = posAtCoords;
      if (editor.state.selection instanceof CellSelection) inCells.add(editor);
      return;
    }
    case 'toggleMark': {
      const [key, shift] = MARK_KEY[step.mark];
      if (step.anchor !== undefined) select(editor, step.anchor);
      press(editor, key, shift, true);
      return;
    }
    case 'copy':
    case 'cut':
      copied = clipboard(editor, step.op);
      return;
    case 'replace': {
      // Typed over a range of cells: prosemirror-view's keypress on a selection that isn't text
      // (the input rules first, else `insertText` over the selection, which `CellSelection` takes).
      const { selection } = editor.state;
      // Backspace on an image selected as a node: the keymap's `deleteSelection` (the native
      // editor's text field sends it as a deletion of the image's range).
      if (selection instanceof NodeSelection && !step.text) {
        press(editor, 'Backspace');
        return;
      }
      // (And typed over one: the same keypress as over a range of cells.)
      if ((selection instanceof CellSelection || selection instanceof NodeSelection) && step.text) {
        const { from, to } = selection;
        const handled = someProp(
          editor,
          'handleTextInput',
          (g: (v: unknown, a: number, b: number, c: string, d: () => unknown) => boolean) =>
            g(editor.view, from, to, step.text, () => editor.state.tr.insertText(step.text)),
        );
        if (!handled) editor.view.dispatch(editor.state.tr.insertText(step.text));
        return;
      }
      // A deletion that ends at the caret right after an input rule: Backspace (or Ctrl- or
      // Alt-Backspace), whose keymap undoes the rule first (`undoInputRule`); the native editor's
      // text field sends it as that deletion.
      if (!step.text && selection.empty && offset(editor) === step.to && undoable(editor)) {
        press(editor, 'Backspace');
        return;
      }
      typeInto(editor, step.from, step.to, step.text);
      return;
    }
    case 'enter':
      press(editor, 'Enter');
      return;
    case 'shiftEnter':
      press(editor, 'Enter', true);
      return;
    case 'tab':
      press(editor, 'Tab');
      return;
    case 'shiftTab':
      press(editor, 'Tab', true);
      return;
    case 'backspace': {
      // (Inside a text the Compose text field deletes, by grapheme, and sends a `replace`.)
      if (cellCaret(editor) === null && offset(editor) > 0)
        throw new Error('backspace inside a text is a replace');
      press(editor, 'Backspace');
      return;
    }
    case 'toggleCheck': {
      const { $head } = editor.state.selection;
      for (let d = $head.depth; d > 0; d--) {
        const node = $head.node(d);
        if (node.type.name !== 'taskItem') continue;
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup($head.before(d), undefined, {
            ...node.attrs,
            checked: !node.attrs.checked,
          }),
        );
        return;
      }
      return;
    }
    case 'paste':
      pasteInto(editor, step.text, step.html ?? html);
      return;
    // The link menu (LinkMenu.svelte's Save and Remove, as MarkdownEditor.svelte makes them)
    case 'setLink': {
      const href = safeHref(step.href.trim());
      if (!href) return;
      const start = editor.state.selection.$head.start();
      editor
        .chain()
        .insertContentAt(
          { from: start + step.from, to: start + step.to },
          {
            type: 'text',
            text: step.text.trim() || href,
            marks: [{ type: 'link', attrs: { href } }],
          },
        )
        .run();
      return;
    }
    case 'unlink': {
      const start = editor.state.selection.$head.start();
      editor
        .chain()
        .setTextSelection({ from: start + step.from, to: start + step.to })
        .unsetLink()
        .run();
      return;
    }
  }
}

/** The plans a plan is made of: typing is a character a time, as the keyboard does it */
function units(plan: Plan): Plan[] {
  return 'type' in plan ? [...plan.type].map((c) => ({ type: c })) : [plan];
}

/** The step a plan comes to, with the caret where it is (over the image selected as a node, at `node`) */
function stepOf(plan: Plan, at: number, node: number | null): Step {
  if ('type' in plan) return { op: 'replace', from: node ?? at, to: at, text: plan.type };
  if (node !== null && 'op' in plan && plan.op === 'backspace')
    return { op: 'replace', from: node, to: at, text: '' };
  if ('del' in plan) return { op: 'replace', from: at - plan.del, to: at, text: '' };
  if ('fwd' in plan) return { op: 'replace', from: at, to: at + plan.fwd, text: '' };
  if ('select' in plan)
    return { op: 'replace', from: plan.select[0], to: plan.select[1], text: plan.text };
  if ('html' in plan) return { op: 'paste', text: plan.text };
  if ('pasteHtml' in plan) return { op: 'paste', text: plan.text, html: plan.pasteHtml };
  if ('pasteCopied' in plan) return { op: 'paste', text: lastCopy.text, html: lastCopy.html };
  if ('copyHtml' in plan) return { op: 'copy' };
  return plan;
}

type Scenario = {
  md: string;
  steps: Step[];
  at: string[];
  out: string;
  /** Where the selection's other end is after each step, in the caret's textblock (null: none); only where a step selects (Tab in a table) */
  anchors?: (number | null)[];
  /** Whether the table before the caret's textblock is selected whole after each step; only where a step selects one */
  tables?: boolean[];
  /** The cell range's anchor cell (`[row, column]`) after each step, null when none; only where a step selects cells */
  cells?: ([number, number] | null)[];
  /** What a `copy` or `cut` step put on the clipboard as text, null for the other steps; only where a step copies */
  copied?: (string | null)[];
  /** The HTML a copy step put beside the text, null for the other steps; only where a step copies it (`copyHtml`) */
  copiedHtml?: (string | null)[];
  /** Whether an image is selected as a node after each step (its range `anchors`..the caret); only where a step selects one */
  nodes?: boolean[];
  /** Whether Backspace right after each step undoes an input rule it ran; only where a step runs one */
  undoable?: boolean[];
};

/** A scenario played on the web's editor: every step, and the description after it */
function scenario(md: string, plans: Plan[]): Scenario {
  const editor = open(md);
  const steps: Step[] = [];
  const at: string[] = [];
  const anchors: (number | null)[] = [];
  const tables: boolean[] = [];
  const cells: ([number, number] | null)[] = [];
  const copies: (string | null)[] = [];
  const htmls: (string | null)[] = [];
  lastCopy = { text: '', html: '' };
  const nodes: boolean[] = [];
  const undo: boolean[] = [];
  for (const plan of plans.flatMap(units)) {
    const step = stepOf(plan, offset(editor), nodeFrom(editor));
    copied = null;
    copiedHtml = null;
    // A paste over a range of cells keeps one over the pasted cells (`insertCells`).
    const overCells = editor.state.selection instanceof CellSelection;
    play(editor, step, 'html' in plan ? plan.html : '');
    if (step.op === 'paste' && !overCells) caretAfterPastedCells(editor);
    if (!(editor.state.selection instanceof CellSelection)) inCells.delete(editor);
    cells.push(cellAnchor(editor));
    copies.push(copied);
    htmls.push('copyHtml' in plan ? copiedHtml : null);
    steps.push(step);
    at.push(written(editor));
    anchors.push(anchor(editor));
    tables.push(afterSelectedTable(editor) !== null);
    nodes.push(nodeFrom(editor) !== null);
    undo.push(undoable(editor));
  }
  const out = at.at(-1) ?? written(editor);
  editor.destroy();
  return {
    md,
    steps,
    at,
    out,
    ...(anchors.some((a) => a !== null) ? { anchors } : {}),
    ...(tables.some(Boolean) ? { tables } : {}),
    ...(cells.some((c) => c !== null) ? { cells } : {}),
    ...(copies.some((c) => c !== null) ? { copied: copies } : {}),
    ...(htmls.some((c) => c !== null) ? { copiedHtml: htmls } : {}),
    ...(nodes.some(Boolean) ? { nodes } : {}),
    ...(undo.some(Boolean) ? { undoable: undo } : {}),
  };
}

const typed = (text: string): Plan => ({ type: text });
const enter: Plan = { op: 'enter' };
const shiftEnter: Plan = { op: 'shiftEnter' };
const back: Plan = { op: 'backspace' };
const tab: Plan = { op: 'tab' };
const shiftTab: Plan = { op: 'shiftTab' };
const toggle: Plan = { op: 'toggleCheck' };
const del = (n: number): Plan => ({ del: n });
const paste = (text: string): Plan => ({ op: 'paste', text });
/** A paste with the HTML twin most apps copy beside the text */
const pasteTwin = (text: string, html: string): Plan => ({ op: 'paste', text, html });
const setLink = (from: number, to: number, text: string, href: string): Plan => ({
  op: 'setLink',
  from,
  to,
  text,
  href,
});
const unlink = (from: number, to: number): Plan => ({ op: 'unlink', from, to });
/** Shift and an arrow (a cell range at the edge of a cell, or a bigger one) */
const shift = (dir: Dir): Plan => ({ op: 'selectCells', dir });
const arrow = (dir: Dir): Plan => ({ op: 'arrow', dir });
/** A drag from one cell to another of the table at `table` */
const drag = (anchor: [number, number], head: [number, number], table = [0]): Plan => ({
  op: 'dragCells',
  table,
  anchor,
  head,
});
/** A click with Shift on a cell of the table at `table` */
const shiftClick = (head: [number, number], table = [0]): Plan => ({
  op: 'extendCells',
  table,
  head,
});
const mark = (m: 'bold' | 'italic' | 'strike' | 'code'): Plan => ({ op: 'toggleMark', mark: m });
/** A mark's shortcut on the text from `anchor` to the caret */
const markFrom = (anchor: number, m: 'bold' | 'italic' | 'strike' | 'code'): Plan => ({
  op: 'toggleMark',
  mark: m,
  anchor,
});
const cut: Plan = { op: 'cut' };
const copy: Plan = { op: 'copy' };
/** A copy that also records the HTML the web puts beside the text */
const copyHtml: Plan = { copyHtml: true };
/** A paste of the text and HTML the scenario's last copy put on the clipboard */
const pasteCopied: Plan = { pasteCopied: true };
/** A paste with HTML beside the text that the native editor gets too (a table from a spreadsheet) */
const pasteHtml = (text: string, html: string): Plan => ({ pasteHtml: html, text });
/** Two images, for the node selections */
const P = '![p](https://x.com/p.png)';
const Q = '![q](https://x.com/q.png)';
/** A table of three rows, for the cell ranges */
const T3 = '| a | b |\n| --- | --- |\n| 1 | **2** |\n| x y | z |';

/** HTML pasted at many places */
const RICH = [
  '<meta charset="utf-8"><b>one</b> two',
  '<p>one <em>two</em></p>',
  '<h2>Title</h2>\n<p>Some <strong>bold</strong> and <a href="https://x.com/a">a link</a>.</p>',
  '<ul><li>a</li><li>b<ul><li>c</li></ul></li></ul>',
  '<p>one</p><p>two</p>',
  '<ol start="3"><li><p>a</p></li><li><p>b</p></li></ol><p>after</p>',
  '<blockquote><p>q</p></blockquote>',
  '<pre><code class="language-js">let a;\nlet b;\n</code></pre>',
  '<p>a</p><hr><p>b</p>',
  '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>t</p></li><li data-type="taskItem" data-checked="false"><p>u</p></li></ul>',
];
const RICH_MORE = [
  '<blockquote><blockquote><p>deep</p></blockquote><p>q</p></blockquote>',
  '<ul><li></li><li>b</li></ul>',
  '<ol><li>a<ol><li>b</li></ol></li></ol>',
  '<ul>loose<li>b</li></ul>',
  '<ul><li><p>a</p><p>b</p></li></ul>',
  '<table><tr><td><ul><li>x</li></ul></td><td><h2>h</h2></td></tr></table><p>t</p>',
  '<p>a</p><table><tbody><tr><td>1</td><td>2</td></tr></tbody></table>',
  '<p>a</p><pre>x</pre>',
  '<h1>a</h1><h2>b</h2>',
  '<div>a<p>b</p>c</div>',
  '<div><div>a</div><div>b</div></div>',
  '<i>a<p>b</p></i>',
  '<span style="font-weight:bold">a</span><span style="font-style:italic;text-decoration:line-through">b</span>',
  '<b>a <code>b</code> c</b>',
  '<p>a</p>\n\n<p>  </p>\n<p>b</p>',
  '<br><br>a',
  'a<br>',
  '<p><br></p><p>x</p>',
  '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked><span></span></label><div><p>t</p><ul><li>n</li></ul></div></li></ul>',
  '<ul><li><input type="checkbox" checked> gh</li></ul>',
  '<ul><li>a</li></ul><ul><li>b</li></ul>',
  '<ul><li>a</li></ul><ol><li>b</li></ol>',
  '<figure><img src="https://x.com/i.png"><figcaption>cap</figcaption></figure>',
  '<td>a</td><td>b</td>',
  '<p>o</p><table><tr><td>a<table><tr><td>in</td></tr></table></td><td>b</td></tr></table>',
];
/** Items that start with another block than a paragraph (into an empty item the core keeps the item) */
const RICH_ITEMS = [
  '<ul><li><h3>head</h3><p>text</p></li><li><p>z</p></li></ul>',
  '<ul><li><blockquote><p>q</p></blockquote></li><li>z</li></ul>',
  '<ul><li><pre>code</pre></li></ul>',
];
/** Pastes that end in a rule or a table further in, and what else a reader of blocks has to mend */
const RICH_ENDS = [
  '<blockquote><p>q</p><hr></blockquote>',
  '<ul><li>a</li><li>b<hr></li></ul>',
  '<blockquote><ul><li>w</li></ul><hr><hr></blockquote>',
  '<blockquote><table><tr><td>1</td></tr></table><hr></blockquote>',
  '<blockquote><ul><li>w</li></ul></blockquote>',
  '<ul><li>x<table><tr><td>1</td></tr></table></li></ul>',
  '<ol><li>x</li></ol><hr>',
  '<p>a</p><ul><li><hr></li><li>text</li></ul><p>rest</p>',
  '<p>a</p><ul><li><blockquote><p>q</p></blockquote></li><li>B</li></ul>',
  '<p>a</p><ul><li><ul><li>n</li></ul></li><li>B</li></ul>',
  '<pre>line1<br>line2</pre>',
  '<pre><code class="language-a`b">x</code></pre>',
  '<pre><code class="language-c++">x</code></pre>',
  '<ol start="5abc"><li>a</li></ol>',
  '<p>a</p><hr>',
];
/** And at a few */
const RICH_ONCE = [
  '<div>one</div><div>two <i>three</i></div><div><br></div><div>four</div>',
  'text <p>then a paragraph</p> and text',
  '<span>a</span><br><span>b</span>',
  '<article><header><h1>T</h1></header><section>  <p> spaced   out </p>\n <p>b</p></section></article>',
  '<ul><li>a</li><ul><li>nested</li></ul><li>b</li></ul>',
  '<li>a</li><li>b</li>',
  '<ul><li><p>a</p></li><li><h3>head</h3></li></ul>',
  '<p>see <img src="https://x.com/p.png" alt="p"> here</p>',
  '<img src="https://x.com/p.png" alt="p" title="t">',
  '<p>before</p><table><tr><th>a</th><th>b</th></tr><tr><td>1</td></tr></table><p>after</p>',
  '<b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr" style="line-height:1.38;"><span style="font-weight:700;white-space:pre-wrap;">Bold</span><span style="font-weight:400;white-space:pre-wrap;"> plain  two</span></p><ul><li dir="ltr" style="font-weight:400;white-space:pre;"><p role="presentation"><span style="font-style:italic;">it</span></p></li></ul></b>',
  '<dl><dt>term</dt><dd>what it is</dd></dl>',
  '<p>a<br>b<br></p>',
  '<p>one<p>two<ul><li>x<li>y</ul>',
  '<h1>only</h1>',
  '<p><code>x</code> and <s>y</s> <a href="javascript:alert(1)">z</a></p>',
  '<a href="https://x.com"><h2>in a link</h2></a>',
  '<blockquote>bare<ul><li>x</li></ul></blockquote><p>z</p>',
  '<pre>a\n  b</pre><p>c</p>',
  '<p data-pm-slice="1 1 []">own <strong>copy</strong></p>',
  '<ul data-pm-slice="3 3 []"><li><p>own a</p></li><li><p>own b</p></li></ul>',
  '<p data-pm-slice="1 1 [&quot;bulletList&quot;,null,&quot;listItem&quot;,null]">of an item</p>',
  '<h2 data-pm-slice="1 1 []">own heading</h2>',
  '<button>Press</button><label><input type="checkbox"> a box</label>',
];
/** A table copied from Google Sheets, and its text */
const SHEETS =
  '<meta charset="utf-8"><google-sheets-html-origin><style type="text/css"><!--td {border: 1px solid #cccccc;}br {mso-data-placement:same-cell;}--></style><table xmlns="http://www.w3.org/1999/xhtml" cellspacing="0" cellpadding="0" dir="ltr" border="1" style="table-layout:fixed;font-size:10pt;font-family:Arial;width:0px;border-collapse:collapse;border:none" data-sheets-root="1"><colgroup><col width="100"/><col width="100"/></colgroup><tbody><tr style="height:21px;"><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;">Name</td><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;">Q &amp; A</td></tr><tr style="height:21px;"><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;">milk<br>eggs</td><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;text-align:right;" data-sheets-value="{&quot;1&quot;:3,&quot;3&quot;:2}">2</td></tr></tbody></table>';
const SHEETS_TEXT = 'Name\tQ & A\n"milk\neggs"\t2';
/** A range copied from Excel, and its text */
const EXCEL = [
  '<html xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">',
  '<head><meta http-equiv=Content-Type content="text/html; charset=utf-8"><meta name=ProgId content=Excel.Sheet>',
  '<style><!--table {mso-displayed-decimal-separator:"\\.";} .xl65 {mso-number-format:"\\@";} --></style></head>',
  '<body link="#0563C1" vlink="#954F72"><table border=0 cellpadding=0 cellspacing=0 width=128 style=\'border-collapse:collapse;width:96pt\'>',
  '<!--StartFragment-->',
  " <col width=64 span=2 style='width:48pt'>",
  " <tr height=20 style='height:15.0pt'>",
  "  <td height=20 class=xl65 width=64 style='height:15.0pt;width:48pt'>first&nbsp;name</td>",
  "  <td class=xl65 width=64 style='width:48pt'>a  &lt;b&gt;</td>",
  ' </tr>',
  " <tr height=20 style='height:15.0pt'>",
  "  <td height=20 align=right style='height:15.0pt'>1&#46;5</td>",
  '  <td align=right>&#x32;</td>',
  ' </tr>',
  '<!--EndFragment-->',
  '</table></body></html>',
].join('\r\n');
const EXCEL_TEXT = 'first name\ta  <b>\r\n1.5\t2\r\n';
/** A table with a script in it */
const SCRIPTED =
  '<table><tr><td>a<script>alert(1)</script></td><td><style>td{}</style>b<!-- c --></td></tr></table>';
/** A table with a header row, one column centred */
const HEADED =
  '<table><thead><tr><th>h</th><th align="center">i</th></tr></thead><tbody><tr><td>1</td><td data-align="right">2</td></tr></tbody></table>';

/** A table with marks in tags and in styles, and a link */
const STYLED =
  '<table><tr><td style="font-weight:bold">a <i>i</i> <b style="font-weight:normal">n</b></td><td><span style="text-decoration: underline line-through">s</span> <a href="https://x.com/a?b=1&amp;c">l <code>c</code></a> <strong><em>e</em></strong> <a href="javascript:alert(1)">j</a></td></tr></table>';
/** A table with whitespace, breaks and paragraphs in its cells */
const SPACES =
  '<table>\n <tr>\n  <td>  a \n\t b  </td>\n  <td><p> p </p><p>q<br> r<br></p><div>d</div>e<br></td>\n  <td></td><td><br></td></tr>\n <tr><td>x</td></tr></table>';

/** Scenarios: `[start, steps]`, written by hand: what people do in a description. */
const scenarios: [string, Plan[]][] = [
  // Typing and deleting
  ['Hello‸', [typed(' world')]],
  ['Hello world‸', [del(6)]],
  ['Hel‸lo', [typed('p, ')]],
  ['Hello ‸world', [{ select: [0, 5], text: '' }]],
  ['Größe 😀‸', [del(2), typed('x')]],
  ['teh‸ is', [{ select: [0, 3], text: 'the' }]],
  ['‸', [typed('Zażółć 😀 x')]],
  ['abc‸', [{ del: 1 }]],
  ['a😀‸', [{ del: 2 }]],
  ['one‸ two', [{ fwd: 4 }]],
  // The empty line the editor keeps below a list, quote, code or heading (trailingNode) comes with
  // the first change and is then in the Markdown; a note ending in a paragraph has none.
  ['- ‸a', [typed('x')]],
  ['> ‸q', [typed('x')]],
  ['```\n‸c\n```', [typed('x')]],
  ['# ‸h', [typed('x')]],
  ['‸p', [typed('x')]],
  ['- a\n\n‸p', [typed('x')]],
  // Marks continue as typed text gets them
  ['**bo‸ld**', [typed('X')]],
  ['**bold‸** end', [typed('x')]],
  ['**bold**‸ end', [typed('x')]],
  ['a *it‸* b', [del(2), typed('!')]],
  ['[link‸](https://x.com) end', [typed('x')]],
  ['`co‸de`', [typed('d')]],
  // Enter splits
  ['Hello ‸world', [enter]],
  ['Hello‸', [enter, typed('x')]],
  ['‸Hello', [enter]],
  ['a‸\n\nb', [enter]],
  ['a\n\n‸', [enter, typed('z')]],
  ['**bold‸**', [enter, typed('x')]],
  ['**bo‸ld**', [enter]],
  ['# Tit‸le', [enter]],
  ['# Title‸', [enter, typed('x')]],
  ['# ‸Title', [enter]],
  ['a‸b', [shiftEnter, typed('c')]],
  ['**a‸**', [shiftEnter, typed('b')]],
  ['> quote‸', [enter, typed('more')]],
  ['> a\n>\n> ‸', [enter]],
  ['> ‸\n>\n> b', [enter]],
  ['> a‸b', [enter]],
  // Lists: Enter
  ['- a‸', [enter, typed('b')]],
  ['- a‸\n- b', [enter]],
  ['- a‸b', [enter]],
  ['- ‸a', [enter]],
  ['- ‸', [enter]],
  ['- a\n- ‸', [enter]],
  ['- a\n- ‸\n- c', [enter]],
  ['1. a‸', [enter, typed('b')]],
  ['1. a\n2. ‸', [enter, typed('x')]],
  ['3. a‸\n4. b', [enter]],
  ['- [ ] a‸', [enter, typed('b')]],
  ['- [x] a‸', [enter]],
  ['- [x] ‸a', [enter]],
  ['- [x] a‸b', [enter]],
  ['- [ ] ‸', [enter]],
  ['- [ ] a\n- [ ] ‸', [enter]],
  ['- a\n  - b‸', [enter, typed('c')]],
  ['- a\n  - ‸', [enter]],
  ['- a\n  - b‸\n- c', [enter]],
  ['- [ ] a\n  - [x] b‸', [enter]],
  ['- a\n  - b\n  - ‸', [enter, enter]],
  ['- a‸\n  - b', [enter]],
  ['- **a‸**', [enter, typed('b')]],
  // Backspace
  ['- a\n- ‸b', [back]],
  ['- a\n- ‸', [back]],
  ['- ‸a', [back]],
  ['- a\n\n‸b', [back]],
  ['a\n\n‸b', [back]],
  ['a\n\n\n\n‸b', [back]],
  ['a\n\n# ‸T', [back]],
  ['# ‸', [back]],
  ['a\n\n# ‸', [back]],
  ['> ‸a', [back]],
  ['x\n\n> ‸a\n> b', [back]],
  ['> a\n\n‸b', [back]],
  ['> a\n> ‸b', [{ del: 1 }]],
  ['1. a\n2. ‸b', [back]],
  ['- [ ] a\n- [ ] ‸b', [back]],
  ['- [x] ‸a', [back]],
  ['- a\n  - ‸b', [back]],
  ['- a\n  - ‸b\n  - c', [back]],
  ['- a\n- b\n  - c\n- ‸d', [back]],
  ['```\n‸\n```', [back]],
  ['```\nx\n```\n\n‸b', [back]],
  ['---\n\n‸b', [back]],
  // Tab and Shift-Tab
  ['- a\n- ‸b', [tab]],
  ['- ‸a', [tab]],
  ['- a\n  - ‸b', [shiftTab]],
  ['- a\n  - ‸b\n  - c', [shiftTab]],
  ['- a\n  - b\n- ‸c', [tab]],
  ['- a\n- b‸\n- c', [tab, shiftTab]],
  ['- [ ] a\n- [x] ‸b', [tab]],
  ['- [ ] a\n  - [x] ‸b', [shiftTab]],
  ['1. a\n2. ‸b', [tab]],
  ['- a‸', [shiftTab]],
  ['text‸', [tab]],
  ['- a\n\n‸b', [tab]],
  // Checkboxes
  ['- [ ] a‸', [toggle]],
  ['- [x] a‸b', [toggle]],
  ['- [ ] a\n  - [ ] b‸', [toggle]],
  ['- a‸', [toggle]],
  ['- [ ] a‸\n- [ ] b', [toggle, enter, typed('c')]],
  // Input rules: blocks
  ['‸', [typed('- '), typed('a')]],
  ['‸', [typed('* a')]],
  ['‸', [typed('+ a')]],
  ['‸', [typed('1. a')]],
  ['‸', [typed('7. a'), enter, typed('b')]],
  ['‸', [typed('# T')]],
  ['‸', [typed('### T')]],
  ['‸', [typed('####### T')]],
  ['‸', [typed('> q')]],
  ['‸', [typed('- [ ] t')]],
  ['‸', [typed('- [x] t')]],
  ['‸', [typed('[ ] t')]],
  ['‸', [typed('[x] t')]],
  ['‸', [typed('- '), typed('[ ] '), typed('t')]],
  ['‸', [typed('```'), typed(' '), typed('let a;')]],
  ['‸', [typed('```ts '), typed('let a;')]],
  ['‸', [typed('~~~ x')]],
  ['‸', [typed('---')]],
  ['‸', [typed('--'), typed('-'), typed('t')]],
  ['‸', [typed('*** t')]],
  ['‸', [typed('## '), enter, typed('t')]],
  ['‸', [typed('##'), enter]],
  ['‸', [typed('-'), enter]],
  ['‸', [typed('```'), enter, typed('c')]],
  ['a\n\n‸', [typed('- x')]],
  ['- a\n\n‸', [typed('- b')]],
  ['- a\n\n‸', [typed('2. b')]],
  ['1. a\n\n‸', [typed('2. b')]],
  ['> a\n\n‸', [typed('> b')]],
  ['- a\n- ‸', [typed('# t')]],
  ['- a\n- ‸', [typed('- b')]],
  ['> ‸', [typed('# t')]],
  ['> ‸', [typed('- t')]],
  ['> ‸', [typed('> t')]],
  ['x ‸', [typed('# t')]],
  ['# H‸', [typed('# t')]],
  ['‸text', [typed('# ')]],
  ['```\nx‸\n```', [typed('# ')]],
  // Input rules: marks, links and pictures
  ['‸', [typed('**bold** x')]],
  ['‸', [typed('a **bold** b')]],
  ['‸', [typed('__bold__ x')]],
  ['‸', [typed('*it* x')]],
  ['‸', [typed('_it_ x')]],
  ['‸', [typed('~~s~~ x')]],
  ['‸', [typed('`c` x')]],
  ['‸', [typed('x `c`y')]],
  ['‸', [typed('**a *b* c**')]],
  ['‸', [typed('a*b*')]],
  ['‸', [typed('snake_case_name')]],
  ['‸', [typed('2 * 3 * 4')]],
  ['‸', [typed('[t](https://x.com) end')]],
  ['‸', [typed('see [t](https://x.com/a_b) now')]],
  ['‸', [typed('[t](javascript:alert) x')]],
  ['‸', [typed('[t](www.x.com)')]],
  ['‸', [typed('![alt](https://x.com/a.png) x')]],
  ['‸', [typed('![a b](https://x.com/a.png)')]],
  ['**b** ‸', [typed('[t](https://x.com)')]],
  ['‸', [typed('see https://example.com/a?b=1 now')]],
  ['‸', [typed('see www.example.com now')]],
  ['‸', [typed('see https://example.com'), enter]],
  ['‸', [typed('a https://x.com, b')]],
  ['‸', [typed('(https://x.com) b')]],
  ['‸', [typed('`https://x.com` b')]],
  ['‸', [typed('https://x.com'), typed('/path ')]],
  // Code blocks
  ['```\nlet a;‸\n```', [enter, typed('b')]],
  ['```\nlet a;‸\n```', [enter, enter, enter]],
  ['```\nlet a;\n‸\n```', [enter]],
  ['```\nab‸\n```', [shiftEnter, typed('c')]],
  ['```\n‸\n```', [back, typed('x')]],
  ['```\n‸x\n```', [back]],
  ['```\na‸\n```\n\nb', [typed('*b*')]],
  ['```\n‸\n```', [typed('**b**')]],
  ['```\n‸x\n```', [tab]],
  ['```\nx‸\n```', [shiftTab]],
  ['```\n  x‸\n```', [shiftTab]],
  ['a\n\n```\n‸\n```', [back]],
  ['a\n\n```\n‸x\n```', [back]],
  ['```\nx\n```\n\n‸', [back]],
  ['```ts\nlet a;‸\n```', [enter, typed('b')]],
  ['```ts\n‸\n```', [back]],
  ['```\nab‸\n```', [{ select: [0, 2], text: '' }]],
  ['```\na‸b\n```', [enter, enter]],
  ['```\n‸\n```', [enter]],
  ['```\n‸\n```', [enter, enter]],
  ['```\n‸\n```', [enter, enter, enter, typed('t')]],
  ['```\na‸\n```\n\nb', [enter, enter, enter, typed('t')]],
  ['```\nlet a;‸\n```', [enter, enter, enter, enter, typed('t')]],
  ['```\n‸x\n```', [shiftEnter, typed('t')]],
  ['```\nx‸\n```', [shiftEnter, typed('t')]],
  ['```mermaid\ngraph TD;‸\n```', [enter, typed('A-->B')]],
  ['```\n‸\n```', [typed('a'), enter, typed('b'), enter, typed('c')]],
  // Tables: typing in a cell
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [typed('x')]],
  ['| a‸ | b |\n| --- | --- |\n| 1 | 2 |', [typed('x')]],
  ['| a | b |\n| --- | --- |\n| 1 | 2‸ |', [del(1), typed('y')]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('hello world')]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('**b** x')]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('[t](https://x.com) end')]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('a | b')]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('- a')]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('# a')]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('> a')]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('1. a')]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('```'), typed(' '), typed('x')]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('---')]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('see https://example.com now')]],
  ['| a | b |\n| --- | --- |\n| `c‸` | 2 |', [typed('d')]],
  ['| a‸ | b |\n| :-- | --: |\n| 1 | 2 |', [typed('x')]],
  ['| a | b |\n| :-- | --: |\n| 1 | 2‸ |', [typed('x')]],
  // Tables: Enter, Shift-Enter and Backspace in a cell
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [enter]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [enter, typed('x')]],
  ['| a | b |\n| --- | --- |\n| 1‸2 | 2 |', [enter]],
  ['| a | b |\n| --- | --- |\n| 1 | 2‸ |', [enter, typed('x')]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [enter]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [enter, enter]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [enter, enter, enter]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [shiftEnter, typed('x')]],
  ['| a | b |\n| --- | --- |\n| 1 | 2‸ |', [shiftEnter, typed('x')]],
  ['| a | b |\n| --- | --- |\n| 1‸2 | 2 |', [shiftEnter]],
  ['| a | b |\n| --- | --- |\n| ‸1 | 2 |', [back]],
  ['| a | b |\n| --- | --- |\n| 1 | ‸2 |', [back]],
  ['| ‸a | b |\n| --- | --- |\n| 1 | 2 |', [back]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [back]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [enter, back]],
  ['| a | b |\n| --- | --- |\n| 1 | 2 |\n\nx\n\n‸', [back]],
  ['| a | b |\n| --- | --- |\n| 1 | 2 |\n\n‸x', [back]],
  ['| a | b |\n| --- | --- |\n| 1 | 2 |\n\n‸x', [back, back]],
  ['| a | b |\n| --- | --- |\n| 1 | 2 |\n\n# ‸x', [back]],
  ['x\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n‸y', [back, back, typed('z')]],
  ['| a | b |\n| --- | --- |\n| 1 | 2 |\n\n‸**x** y', [back]],
  ['| a | b |\n| --- | --- |\n| 1 | |\n\n‸x', [back]],
  // Tables: a table pasted into a cell goes over the cells from there, the table growing
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [paste('| x | y |\n| --- | --- |\n| 3 | 4 |')]],
  ['| a | b |\n| --- | --- |\n| ‸1 | 2 |', [paste('| x |\n| --- |\n| 3 |')]],
  ['| a | b |\n| --- | --- |\n| 1 | 2‸ |', [paste('| x | y |\n| --- | --- |\n| 3 | 4 |')]],
  ['| a‸ | b |\n| --- | --- |\n| 1 | 2 |', [paste('| x | y |\n| --- | --- |\n| 3 | 4 |')]],
  [
    '| a | b |\n| --- | --- |\n| 1‸ | 2 |',
    [paste('| x | y |\n| --- | --- |\n| 3 | 4 |'), typed('!')],
  ],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [paste('| x | y | z |\n| --- | --- | --- |\n| 3 |')]],
  // Tables: Tab and Shift-Tab
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [tab]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [tab, typed('x')]],
  ['| a‸ | b |\n| --- | --- |\n| 1 | 2 |', [tab]],
  ['| a‸ | b |\n| --- | --- |\n| 1 | 2 |', [tab, typed('x')]],
  ['| a | b |\n| --- | --- |\n| 1 | 2‸ |', [tab]],
  ['| a | b |\n| --- | --- |\n| 1 | 2‸ |', [tab, tab]],
  ['| a | b |\n| --- | --- |\n| 1 | 2‸ |', [tab]],
  ['| a | b |\n| --- | --- |\n| 1 | 2‸ |', [tab, typed('x')]],
  ['| a | b |\n| --- | --- |\n| 1 | 2‸ |', [tab, tab, tab, typed('x')]],
  ['| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4‸ |', [tab, typed('x')]],
  ['| a | b |\n| :-- | --: |\n| 1 | 2‸ |', [tab, typed('x')]],
  ['| a | b | c |\n| --- | --- | --- |\n| 1 | 2 | 3‸ |', [tab, typed('x')]],
  ['| a | b |\n| --- | --- |\n| 1 | 2‸ |\n\nx', [tab, typed('x')]],
  ['| a | b |\n| --- | --- |\n| 1 | 2 |\n\n‸x', [tab]],
  ['| a | b |\n| --- | --- |\n| 1 | 2‸ |', [tab, shiftTab]],
  ['| a | b |\n| --- | --- |\n| 1 | ‸2 |', [shiftTab]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [shiftTab]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [shiftTab, typed('x')]],
  ['| a‸ | b |\n| --- | --- |\n| 1 | 2 |', [shiftTab]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [enter, tab]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [enter, shiftTab]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [typed('- x'), tab]],
  // Tables: blocks in a cell (the rules work there; Tab, Enter and Backspace follow the list's)
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('- a'), enter, typed('b')]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('- a'), enter, enter]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('- a'), enter, enter, enter]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('- a'), enter, typed('b'), tab]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('- a'), enter, typed('b'), tab, tab]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('- a'), enter, typed('b'), tab, shiftTab]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('- a'), tab]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('- a'), shiftTab]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('- a'), enter, back]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('# a'), enter, typed('b')]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('> a'), enter, enter]],
  [
    '| a | b |\n| --- | --- |\n| ‸ | 2 |',
    [typed('```'), typed(' '), typed('x'), enter, typed('y')],
  ],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('```'), typed(' '), typed('x'), tab]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('- [ ] a'), enter, typed('b'), tab]],
  ['| a‸ | b |\n| --- | --- |', [tab]],
  ['| a | b‸ |\n| --- | --- |', [tab, typed('x'), tab, typed('y')]],
  ['| a | b‸ |\n| --- | --- |', [tab, shiftTab]],
  ['| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3‸ | 4 |', [tab, tab, shiftTab, shiftTab, shiftTab]],
  ['| a‸ | b |\n| --- | --- |\n| 1 | 2 |', [tab, tab, tab, tab, typed('x')]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [enter, typed('x'), enter, enter, tab, shiftTab]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [enter, typed('x'), enter, typed('y')]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [enter, typed('- a'), enter, enter]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [enter, typed('> a'), enter, enter]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('- a'), enter, back]],
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [typed('> a'), enter, back]],
  // Tables: paste in a cell
  ['| a | b |\n| --- | --- |\n| ‸ | 2 |', [paste('one line')]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [paste('x\ny')]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [paste('**b** and `c`')]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [paste('- a\n- b')]],
  ['| a | b |\n| --- | --- |\n| 1‸ | 2 |', [paste('https://example.com')]],
  ['| a‸ | b |\n| --- | --- |\n| 1 | 2 |', [paste('x\ny')]],
  // Paste
  ['‸', [paste('one line')]],
  ['Hello ‸world', [paste('big')]],
  ['Hello ‸world', [paste('big\nbad')]],
  ['Hello ‸world', [paste('a\n\nb\nc')]],
  ['‸', [paste('one\ntwo\nthree')]],
  ['# Head‸', [paste('x\ny')]],
  ['# He‸ad', [paste('x\ny')]],
  ['- a‸', [paste('x\ny')]],
  ['> q‸', [paste('x\ny')]],
  ['‸', [paste('- a\n- b')]],
  ['‸', [paste('- [ ] a\n- [x] b')]],
  ['‸', [paste('1. a\n2. b')]],
  ['‸', [paste('# Title\n\nbody')]],
  ['Hello ‸world', [paste('- a\n- b')]],
  ['Hello‸', [paste('- a\n- b')]],
  ['‸Hello', [paste('- a\n- b')]],
  ['a\n\n‸', [paste('- a\n- b')]],
  ['- x‸', [paste('- a\n- b')]],
  ['- x‸\n- y', [paste('- a\n- b')]],
  ['- ‸', [paste('- a\n- b')]],
  ['> q‸', [paste('- a\n- b')]],
  ['‸', [paste('| a | b |\n| --- | --- |\n| 1 | 2 |')]],
  ['x‸', [paste('| a | b |\n| --- | --- |\n| 1 | 2 |')]],
  ['‸', [paste('see [t](https://x.com) and **b**')]],
  ['Hi ‸', [paste('**bold** and `code`')]],
  ['**b‸**', [paste('plain\nlines')]],
  ['‸', [paste('> quote\n> more')]],
  ['‸', [paste('```\ncode\n```')]],
  ['```\n‸\n```', [paste('- not\n- a list')]],
  ['```\nab‸\n```', [paste('x\ny')]],
  ['‸', [paste('plain with *stars* only')]],
  ['‸', [paste('line one\r\nline two')]],
  ['a‸', [paste('')]],
  ['‸', [paste('https://example.com')]],
  ['say ‸', [paste('https://example.com now')]],
  ['‸Hello', [paste('# H\n\nbody')]],
  ['a‸b', [paste('# H\n\nbody')]],
  ['a‸b', [paste('> q\n\nz')]],
  ['‸b', [paste('> q')]],
  ['a‸', [paste('> q')]],
  ['a‸b', [paste('```\ncode\n```')]],
  ['> a‸b', [paste('- a\n- b')]],
  ['# T‸', [paste('# H\n\nbody')]],
  ['‸', [paste('a\n\n\n\nb')]],
  ['- x‸', [paste('- a\n  - b')]],
  ['- [ ] x‸', [paste('- a\n- b')]],
  ['- [ ] x‸', [paste('p\nq')]],
  ['**a‸b**', [paste('p\nq')]],
  ['a‸', [paste('p\n\n- l')]],
  ['a‸b', [paste('p\n\n- l')]],
  ['a‸b', [paste('- l\n\np')]],
  ['- a\n- ‸', [paste('- x\n- y')]],
  ['‸', [paste('[t](https://x.com)')]],
  ['- x‸', [paste('```\ncode\n```')]],
  ['‸', [paste('- a\n\n  para\n- b')]],
  ['a🇩🇪‸', [{ del: 4 }]],
  ['`see ‸`', [typed('[a](https://x.com)')]],
  ['‸`code`', [typed('# ')]],
  ['`1.‸`', [typed(' ')]],
  ['- ‸', [paste('- [ ] a\n- [ ] b')]],
  ['1. x\n2. ‸', [paste('1. a\n2. b')]],
  ['‸', [paste('**a\rb**')]],
  ['‸', [paste('**a b**\r\nc')]],
  ['‸', [typed('me@example.com ')]],
  ['‸', [typed('see http://localhost:3000 now')]],
  ['‸', [typed('http://203.0.113.5/x ')]],
  ['‸', [typed('http://x.zzzz ')]],
  ['‸', [typed('example.com ')]],
  ['‸', [typed('www.x ')]],
  ['**x** ‸', [{ select: [2, 2], text: ' '.repeat(599) }, typed('-'), typed(' ')]],
  ['| a | b |\n| --- | --- |\n| 1 | 2 |\n\n‸', [back]],
  // A numbered list pasted as plain text is the list extension's own paste (replaceSelectionWith).
  ['‸', [paste('1. a\n2. b')]],
  ['x‸', [paste('1. a\n2. b')]],
  ['‸x', [paste('1. a\n2. b')]],
  ['a‸b', [paste('1. a\n2. b')]],
  ['> ‸', [paste('3. a\n4. b')]],
  ['> q‸', [paste('1) a\n2) b')]],
  ['- a\n- ‸', [paste('1. a\n2. b')]],
  ['- ‸', [paste('1. a\n2. b')]],
  ['- a‸', [paste('1. a\n2. b')]],
  ['- ‸a', [paste('1. a\n2. b')]],
  ['- a\n- ‸b\n- c', [paste('1. a\n2. b')]],
  ['- a\n\n  ‸', [paste('1. a\n2. b')]],
  ['# ‸', [paste('1. a\n2. b')]],
  ['# h‸', [paste('1. a\n2. b')]],
  ['- [ ] ‸', [paste('1. a\n2. b')]],
  ['‸', [paste('1. a\n3. b')]],
  ['‸', [paste('1. **a**\n2. b')]],
  ['‸', [paste('2. a\n3. b')]],
  ['‸', [paste('1. a\n\n2. b\n')]],
  ['‸', [paste('1. a')]],
  ['- ‸', [paste('# h\n\ntext')]],
  ['- a\n- ‸', [paste('# h\n\ntext')]],
  ['‸x', [paste('| a | b |\n| --- | --- |\n| 1 | 2 |')]],
  ['a‸b', [paste('| a | b |\n| --- | --- |\n| 1 | 2 |')]],
  ['- ‸', [paste('| a | b |\n| --- | --- |\n| 1 | 2 |')]],
  ['‸', [paste('---')]],
  ['x‸', [paste('---')]],
  ['a‸b', [paste('---')]],
  ['- ‸', [paste('---')]],
  ['> ‸', [paste('> q')]],
  ['> a\n> ‸', [paste('> q\n\n> r')]],
  ['‸', [pasteTwin('- [x] a\n- [ ] b', '<meta charset="utf-8"><span>- [x] a\n- [ ] b</span>')]],
  ['x‸', [pasteTwin('**a** b', '<meta charset="utf-8"><span>**a** b</span>')]],
  ['‸', [pasteTwin('1. a\n2. b', '<meta charset="utf-8"><span>1. a\n2. b</span>')]],
  ['- ‸', [pasteTwin('# h\n\ntext', '<meta charset="utf-8"><span># h</span>')]],
  ['‸', [pasteTwin('just words', '<meta charset="utf-8"><span>just words</span>')]],
  ['‸', [paste('1. a\n- b')]],
  ['- a\n- ‸', [paste('- [ ] a\n- [ ] b')]],
  ['- ‸\n- c', [paste('- [ ] a\n- [ ] b')]],
  ['- [ ] ‸', [paste('- a\n- b')]],
  ['- a\n  - ‸', [paste('- [ ] a\n- [ ] b')]],
  ['> - ‸', [paste('- [ ] a\n- [ ] b')]],
  ['1. ‸', [paste('- a\n- b')]],
  ['1. ‸', [paste('- [ ] a')]],
  ['- ‸', [paste('1. a\n2. b')]],
  ['- a\n- ‸', [paste('1. a\n2. b')]],
  ['‸', [typed('localhost ')]],
  ['‸', [typed('localhost:3000 ')]],
  ['‸', [typed('localhost/x ')]],
  ['‸', [typed('user@localhost ')]],
  ['‸', [typed('x.dev/a ')]],
  ['‸', [typed('foo.zz ')]],
  ['‸', [typed('a@x.zz ')]],
  ['‸', [typed('HTTP://X.COM ')]],
  ['‸', [typed('(example.org) ')]],
  ['‸', [typed('www.foo.com/a-b_c ')]],
  ['‸', [typed('http://localhost:3000/x?y=1 ')]],
  ['> ‸', [paste('# h\n\ntext')]],
  ['- ‸', [paste('> q\n\nr')]],
  ['1. ‸', [paste('# h')]],
  ['> - ‸', [paste('- [ ] a')]],
  ['- [ ] ‸', [paste('- a\n- b')]],
  ['1. ‸', [paste('```\ncode\n```')]],
  ['- ‸', [paste('```\ncode\n```')]],
  ['- ‸\n- c', [paste('# h\n\ntext')]],
  ['‸', [paste('> q\n\ntext')]],
  ['> a\n>\n> ‸', [paste('- x\n- y')]],
  ['- a\n\n  ‸', [paste('- x\n- y')]],
  ['- a\n\n  ‸', [paste('# h\n\ntext')]],
  ['1. ‸', [paste('- [ ] a\n- [x] b')]],
  ['- ‸', [paste('**bold** and `code`')]],
  ['> ‸', [paste('| a | b |\n| --- | --- |\n| 1 | 2 |')]],
  ['- ‸', [paste('---')]],
  ['- a\n- ‸', [paste('---')]],
  // Tables: a range of cells (Shift and the arrows, a drag) and what the keys do on it
  [T3.replace('a ', 'a‸ '), [shift('right')]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shift('down'), shift('down')]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shift('down'), shift('down'), shift('down')]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shift('left')]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shift('left'), shift('left')]],
  [T3.replace(' a', ' ‸a'), [shift('left')]],
  [T3.replace(' b', ' ‸b'), [shift('left')]],
  [T3.replace('x y', 'x‸ y'), [shift('right')]],
  [T3.replace('x y', 'x y‸'), [shift('up')]],
  [T3.replace(' a', ' ‸a'), [shift('down')]],
  [T3.replace('a ', 'a‸ '), [shift('right'), arrow('right')]],
  [T3.replace('a ', 'a‸ '), [shift('right'), arrow('left')]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shift('down'), arrow('up')]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shift('down'), arrow('down')]],
  [T3.replace('z ', 'z‸ '), [shift('left'), arrow('left')]],
  // A plain arrow at a cell's edge goes to the next cell, across rows, or out of the table
  [T3.replace('a ', 'a‸ '), [arrow('right')]],
  [T3.replace(' b', ' ‸b'), [arrow('left')]],
  [T3.replace('b ', 'b‸ '), [arrow('right')]],
  [T3.replace(' 1', ' ‸1'), [arrow('left')]],
  [T3.replace('z ', 'z‸ '), [arrow('right')]],
  [T3.replace('z ', 'z‸ ') + '\n\nq', [arrow('right')]],
  ['p\n\n' + T3.replace(' a', ' ‸a'), [arrow('left')]],
  [T3.replace('x y', 'x‸ y'), [arrow('right')]],
  [T3.replace('a ', 'a‸ '), [arrow('down')]],
  [T3.replace('a ', 'a‸ '), [arrow('down'), arrow('down'), arrow('up')]],
  [T3.replace('z ', 'z‸ '), [arrow('up')]],
  [T3.replace('z ', 'z‸ ') + '\n\nq', [arrow('down')]],
  ['p\n\n' + T3.replace(' b', ' ‸b'), [arrow('up')]],
  // At the note's start there is nothing before the table: up goes to its start. (Left there puts
  // the web's gap cursor before the table, which the native editor doesn't have: it stays.)
  [T3.replace(' b', ' ‸b'), [arrow('up')]],
  // A click with Shift on a cell: a range from the caret's cell, or the range's anchor
  [T3.replace('a ', 'a‸ '), [shiftClick([2, 1])]],
  [T3.replace('a ', 'a‸ '), [shiftClick([0, 0])]],
  [T3.replace('z ', 'z‸ '), [shiftClick([0, 0]), shiftClick([1, 0])]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shiftClick([2, 0])]],
  [T3.replace('a ', 'a‸ '), [shiftClick([1, 1]), { type: 'X' }]],
  [T3.replace('a ', 'a‸ ') + '\n\n' + T3, [shiftClick([1, 1], [1])]],
  [T3.replace('a ', 'a‸ '), [shift('right'), back]],
  [T3.replace('1 ', '1‸ '), [shift('right'), shift('down'), back, back]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shift('down'), shift('down'), back]],
  [
    'p\n\n' + T3.replace('a ', 'a‸ ') + '\n\nq',
    [shift('right'), shift('down'), shift('down'), back],
  ],
  [T3.replace('a ', 'a‸ ') + '\n\nq', [shift('right'), shift('down'), shift('down'), back]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shift('down'), mark('bold')]],
  // Typing, Enter, Tab or a paste over a range of cells. (A paste over the header row isn't
  // here: prosemirror-tables puts body cells there, and the Markdown then gets an empty header.)
  [T3.replace('a ', 'a‸ '), [shift('right'), { type: 'X' }]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shift('down'), { type: 'XY' }]],
  [T3.replace('1 ', '1‸ '), [shift('right'), shift('down'), { type: 'X' }]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shift('down'), shift('down'), { type: 'X' }]],
  [T3.replace(' z', ' ‸z'), [shift('left'), shift('up'), { type: 'X' }]],
  [T3.replace('a ', 'a‸ '), [shift('right'), enter]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shiftEnter]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shift('down'), enter]],
  [T3.replace(' z', ' ‸z'), [shift('left'), shift('up'), enter]],
  [T3.replace('a ', 'a‸ '), [shift('right'), tab]],
  [T3.replace(' z', ' ‸z'), [shift('left'), shift('up'), tab]],
  [T3.replace(' z', ' ‸z'), [shift('left'), shift('up'), shiftTab]],
  [T3.replace(' z', ' ‸z'), [shift('left'), shift('up'), paste('Z')]],
  [T3.replace('1 ', '1‸ '), [shift('right'), shift('down'), paste('p\n\nq')]],
  [T3.replace('1 ', '1‸ '), [shift('right'), shift('down'), paste('**Z**')]],
  [T3.replace('1 ', '1‸ '), [shift('right'), paste('Z'), { type: 'W' }]],
  [
    T3.replace('1 ', '1‸ '),
    [shift('right'), shift('down'), paste('| p | q |\n| --- | --- |\n| r | s |')],
  ],
  [T3.replace('1 ', '1‸ '), [shift('right'), shift('down'), paste('| p |\n| --- |\n| r |\n| t |')]],
  [
    T3.replace('1 ', '1‸ '),
    [shift('right'), shift('down'), paste('| p | q | o |\n| --- | --- | --- |')],
  ],
  [T3.replace('1 ', '1‸ '), [shift('right'), paste('Z'), enter]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shift('down'), mark('bold'), mark('bold')]],
  [T3.replace('1 ', '1‸ '), [shift('right'), mark('bold')]],
  [T3.replace('1 ', '1‸ '), [shift('right'), shift('down'), mark('italic')]],
  [T3.replace('1 ', '1‸ '), [shift('right'), shift('down'), mark('strike')]],
  [T3.replace('1 ', '1‸ '), [shift('right'), shift('down'), mark('code')]],
  [T3.replace('1 ', '1‸ '), [shift('right'), shift('down'), mark('code'), mark('bold')]],
  [T3.replace('1 ', '1‸ '), [shift('right'), shift('down'), mark('code'), mark('code')]],
  ['| `a‸` | b |\n| --- | --- |\n| 1 | 2 |', [shift('right'), mark('bold'), mark('bold')]],
  ['| *a*‸ | b |\n| --- | --- |\n| 1 | 2 |', [shift('right'), mark('italic')]],
  ['| ‸ | |\n| --- | --- |\n| 1 | 2 |', [shift('right'), mark('bold')]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shift('down'), shift('down'), copy]],
  [T3.replace('a ', 'a‸ '), [shift('right'), copy, mark('bold'), copy]],
  // Cells copied as an HTML table and pasted back: over a range, at a caret in a cell, outside a table
  [T3.replace('a ', 'a‸ '), [drag([0, 0], [1, 1]), copyHtml, drag([1, 0], [2, 1]), pasteCopied]],
  [T3.replace('a ', 'a‸ '), [drag([1, 0], [2, 1]), copyHtml, drag([0, 0], [0, 1]), pasteCopied]],
  [T3.replace('a ', 'a‸ '), [drag([0, 0], [1, 1]), copyHtml, arrow('right'), pasteCopied]],
  [T3.replace('x ', 'x‸ '), [drag([1, 0], [2, 1]), copyHtml, arrow('right'), pasteCopied]],
  [`x‸\n\n${T3}`, [drag([1, 1], [0, 0], [1]), copyHtml, arrow('up'), pasteCopied]],
  [`‸\n\n${T3}`, [drag([2, 1], [0, 0], [1]), copyHtml, arrow('up'), pasteCopied]],
  [
    '| *a*‸ | `b` |\n| --- | :-: |\n| [l](https://x.com) | c &amp; <d> |',
    [drag([0, 0], [1, 1]), copyHtml],
  ],
  // Tables from a spreadsheet: its HTML beside tab-separated text
  [T3.replace('1 ', '1‸ '), [shift('right'), shift('down'), pasteHtml(SHEETS_TEXT, SHEETS)]],
  [T3.replace('1 ', '1‸ '), [pasteHtml(SHEETS_TEXT, SHEETS)]],
  ['‸', [pasteHtml(SHEETS_TEXT, SHEETS)]],
  ['x‸', [pasteHtml(SHEETS_TEXT, SHEETS)]],
  [T3.replace('a ', 'a‸ '), [drag([0, 0], [2, 1]), pasteHtml(EXCEL_TEXT, EXCEL)]],
  [T3.replace('x ', 'x‸ '), [pasteHtml(EXCEL_TEXT, EXCEL)]],
  ['‸', [pasteHtml(EXCEL_TEXT, EXCEL)]],
  ['- a‸', [pasteHtml(EXCEL_TEXT, EXCEL)]],
  [T3.replace('1 ', '1‸ '), [shift('right'), pasteHtml('a\tb', SCRIPTED)]],
  [T3.replace('1 ', '1‸ '), [pasteHtml('a\tb', SCRIPTED)]],
  ['‸', [pasteHtml('a\tb', SCRIPTED)]],
  ['‸', [pasteHtml('h\ti\n1\t2', HEADED)]],
  ['‸', [pasteHtml('a\tb', STYLED)]],
  [T3.replace('1 ', '1‸ '), [pasteHtml('a\tb', STYLED)]],
  ['‸', [pasteHtml('a b', SPACES)]],
  [T3.replace('a ', 'a‸ '), [shift('right'), pasteHtml('h\ti\n1\t2', HEADED)]],
  // HTML in a code block: the text as before
  ['```\nab‸\n```', [pasteHtml('a\tb', SCRIPTED)]],
  // Other HTML: what a browser, a document or the web's own editor copies
  ...['‸', 'ab‸cd', '- a‸', '- ‸', '> a‸', '# a‸', '- [ ] a‸', '**a‸b**'].flatMap((md) =>
    RICH.map((html): [string, Plan[]] => [md, [pasteHtml('plain', html)]]),
  ),
  ...['‸', 'x‸y', '- a‸b\n- c', '- ‸x'].flatMap((md) =>
    [...RICH_ONCE, ...RICH_MORE].map((html): [string, Plan[]] => [md, [pasteHtml('plain', html)]]),
  ),
  ...['x‸y', '- a‸b\n- c'].flatMap((md) =>
    RICH_ITEMS.map((html): [string, Plan[]] => [md, [pasteHtml('plain', html)]]),
  ),
  ...['x‸y', '- a‸', '- a‸b\n- c', '‸x', 'x\n\n‸\n\ny'].flatMap((md) =>
    ['<hr>', '<p>a</p><hr>', '<hr><p>a</p>'].map((html): [string, Plan[]] => [
      md,
      [pasteHtml('plain', html)],
    ]),
  ),
  ...['‸', 'x‸y', '- a‸b\n- c', '> a‸b', 'p\n\n‸x\n\nq'].map((md): [string, Plan[]] => [
    md,
    [pasteHtml('plain', '<blockquote><ul><li>w</li><li>v</li></ul><p>z</p></blockquote><p>k</p>')],
  ]),
  // (At a note's end the web selects a rule that ends the paste, the core puts the caret below.)
  ...RICH_ENDS.filter((html) => !/<hr>(<\/\w+>)*$/.test(html)).map((html): [string, Plan[]] => [
    '‸',
    [pasteHtml('plain', html)],
  ]),
  ...[
    'x‸y',
    '# a‸b',
    '- a‸b\n- c',
    '- ‸ab',
    '- [ ] ‸ab',
    '> a‸b',
    '> ‸ab',
    'p\n\n‸x\n\nq',
    '- a‸',
  ].flatMap((md) => RICH_ENDS.map((html): [string, Plan[]] => [md, [pasteHtml('plain', html)]])),
  ['- a‸b\n  - n\n- c', [pasteHtml('plain', '<ul><li>x</li><li>y</li></ul>')]],
  ['- a‸b\n  - n\n- c', [pasteHtml('plain', '<p>x</p><p>y</p>')]],
  ['- a\n  - b‸b\n  - n\n- c', [pasteHtml('plain', '<ul><li>x</li></ul><p>y</p>')]],
  ['- a\n  - b‸b\n  - n\n- c\n\nd', [pasteHtml('plain', '<h2>x</h2><ol><li>y</li></ol>')]],
  ['> a‸b\n>\n> c\n\nd', [pasteHtml('plain', '<p>x</p><ul><li>y</li></ul>')]],
  ['- [ ] a‸b\n- [ ] c', [pasteHtml('plain', '<p>x</p><ul><li>y</li></ul>')]],
  ...RICH.slice(0, 6).map((html): [string, Plan[]] => [
    T3.replace('1 ', '1‸ '),
    [pasteHtml('plain', html)],
  ]),
  ['```\nab‸\n```', [pasteHtml('plain', '<h1>T</h1><p>x</p>')]],
  ['‸', [pasteHtml('- [x] done\n- b', '<div><span>- [x] done</span></div><div>- b</div>')]],
  ['‸', [pasteHtml('done\nb', '<div><span>done</span></div><div>b</div>')]],
  [
    '| a | ![pic](https://example.com/p.png) |\n| --- | --- |\n| 1‸ | 2 |',
    [shift('up'), shift('right'), copy],
  ],
  ['| ‸ | 2 |\n| --- | --- |\n| 3 | 4 |', [typed('- a'), enter, typed('b'), shift('right'), copy]],
  ['| ‸ | 2 |\n| --- | --- |\n| 3 | 4 |', [typed('- a'), enter, typed('b'), shift('right'), back]],
  [T3.replace('a ', 'a‸ '), [shift('right'), cut]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shift('down'), cut, typed('!')]],
  [T3.replace('a ', 'a‸ '), [shift('right'), shift('down'), shift('down'), cut]],
  [T3.replace('a ', 'a‸ '), [drag([1, 0], [2, 1])]],
  [T3.replace('a ', 'a‸ '), [drag([2, 1], [0, 0]), back]],
  [T3.replace('a ', 'a‸ '), [drag([1, 1], [1, 1])]],
  [T3.replace('a ', 'a‸ '), [drag([2, 1], [0, 0]), cut]],
  ['> | a‸ | b |\n> | --- | --- |\n> | 1 | 2 |', [shift('right'), shift('down'), back]],
  ['- x\n\n  | a‸ | b |\n  | --- | --- |\n  | 1 | 2 |', [shift('right'), shift('down'), back]],
  ['p‸\n\n' + T3, [drag([0, 1], [1, 1], [1])]],
  [T3.replace('a ', 'a‸ '), [drag([0, 0], [1, 1]), shift('down')]],
  // The link menu: Save and Remove
  [
    'See [the ‸docs](https://example.com/docs) now',
    [setLink(4, 12, 'the guide', 'example.org/guide')],
  ],
  ['See [the ‸docs](https://example.com/docs) now', [setLink(4, 12, ' ', 'https://a.example')]],
  ['See [the ‸docs](https://example.com/docs) now', [setLink(4, 12, 'x', 'javascript:alert(1)')]],
  [
    'See **[the ‸docs](https://example.com/docs)** now',
    [setLink(4, 12, 'the guide', 'https://b.example/')],
  ],
  ['See [the ‸docs](https://example.com/docs) now', [unlink(4, 12)]],
  ['See **[the ‸docs](https://example.com/docs)** now', [unlink(4, 12)]],
  ['- [the ‸docs](https://example.com/docs)', [unlink(0, 8), typed('!')]],
  // An image selected as a node (prosemirror-view's `selectHorizontally`): an arrow onto it, off it,
  // and what typing, Backspace, a cut and a copy do on it
  [`ab ‸${P} cd`, [arrow('right')]],
  [`ab ${P}‸ cd`, [arrow('left')]],
  [`‸${P} cd`, [arrow('right'), arrow('left')]],
  [`ab ‸${P}`, [arrow('right'), arrow('right')]],
  [`ab ${P}‸`, [arrow('left'), arrow('right')]],
  [`- a\n- b ‸${P} c`, [arrow('right'), tab]],
  [`- a\n- b ‸${P} c`, [arrow('right'), tab, shiftTab]],
  [`- a\n- b ‸${P} c`, [arrow('right'), tab, back]],
  [`- a\n  - ‸${P}`, [arrow('right'), shiftTab]],
  [`- ‸${P}`, [arrow('right'), tab]],
  [`- [ ] a\n- [x] ‸${P}`, [arrow('right'), tab]],
  [`ab ‸${P} cd`, [arrow('right'), tab]],
  [`ab ‸${P} cd`, [arrow('right'), shiftTab]],
  [`| a ‸${P} | b |\n| --- | --- |\n| 1 | 2 |`, [arrow('right'), tab]],
  [`- a ‸${P}`, [arrow('right'), typed('xy')]],
  [`‸${P}${Q}`, [arrow('right'), arrow('right'), arrow('right'), arrow('left')]],
  [`${P}${Q}‸`, [arrow('left'), arrow('left'), arrow('left')]],
  [`ab ‸${P} cd`, [arrow('right'), back, typed('z')]],
  [`**ab ‸${P} cd**`, [arrow('right'), typed('z')]],
  [`ab ‸${P} cd`, [arrow('right'), copy, cut]],
  [`ab ‸![](https://x.com/p.png) cd`, [arrow('right'), copy]],
  [`a ‸[${P}](https://example.com/) b`, [arrow('right'), copy, arrow('left')]],
  [`| a ‸${P} | b |\n| --- | --- |\n| 1 | 2 |`, [arrow('right'), arrow('down'), arrow('right')]],
  [`ab ‸${P} cd`, [arrow('right'), enter]],
  [`ab ‸${P} cd`, [arrow('right'), paste('xy')]],
  [`ab ‸${P} cd`, [arrow('right'), shiftEnter]],
  [`- [ ] a ‸${P}`, [arrow('right'), toggle, arrow('left')]],
  // Enter on it in a list or task item: Tiptap's `splitListItem` deletes it
  [`- a ‸${P} b`, [arrow('right'), enter]],
  [`- [ ] a ‸${P} b`, [arrow('right'), enter]],
  [`- a ‸${P}`, [arrow('right'), enter]],
  [`- ‸${P}`, [arrow('right'), enter]],
  [`- a\n  - b ‸${P}`, [arrow('right'), enter]],
  // Backspace right after an input rule undoes it (`undoInputRule`): the text as typed, its rule
  // not run again; a deletion that ends at the caret is the text field's Backspace
  ['‸', [typed('- '), back]],
  ['‸', [typed('# '), back]],
  ['‸', [typed('> '), back]],
  ['‸', [typed('1. '), back]],
  ['‸', [typed('[ ] '), back]],
  ['‸', [typed('- [ ] '), back]],
  ['‸', [typed('```ts '), back]],
  ['‸', [typed('---'), back]],
  ['a\n\n‸', [typed('- '), back]],
  ['- a\n\n‸', [typed('- '), back]],
  ['‸', [typed('**a**'), del(1)]],
  ['‸', [typed('*a*'), del(1)]],
  ['‸', [typed('~~a~~'), del(1)]],
  ['‸', [typed('`a`'), del(1)]],
  ['‸', [typed('x **a**'), del(1)]],
  ['‸', [typed('[t](https://x.com)'), del(1)]],
  ['‸', [typed('![a](https://x.com/a.png)'), del(1)]],
  ['‸', [typed('**ab**'), del(2)]],
  ['‸', [typed('**a**'), del(1), typed('c')]],
  ['**x‸**', [typed(' *a*'), del(1)]],
  ['‸ y', [typed('**a**'), del(1)]],
  // Only the very next key: typing, a second Backspace or Delete leave the rule done
  ['‸', [typed('**a**'), typed('b'), del(1)]],
  ['‸', [typed('**a**'), del(1), del(1)]],
  ['‸', [typed('- '), back, typed('a')]],
  ['‸', [typed('- '), back, del(1)]],
  ['‸x', [typed('**a**'), { fwd: 1 }]],
  // In a list item, a quote and a table cell
  ['- a‸', [typed(' **b**'), del(1)]],
  ['- a‸', [enter, typed('**b**'), del(1)]],
  ['> q‸', [enter, typed('- '), back]],
  ['| a‸ | b |\n| --- | --- |\n| 1 | 2 |', [typed(' **c**'), del(1)]],
  ['| ‸ | b |\n| --- | --- |\n| 1 | 2 |', [typed('# '), back]],
  // The rules Enter runs
  ['‸', [typed('```'), enter, back]],
  ['‸', [typed('```ts'), enter, back]],
  ['‸', [typed('##'), enter, back]],
  // The marks' shortcuts at a caret: for what is typed next
  ...(['bold', 'italic', 'strike', 'code'] as const).flatMap((m): [string, Plan[]][] => [
    ['a ‸', [mark(m), typed('bc'), mark(m), typed(' d')]],
    ['a ‸', [mark(m), mark(m), typed('b')]],
    ['one two‸ three', [markFrom(4, m), markFrom(4, m)]],
  ]),
  ['‸', [mark('bold'), typed('x')]],
  ['‸', [mark('bold'), mark('italic'), typed('x'), mark('bold'), typed('y')]],
  ['**ab‸c**', [mark('bold'), typed('x')]],
  ['**ab‸**', [mark('bold'), typed(' x')]],
  ['`ab‸c`', [mark('bold'), typed('x')]],
  ['**ab‸**', [mark('code'), typed('x')]],
  ['[ab‸c](https://x.com)', [mark('italic'), typed('x')]],
  ['a‸', [mark('bold'), enter, typed('x')]],
  ['a‸', [mark('bold'), shiftEnter, typed('x')]],
  ['a b‸', [mark('bold'), del(1), typed('x')]],
  ['- [ ] a ‸', [mark('bold'), typed('b'), mark('bold'), enter, typed('c')]],
  ['| a‸ | b |\n| --- | --- |\n| 1 | 2 |', [mark('bold'), typed('c')]],
  ['‸', [typed('**a**'), mark('italic'), del(1)]],
  // On a selected text, from either end
  ['one ‸two three', [markFrom(7, 'bold'), typed('x')]],
  ['one two‸ three', [markFrom(4, 'bold'), { select: [4, 7], text: 'x' }]],
  ['***a‸bc***', [markFrom(3, 'bold'), markFrom(3, 'italic'), { select: [1, 3], text: 'x' }]],
  ['one **two‸** three', [markFrom(4, 'bold'), { select: [4, 7], text: 'x' }]],
  ['one **two‸** three', [markFrom(0, 'bold'), markFrom(0, 'bold')]],
  ['**one two‸ three**', [markFrom(4, 'bold'), { select: [4, 7], text: 'x' }]],
  ['one `two` three‸', [markFrom(0, 'bold'), markFrom(0, 'bold')]],
  ['one `two‸` three', [markFrom(4, 'bold')]],
  ['one **two** *three*‸', [markFrom(0, 'code'), markFrom(0, 'code')]],
  ['a [link](https://x.com) b‸', [markFrom(0, 'italic')]],
  ['a [link](https://x.com) b‸', [markFrom(0, 'code')]],
  [`a ${P} b‸`, [markFrom(0, 'bold'), markFrom(0, 'bold')]],
  ['# Ti‸tle', [markFrom(0, 'strike')]],
  ['a 👍‸', [markFrom(2, 'bold')]],
  ['a\\\nb‸', [markFrom(0, 'bold'), markFrom(0, 'bold')]],
  ['```\nab‸\n```', [markFrom(0, 'bold')]],
  // On an image selected as a node
  [`a ${P}‸ b`, [arrow('left'), mark('bold'), mark('bold')]],
  [`a **${P}**‸ b`, [arrow('left'), mark('bold')]],
  // The autolink is no rule: Backspace deletes
  ['‸', [typed('see x.com '), del(1)]],
];

const corpus = scenarios.map(([md, plans]) => scenario(md, plans));

describe('the native editor’s edits', () => {
  // One scenario a line, so a change reads as a diff of the ones it touched.
  const content = `[\n${corpus.map((s) => JSON.stringify(s)).join(',\n')}\n]\n`;
  if (env.UPDATE_RUST_FIXTURES) writeFileSync(file, content);

  // The editor adds the empty last line (StarterKit's trailingNode) in its first transaction, and
  // `getMarkdown()` writes it as a blank line: the native editor does the same (rows are the
  // document's, `markdown_open` adds it), so a first edit writes the same as the web's does.
  it('writes the empty line below a list, quote, code or heading after the first edit only', () => {
    const out = (md: string) => scenario(md, [typed('x')]).out;
    expect(out('- ‸a')).toBe('- x‸a\n\n');
    expect(out('> ‸q')).toBe('> x‸q\n\n');
    expect(out('```\n‸c\n```')).toBe('```\nx‸c\n```\n\n');
    expect(out('‸p')).toBe('x‸p');
    expect(out('- a\n\n‸p')).toBe('- a\n\nx‸p');
  });

  it('is what Tiptap does', () => {
    expect(existsSync(file), 'UPDATE_RUST_FIXTURES=1 pnpm vitest run markdown-rust-edits').toBe(
      true,
    );
    expect(readFileSync(file, 'utf8')).toBe(content);
  });
});
