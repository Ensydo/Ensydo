import { describe, expect, it } from 'vitest';
import { notePreview } from './notes';

describe('notePreview', () => {
  it('shows the first lines as plain text', () => {
    expect(
      notePreview('# Trip\n\n- [x] **passport**\n- [ ] [charger](https://example.com)\n- socks'),
    ).toEqual(['Trip', 'passport']);
    expect(notePreview('> quoted `code`\n1. first _point_', 3)).toEqual([
      'quoted code',
      'first point',
    ]);
    expect(notePreview('```\nlet a = 1;\n```')).toEqual(['let a = 1;']);
    expect(notePreview('')).toEqual([]);
    // What the editor escapes (6oMzaW6t).
    expect(notePreview('Milk &amp; eggs\na\\_b\\_c')).toEqual(['Milk & eggs', 'a_b_c']);
  });
});
