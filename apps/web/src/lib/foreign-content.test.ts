import { readFileSync } from 'node:fs';
import { getSchema } from '@tiptap/core';
import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/app.svelte.js', () => ({ app: { profileOf: () => undefined } }));

import MemberAvatar from './components/app/MemberAvatar.svelte';
import { descriptionParts } from './event-text';
import { linksToTitle } from './link-titles';
import { titleParts } from './links';
import { markdownLite } from './markdown-lite';
import { markdownSchema } from './markdown-schema';
import { notePreview } from './notes';
import { oneLine } from './one-line';
import { descriptionHtml } from './routine-description-html';
import { plainMarkdown } from './search-hits';
import { linkedTitle } from './share';

/** What someone a list is shared with may have written. */
describe('content from someone else', () => {
  const avatar = (src: string) =>
    render(MemberAvatar, { props: { email: null, profile: { avatar: src } as never } }).body;

  it('shows a picture of theirs only from the profile itself', () => {
    expect(avatar('data:image/png;base64,AAAA')).toContain('<img');
    expect(avatar('https://pictures.example/me.png')).not.toContain('<img');
  });

  it("the extension's pages load pictures from nowhere else, as the web app's", () => {
    const build = readFileSync(
      new URL('../../../extension/scripts/build.ts', import.meta.url),
      'utf8',
    );
    expect(build).toMatch(/extension_pages:\s*"[^"]*img-src 'self' data: blob:/);
  });

  it('links a picture only to a web address', () => {
    const { image } = getSchema(markdownSchema({ readonly: false })).nodes;
    const href = (src: string) =>
      (
        image!.spec.toDOM!(image!.create({ src, alt: 'x' })) as unknown as [
          string,
          { href: string },
        ]
      )[1].href;
    expect(href('https://pictures.example/x.png')).toBe('https://pictures.example/x.png');
    expect(href('javascript:void 0')).toBe('');
  });

  it('is read in time', () => {
    const n = 60_000;
    const texts = [
      '['.repeat(n),
      '[a]('.repeat(n / 4),
      '**a'.repeat(n / 3),
      ' *a'.repeat(n / 3),
      '[a](b "'.repeat(n / 7),
      `# a${' '.repeat(n)}x`,
      `a${' \n'.repeat(n / 2)}x`,
      `a${' '.repeat(n * 2)}x`,
      '![a'.repeat(n / 3),
      'http://'.repeat(n / 7),
      `|${'a|'.repeat(1000)}\n|${'-|'.repeat(1000)}\n${'|\n'.repeat(1000)}`,
    ];
    for (const text of texts)
      for (const read of [
        titleParts,
        oneLine,
        (t: string) => linkedTitle(t, 'https://example.com'),
        markdownLite,
        linksToTitle,
        plainMarkdown,
        (t: string) => notePreview(t),
        (t: string) => descriptionParts(t, null),
        (t: string) => descriptionHtml(t),
      ]) {
        // What this thread worked, not the clock: a busy machine makes a quick read wait, too.
        const from = process.threadCpuUsage();
        read(text);
        const { user, system } = process.threadCpuUsage(from);
        // With room for a slow machine.
        expect((user + system) / 1000, `${read.name} ${text.slice(0, 4)}`).toBeLessThan(1500);
      }
    // The limit is each read's; together they may take longer than a test's usual 5 s.
  }, 60_000);
});
