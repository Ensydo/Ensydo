// @vitest-environment happy-dom
/**
 * What an edit in the real editor leaves of the text around it (BynIksBc): for each way people
 * write Markdown (markdown-styles.fixture.ts), everything but the edited block is saved byte for
 * byte, whatever the edit.
 */
import { Editor } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MarkdownPaste, markdownSchema, ownMarkdown } from './markdown-schema.js';
import { STYLES } from './markdown-styles.fixture.js';
import { keepSource } from './markdown-writer.js';
import { SafeCodeBlock } from './safe-markdown.js';

/** An editor made with `content`, as a description's (MarkdownEditor.svelte) */
const make = (content: string) =>
  new Editor({
    element: document.body.appendChild(document.createElement('div')),
    extensions: [
      ...markdownSchema({ readonly: false }),
      SafeCodeBlock,
      ownMarkdown(),
      MarkdownPaste,
    ],
    content,
    contentType: 'markdown',
  });

/** One editor for all texts: making one takes several times as long as what's tested in it */
let editor: Editor;
beforeAll(() => {
  editor = make('');
});
afterAll(() => editor.destroy());

/** The editor as just opened with `markdown`: no undo, nothing held */
function open(markdown: string) {
  const doc = editor.schema.nodeFromJSON(editor.markdown!.parse(markdown));
  editor.view.updateState(EditorState.create({ doc, plugins: editor.state.plugins }));
  const hold = keepSource(editor);
  hold(markdown);
  return {
    editor,
    /** Another device's text, put in */
    arrives(next: string) {
      editor.commands.setContent(next, { contentType: 'markdown', emitUpdate: false });
      hold(next);
    },
    /** Where the block that is `text` starts */
    at(text: string) {
      let at = -1;
      editor.state.doc.forEach((n: Node, pos) => {
        if (n.textContent === text) at = pos;
      });
      expect(at, text).toBeGreaterThanOrEqual(0);
      return at;
    },
    type(text: string, into: string) {
      const at = this.at(into) + 1 + into.length;
      editor.view.dispatch(editor.state.tr.insertText(text, at));
    },
  };
}

/** Each style between two paragraphs of its own (`above` only, when it takes in what follows) */
// (Line ends come out as `\n`, and spaces on a line of their own next to an edited block go.)
const around = Object.entries(STYLES)
  .filter(([name]) => name !== 'crlf' && name !== 'spaces')
  .map(([name, md]) => ({
    name,
    md: `Above\n\n${md}\n\nBelow\n`,
  }));

function each(run: (e: ReturnType<typeof open>, md: string) => void, need: 'Above' | 'Below') {
  const failed: string[] = [];
  let ran = 0;
  for (const { name, md } of around) {
    const e = open(md);
    if (need === 'Above' || e.editor.state.doc.children.some((n) => n.textContent === 'Below')) {
      ran++;
      try {
        run(e, md);
      } catch (error) {
        failed.push(`${name} ${JSON.stringify(md)}: ${(error as Error).message}`);
      }
    }
  }
  expect(failed.join('\n\n')).toBe('');
  // (Those left out take the last paragraph in: a code block never closed, a list's last item.)
  expect(ran).toBeGreaterThan(around.length * 0.9);
}

describe('an edit leaves the text of every other block as it was written', () => {
  it('nothing done, or only clicked', () => {
    each((e, md) => {
      expect(e.editor.getMarkdown()).toBe(md);
      e.editor.commands.focus('end');
      expect(e.editor.getMarkdown()).toBe(md);
    }, 'Above');
  });

  it('typed below the text the editor was made with', () => {
    const md = 'Title\n===\n\n* a\n* b\n\nBelow\n';
    const made = make(md);
    keepSource(made)(md);
    made.commands.insertContentAt(made.state.doc.content.size - 1, ' x');
    expect(made.getMarkdown()).toBe(md.replace('Below', 'Below x'));
    made.destroy();
  });

  it('typed above, undone and done again', () => {
    each((e, md) => {
      e.type(' x', 'Above');
      const typed = md.replace('Above', 'Above x');
      expect(e.editor.getMarkdown()).toBe(typed);
      e.editor.commands.undo();
      expect(e.editor.getMarkdown()).toBe(md);
      e.editor.commands.redo();
      expect(e.editor.getMarkdown()).toBe(typed);
    }, 'Above');
  });

  it('typed below', () => {
    each((e, md) => {
      e.type(' x', 'Below');
      expect(e.editor.getMarkdown()).toBe(md.replace('Below', 'Below x'));
    }, 'Below');
  });

  it('a paragraph split with Enter, and one pasted in', () => {
    each((e, md) => {
      e.editor.commands.setTextSelection(e.at('Above') + 6);
      e.editor.view.pasteText('Pasted *text*\n\n- item');
      const out = e.editor.getMarkdown();
      expect(out.endsWith(md.slice('Above'.length))).toBe(true);
      expect(out).toContain('Pasted *text*');
    }, 'Above');
  });

  it('text from another device, then an edit', () => {
    each((e, md) => {
      e.type(' x', 'Above');
      const theirs = md.replace('Above', 'Theirs');
      e.arrives(theirs);
      expect(e.editor.getMarkdown()).toBe(theirs);
      e.type(' x', 'Theirs');
      expect(e.editor.getMarkdown()).toBe(theirs.replace('Theirs', 'Theirs x'));
    }, 'Above');
  });

  it('all undone, past a text from another device', () => {
    each((e, md) => {
      e.type(' x', 'Above');
      e.arrives('Theirs');
      while (e.editor.commands.undo()) if (e.editor.getMarkdown() === md) return;
      expect(e.editor.getMarkdown()).toBe(md);
    }, 'Above');
  });

  it('a block moved to the end', () => {
    each((e, md) => {
      const at = e.at('Above');
      const { state, view } = e.editor;
      const block = state.doc.nodeAt(at)!;
      const tr = state.tr.delete(at, at + block.nodeSize);
      view.dispatch(tr.insert(tr.mapping.map(e.at('Below') + 7), block));
      const middle = md.slice('Above\n\n'.length);
      // (An address given for links comes before what follows it.)
      expect(e.editor.getMarkdown().trimEnd()).toBe(`${middle.trimEnd()}\n\nAbove`);
    }, 'Below');
  });

  it('a checkbox ticked', () => {
    const md = 'Title\n===\n\n* a\n* b\n\n- [ ] milk\n- [ ] eggs\n\n1\\. not a list\n';
    const e = open(md);
    let box = -1;
    e.editor.state.doc.descendants((n, pos) => {
      if (n.type.name === 'taskItem' && box < 0) box = pos;
    });
    e.editor.view.dispatch(e.editor.state.tr.setNodeAttribute(box, 'checked', true));
    expect(e.editor.getMarkdown()).toBe(md.replace('[ ] milk', '[x] milk'));
  });
});
