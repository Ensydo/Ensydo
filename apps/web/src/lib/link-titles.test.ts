import { beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchLinkTitle } = vi.hoisted(() => ({
  fetchLinkTitle: vi.fn<(url: string) => Promise<string | null>>(),
}));
vi.mock('./api', () => ({ fetchLinkTitle }));
vi.mock('@capacitor/core', () => ({ CapacitorHttp: {} }));

const { linkLabel, linkTitle, linkTitles, linkTitlesOn, linksToTitle, withLinkTitles } =
  await import('./link-titles');

const titles = new Map([
  ['https://example.com/a', 'Example A'],
  ['https://x.org', 'X [beta]\n home'],
]);

describe('link titles', () => {
  beforeEach(() => fetchLinkTitle.mockReset());

  it('finds links still written as their address, each once', () => {
    expect(
      linksToTitle(
        'read https://example.com/a, then <https://x.org> and [https://x.org](https://x.org)',
      ),
    ).toEqual(['https://example.com/a', 'https://x.org']);
    // Markdown with its own text, inline code and other schemes stay.
    expect(
      linksToTitle('[docs](https://example.com/a) `https://x.org` mailto:a@b.c ftp://x.org'),
    ).toEqual([]);
    expect(linksToTitle('see https://ensydo.example/t/abc', (u) => u.includes('/t/'))).toEqual([]);
  });

  it('writes bare links with a title as Markdown links, nothing else', () => {
    expect(withLinkTitles('read https://example.com/a.', titles)).toBe(
      'read [Example A](https://example.com/a).',
    );
    expect(withLinkTitles('<https://x.org> (https://x.org)', titles)).toBe(
      '[X (beta) home](https://x.org) ([X (beta) home](https://x.org))',
    );
    expect(withLinkTitles('[https://x.org/](https://x.org)', titles)).toBe(
      '[X (beta) home](https://x.org)',
    );
    // Already a link with text, no title found, or in code: as it was.
    const keep = '[mine](https://x.org) https://other.net `https://x.org`';
    expect(withLinkTitles(keep, titles)).toBe(keep);
    expect(withLinkTitles('https://x.org', new Map([['https://x.org', '  ']]))).toBe(
      'https://x.org',
    );
    expect(linkLabel(' a\n[b] ')).toBe('a (b)');
  });

  it('asks the server on the web only when switched on and signed in', () => {
    expect(linkTitlesOn(true, true)).toBe(true);
    expect(linkTitlesOn(false, true)).toBe(false);
    expect(linkTitlesOn(true, false)).toBe(false);
  });

  it('asks once per link, again after a failure', async () => {
    fetchLinkTitle.mockResolvedValue('Page');
    expect(await linkTitle('https://once.example')).toBe('Page');
    expect(await linkTitle('https://once.example')).toBe('Page');
    expect(fetchLinkTitle).toHaveBeenCalledTimes(1);
    fetchLinkTitle.mockRejectedValueOnce(new Error('offline'));
    expect(await linkTitle('https://flaky.example')).toBeNull();
    expect(await linkTitle('https://flaky.example')).toBe('Page');
    fetchLinkTitle.mockImplementation(async (...[u]: string[]) =>
      u?.includes('none') ? null : 'T',
    );
    expect(await linkTitles(['https://a.example', 'https://none.example'])).toEqual(
      new Map([['https://a.example', 'T']]),
    );
    expect(fetchLinkTitle.mock.calls.map((c) => c[0])).toEqual([
      'https://once.example',
      'https://flaky.example',
      'https://flaky.example',
      'https://a.example',
      'https://none.example',
    ]);
  });
});
