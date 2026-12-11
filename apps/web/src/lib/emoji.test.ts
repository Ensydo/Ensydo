import data from '@emoji-mart/data';
import { describe, expect, it } from 'vitest';
import { matchesEmoji, nativeOf, type EmojiEntry } from './emoji';

const emoji = (id: string) => (data as { emojis: Record<string, EmojiEntry> }).emojis[id]!;

describe('emoji', () => {
  it('finds emojis by name, ID and keywords', () => {
    expect(matchesEmoji(emoji('briefcase'), 'brief')).toBe(true);
    expect(matchesEmoji(emoji('heart'), 'red heart')).toBe(true);
    expect(matchesEmoji(emoji('wave'), 'hello')).toBe(true);
    expect(matchesEmoji(emoji('wave'), 'cat')).toBe(false);
    expect(matchesEmoji(emoji('wave'), '  ')).toBe(true);
  });

  it('applies skin tones where an emoji has them', () => {
    expect(nativeOf(emoji('wave'), 3)).toBe('👋🏽');
    expect(nativeOf(emoji('briefcase'), 3)).toBe('💼');
  });
});
