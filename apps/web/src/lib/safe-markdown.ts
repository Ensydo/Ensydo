import { mergeAttributes, type Attributes } from '@tiptap/core';
import { CodeBlock } from '@tiptap/extension-code-block';
import { Link } from '@tiptap/extension-link';

/**
 * Descriptions, comments and list notes are other members' input in a shared list, and raw HTML
 * in Markdown reaches the editor's schema (`@tiptap/markdown` parses it). Tiptap's Link and
 * CodeBlock read attributes from it that style what's shown: a member's
 * `<a class="fixed inset-0 z-50 …">` or ```` ```js fixed inset-0 ```` covered the screen in the
 * app's own look. These keep only what the app sets itself.
 */

/** A code block's language: the info string's first word, if it looks like one (else none) */
export function codeLanguage(info: string | null | undefined): string | null {
  const word = info?.trim().split(/\s+/)[0];
  return word && /^[\w+-]{1,20}$/.test(word) ? word : null;
}

const LINK_REL = 'noopener noreferrer nofollow';

/** A link's own attributes never come from the text: only `href` does (checked where shown). */
export const SafeLink = Link.extend({
  addAttributes() {
    const fixed = (value: string | null) => ({ default: value, parseHTML: () => value });
    return {
      ...this.parent?.(),
      target: fixed('_blank'),
      rel: fixed(LINK_REL),
      class: fixed(null),
      title: fixed(null),
    };
  },
});

/** A code block's language only as a plain word, so its class can't carry the app's utilities. */
export const SafeCodeBlock = CodeBlock.extend({
  addAttributes() {
    const language = (this.parent?.() as Attributes | undefined)?.language;
    return {
      language: {
        ...language,
        parseHTML: (element: HTMLElement) =>
          codeLanguage(language?.parseHTML?.(element) as string | null | undefined),
      },
    };
  },
  parseMarkdown(token, helpers) {
    // (Without the up to three spaces a fence may have before it: Tiptap took such a block for none
    // and left it out, so the next edit deleted it, EAlziNGt.)
    const raw = token.codeBlockStyle === 'indented' ? token.raw : token.raw?.trimStart();
    const lang = codeLanguage(token.lang) ?? undefined;
    return this.parent!({ ...token, raw, lang }, helpers);
  },
  renderMarkdown(node, helpers, context) {
    const out = this.parent!(node, helpers, context);
    // Code with a fence in it needs a longer one around it: it ended there (EAlziNGt).
    const runs = node.content?.flatMap((text) => text.text?.match(/^[ \t]*`{3,}/gm) ?? []) ?? [];
    if (!runs.length) return out;
    const fence = '`'.repeat(runs.reduce((most, run) => Math.max(most, run.trim().length), 0) + 1);
    return fence + out.slice(3, -3) + fence;
  },
  renderHTML({ node, HTMLAttributes }) {
    // (Also for a language set some other way, e.g. a paste or an older client.)
    const lang = codeLanguage(node.attrs.language as string | null);
    return [
      'pre',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes),
      ['code', { class: lang ? this.options.languageClassPrefix + lang : null }, 0],
    ];
  },
});
