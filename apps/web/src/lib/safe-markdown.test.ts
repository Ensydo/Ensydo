import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { MarkdownManager } from '@tiptap/markdown';
import { markdownParser } from './markdown-parser';
import { codeLanguage, SafeCodeBlock, SafeLink } from './safe-markdown.js';

const extensions = [
  StarterKit.configure({ link: false, codeBlock: false }),
  SafeLink,
  SafeCodeBlock,
];
const schema = getSchema(extensions);

/** What a raw `<a>` in the Markdown gives the link mark (the parse rule's attribute reading) */
function linkAttrs(attrs: Record<string, string>) {
  const el = { getAttribute: (name: string) => attrs[name] ?? null } as unknown as HTMLElement;
  const rule = schema.marks.link!.spec.parseDOM![0]!;
  return (rule as { getAttrs: (el: HTMLElement) => Record<string, unknown> | false }).getAttrs(el);
}

describe('codeLanguage', () => {
  it('keeps a plain language', () => {
    expect(codeLanguage('js')).toBe('js');
    expect(codeLanguage('c++')).toBe('c++');
    expect(codeLanguage('objective-c')).toBe('objective-c');
  });
  it('takes the first word of an info string only', () => {
    expect(codeLanguage('js fixed inset-0 z-50 bg-background')).toBe('js');
  });
  it('drops anything that is not a word', () => {
    expect(codeLanguage('')).toBeNull();
    expect(codeLanguage(null)).toBeNull();
    expect(codeLanguage('a"b')).toBeNull();
    expect(codeLanguage('x'.repeat(21))).toBeNull();
  });
});

describe('SafeLink', () => {
  it('never takes class, title, target or rel from the HTML (probe payloads)', () => {
    const attrs = linkAttrs({
      href: 'https://evil.example/login',
      class: 'bg-background fixed inset-0 z-50 flex items-center justify-center text-2xl',
      title: 'Session expired',
      target: '_self',
      rel: 'opener',
    });
    // (Tiptap leaves out what parses as null: the default, none, then applies.)
    expect({ class: null, title: null, ...attrs }).toEqual({
      href: 'https://evil.example/login',
      class: null,
      title: null,
      target: '_blank',
      rel: 'noopener noreferrer nofollow',
    });
  });
});

describe('SafeCodeBlock', () => {
  const markdown = new MarkdownManager({ extensions, marked: markdownParser() as never });
  const block = (md: string) => {
    const json = markdown.parse(md);
    const node = schema.nodeFromJSON(json).firstChild!;
    const [, , code] = node.type.spec.toDOM!(node) as [
      string,
      object,
      [string, { class: unknown }],
    ];
    return { language: node.attrs.language as unknown, class: code[1].class };
  };

  it("keeps a fence's language", () => {
    expect(block('```js\ncode\n```')).toEqual({ language: 'js', class: 'language-js' });
  });
  it("puts no utility classes from a fence's info string on the code", () => {
    expect(block('```js fixed inset-0 z-50 bg-background\ncode\n```')).toEqual({
      language: 'js',
      class: 'language-js',
    });
    expect(block('```"><b\ncode\n```')).toEqual({ language: null, class: null });
  });
  it('nor from a language set some other way', () => {
    const node = schema.nodes.codeBlock!.create({ language: 'js fixed inset-0' });
    const [, , code] = node.type.spec.toDOM!(node) as [
      string,
      object,
      [string, { class: unknown }],
    ];
    expect(code[1].class).toBe('language-js');
  });
});
