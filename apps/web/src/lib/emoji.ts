import type { EmojiMartData } from '@emoji-mart/data';
import { m } from './i18n';

/** An emoji of emoji-mart's data set (id, name, keywords, one native form per skin tone). */
export type EmojiEntry = EmojiMartData['emojis'][string];

/** 0 = default (yellow), 1–5 = light to dark */
export type SkinTone = 0 | 1 | 2 | 3 | 4 | 5;

/** The emoji in the given skin tone, if it has skin tones. */
export const nativeOf = (emoji: EmojiEntry, skin: SkinTone): string =>
  (emoji.skins[skin] ?? emoji.skins[0])!.native;

/**
 * Every word typed starts a word of the emoji's name, ID or keywords: "brief" finds 💼,
 * "red heart" finds ❤️.
 */
export function matchesEmoji(emoji: EmojiEntry, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = [emoji.id, emoji.name, ...(emoji.keywords ?? [])]
    .join(' ')
    .toLowerCase()
    .split(/[\s_:-]+/);
  return words.every((w) => haystack.some((h) => h.startsWith(w)));
}

/** Category IDs of emoji-mart's data, with names and their order */
export const EMOJI_CATEGORIES: Record<string, string> = {
  people: m.emoji_people(),
  nature: m.emoji_nature(),
  foods: m.emoji_foods(),
  activity: m.emoji_activity(),
  places: m.emoji_places(),
  objects: m.emoji_objects(),
  symbols: m.emoji_symbols(),
  flags: m.emoji_flags(),
};
