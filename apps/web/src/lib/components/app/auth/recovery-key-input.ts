/** How many letters and digits a recovery key has (core keys.ts: 8 groups of 4). */
export const KEY_CHARS = 32;

/** The letters and digits of what was typed or pasted, upper-case, at most a key's worth. */
export function keyChars(typed: string): string {
  return typed
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, KEY_CHARS);
}

/**
 * A recovery key as it's typed: upper-case, in groups of 4 with the dashes put in, nothing past
 * 32 characters. `caret` (a position in `typed`) comes back as the same place in the result, so
 * typing in the middle doesn't jump to the end.
 */
export function formatKeyInput(
  typed: string,
  caret = typed.length,
): { value: string; caret: number } {
  const chars = keyChars(typed);
  const before = Math.min(keyChars(typed.slice(0, caret)).length, chars.length);
  const value = chars.match(/.{1,4}/g)?.join('-') ?? '';
  // A full group just typed: the caret goes past the dash that follows it.
  const at =
    before + Math.floor(before / 4) - (before % 4 === 0 && before === chars.length ? 1 : 0);
  return { value, caret: before === 0 ? 0 : Math.min(at, value.length) };
}
