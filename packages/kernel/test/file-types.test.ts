import { describe, expect, it } from 'vitest';
import { typeByName } from '@ensydo/kernel';
import { attachmentsOf } from '@ensydo/kernel';
import type { AttachmentEntry } from '../src/types/schema';

describe('typeByName', () => {
  it('knows the common endings, in any case, and nothing else', () => {
    expect(typeByName('1-home-peek.mp4')).toBe('video/mp4');
    expect(typeByName('Clip.MOV')).toBe('video/quicktime');
    expect(typeByName('frames.json')).toBe('application/json');
    expect(typeByName('memo.m4a')).toBe('audio/mp4');
    expect(typeByName('a.tar.zip')).toBe('application/zip');
    expect(typeByName('notes')).toBe('');
    expect(typeByName('weird.xyz')).toBe('');
    expect(typeByName('.mp4.part')).toBe('');
  });
});

describe('attachmentsOf', () => {
  const entry = (name: string, type: string) =>
    ({
      fields: { name, type, size: 1, key: 'k', addedAt: '2026-12-05T00:00:00Z' },
    }) as unknown as AttachmentEntry;

  it('types a file stored without one by its ending, and keeps a stored type (vTZ504EZ)', () => {
    const [a, b, c] = attachmentsOf({
      a: entry('1-home-peek.mp4', ''),
      b: entry('photo.jpg', 'image/png'),
      c: entry('README', ''),
    });
    expect(a!.type).toBe('video/mp4');
    expect(b!.type).toBe('image/png');
    expect(c!.type).toBe('');
  });
});
