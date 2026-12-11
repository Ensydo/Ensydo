import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { hiddenTrailingLine } from './trailing-line.js';

const schema = getSchema([StarterKit]);
const p = (text = '') => ({
  type: 'paragraph',
  ...(text ? { content: [{ type: 'text', text }] } : {}),
});
const list = {
  type: 'bulletList',
  content: [{ type: 'listItem', content: [p('one')] }],
};
const state = (content: object[], at?: number) => {
  const doc = schema.nodeFromJSON({ type: 'doc', content });
  return EditorState.create({
    doc,
    ...(at === undefined ? {} : { selection: TextSelection.create(doc, at) }),
  });
};

describe('hiddenTrailingLine', () => {
  it('hides the empty line after a closing list while the cursor is elsewhere', () => {
    const s = state([p('Goal'), list, p()]);
    expect(hiddenTrailingLine(s)).toBe(s.doc.content.size - 2);
  });

  it('shows it with the cursor in it', () => {
    const s = state([p('Goal'), list, p()]);
    expect(hiddenTrailingLine(state([p('Goal'), list, p()], s.doc.content.size - 1))).toBeNull();
  });

  it("leaves the writer's own lines alone: after a paragraph, with text, or alone", () => {
    expect(hiddenTrailingLine(state([p('Goal'), p()]))).toBeNull();
    expect(hiddenTrailingLine(state([list, p('more')]))).toBeNull();
    expect(hiddenTrailingLine(state([p()]))).toBeNull();
  });

  it('hides it after a quote or code too', () => {
    expect(
      hiddenTrailingLine(state([{ type: 'blockquote', content: [p('q')] }, p()])),
    ).not.toBeNull();
    expect(
      hiddenTrailingLine(
        state([{ type: 'codeBlock', content: [{ type: 'text', text: 'x' }] }, p()]),
      ),
    ).not.toBeNull();
  });
});
