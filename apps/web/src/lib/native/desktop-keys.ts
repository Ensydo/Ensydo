/**
 * The desktop app's quick-add shortcut as keys (xBNvsl1f): recorded in Settings › Desktop app as
 * Electron's accelerator, which apps/desktop/src/background.ts `isShortcut` checks again, and shown
 * as key caps.
 */

/** e.code of the keys a shortcut can end with, in Electron's names (letters and digits aside) */
const CODES: Record<string, string> = {
  Space: 'Space',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Insert: 'Insert',
  Delete: 'Delete',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Backquote: '`',
  Equal: '=',
  Minus: '-',
};

export type KeyPress = Pick<
  KeyboardEvent,
  'code' | 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'
> & { getModifierState?: (key: string) => boolean };

/**
 * The shortcut a key press makes, in Electron's order (Ctrl, Alt, Shift, Super/Command, key), by
 * the key's place (e.code), so the keyboard layout doesn't change it. Null while it's only
 * modifiers, a key a shortcut can't end with, or without Ctrl, Alt or the Windows/⌘ key, or with
 * AltGr (those would take a key that's typed).
 */
export function shortcutOf(e: KeyPress, platform: string): string | null {
  const key = /^Key[A-Z]$/.test(e.code)
    ? e.code.slice(3)
    : /^Digit\d$/.test(e.code)
      ? e.code.slice(5)
      : /^F([1-9]|1\d|2[0-4])$/.test(e.code)
        ? e.code
        : CODES[e.code];
  if (!key || !(e.ctrlKey || e.altKey || e.metaKey)) return null;
  // AltGr comes as Ctrl + Alt on Windows: AltGr + Q is how a German keyboard types @.
  if (e.getModifierState?.('AltGraph')) return null;
  return [
    e.ctrlKey && 'Ctrl',
    e.altKey && 'Alt',
    e.shiftKey && 'Shift',
    e.metaKey && (platform === 'darwin' ? 'Command' : 'Super'),
    key,
  ]
    .filter(Boolean)
    .join('+');
}

const MAC: Record<string, string> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Command: '⌘' };
const NAMES: Record<string, string> = { Up: '↑', Down: '↓', Left: '←', Right: '→' };

/** The key caps a shortcut shows: Win on Windows, Super on Linux, the symbols on a Mac. */
export function shortcutKeys(accelerator: string, platform: string): string[] {
  return accelerator.split(/\+(?!$)/).map((k) => {
    if (platform === 'darwin' && MAC[k]) return MAC[k];
    if (k === 'Super') return platform === 'win32' ? 'Win' : 'Super';
    return NAMES[k] ?? k;
  });
}
