import { describe, expect, it } from 'vitest';
import {
  plainTitle,
  replaceLinkAgain,
  replaceTitleLink,
  safeHref,
  titleParts,
  type TitlePart,
} from './links';

describe('titleParts', () => {
  it('finds Markdown links and plain URLs', () => {
    expect(titleParts('Read [the docs](https://svelte.dev/docs) and https://x.org/a?b=1.')).toEqual(
      [
        { text: 'Read ' },
        { text: 'the docs', href: 'https://svelte.dev/docs', from: 5, to: 40 },
        { text: ' and ' },
        { text: 'https://x.org/a?b=1', href: 'https://x.org/a?b=1', from: 45, to: 64 },
        { text: '.' },
      ],
    );
  });
  it('adds https to www. links and keeps parentheses in URLs', () => {
    expect(titleParts('www.example.com')).toEqual([
      { text: 'www.example.com', href: 'https://www.example.com/', from: 0, to: 15 },
    ]);
    expect(titleParts('[Wiki](https://en.wikipedia.org/wiki/Owl_(disambiguation))')[0]!.href).toBe(
      'https://en.wikipedia.org/wiki/Owl_(disambiguation)',
    );
  });
  it('leaves unsafe links as text', () => {
    expect(titleParts('[x](javascript:alert(1))')).toEqual([{ text: '[x](javascript:alert(1))' }]);
    expect(safeHref('data:text/html,hi')).toBeNull();
  });
  it('gives the plain title', () => {
    expect(plainTitle('Call [Ann](tel:1) re [plan](https://p.io)')).toBe(
      'Call [Ann](tel:1) re plan',
    );
  });
});

describe('replaceLinkAgain', () => {
  const docs = '[docs](https://a.io/)';
  it('finds the link where it is now, the nearest of several', () => {
    const link = { raw: docs, from: 5 };
    expect(replaceLinkAgain(`Read ${docs}`, link, 'docs')).toBe('Read docs');
    expect(replaceLinkAgain(`Today read ${docs} twice`, link, 'x', 'https://b.io/')).toBe(
      'Today read [x](https://b.io/) twice',
    );
    expect(replaceLinkAgain(`${docs} or ${docs}`, { raw: docs, from: 24 }, 'docs')).toBe(
      `${docs} or docs`,
    );
  });
  it('changes nothing when the link is gone or changed', () => {
    const link = { raw: docs, from: 5 };
    expect(replaceLinkAgain('Read docs', link, 'docs')).toBeNull();
    expect(replaceLinkAgain('Read [docs](https://b.io/)', link, 'docs')).toBeNull();
  });
});

describe('replaceTitleLink', () => {
  const title = 'Read [the docs](https://svelte.dev/docs) and www.x.org';
  const [docs, bare] = titleParts(title).filter((p) => p.href) as [
    Required<TitlePart>,
    Required<TitlePart>,
  ];
  it('changes a link, Markdown or bare', () => {
    expect(replaceTitleLink(title, docs, 'the guide', 'https://svelte.dev/guide')).toBe(
      'Read [the guide](https://svelte.dev/guide) and www.x.org',
    );
    expect(replaceTitleLink(title, bare, 'X', 'https://www.x.org/')).toBe(
      'Read [the docs](https://svelte.dev/docs) and [X](https://www.x.org/)',
    );
  });
  it('stays bare when the text is the address, and keeps the title one line', () => {
    expect(replaceTitleLink(title, bare, 'www.x.org', 'https://www.x.org/')).toBe(title);
    expect(replaceTitleLink(title, docs, '', 'https://a.io/')).toBe(
      'Read https://a.io/ and www.x.org',
    );
    expect(replaceTitleLink(title, docs, 'a]b\nc', 'https://a.io/')).toBe(
      'Read [a b c](https://a.io/) and www.x.org',
    );
  });
  it('takes the link away, keeping its text', () => {
    expect(replaceTitleLink(title, docs, 'the docs')).toBe('Read the docs and www.x.org');
  });
});
