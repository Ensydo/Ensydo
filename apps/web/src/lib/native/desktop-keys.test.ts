import { describe, expect, it } from 'vitest';
import { shortcutKeys, shortcutOf, type KeyPress } from './desktop-keys.js';

const press = (code: string, mods: Partial<KeyPress> = {}): KeyPress => ({
  code,
  key: '',
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});

describe('recording the quick-add shortcut (xBNvsl1f)', () => {
  it("makes Electron's accelerator in its order, by the key's place", () => {
    expect(shortcutOf(press('KeyA', { altKey: true, shiftKey: true }), 'win32')).toBe(
      'Alt+Shift+A',
    );
    // A German layout's Z (e.key 'z' on the Y key's place) is still the key there.
    expect(shortcutOf(press('KeyY', { key: 'z', ctrlKey: true, altKey: true }), 'win32')).toBe(
      'Ctrl+Alt+Y',
    );
    expect(shortcutOf(press('Space', { ctrlKey: true, altKey: true }), 'win32')).toBe(
      'Ctrl+Alt+Space',
    );
    expect(shortcutOf(press('Digit5', { metaKey: true }), 'win32')).toBe('Super+5');
    expect(shortcutOf(press('F7', { ctrlKey: true }), 'linux')).toBe('Ctrl+F7');
    expect(shortcutOf(press('Slash', { ctrlKey: true, shiftKey: true }), 'win32')).toBe(
      'Ctrl+Shift+/',
    );
    expect(shortcutOf(press('ArrowUp', { altKey: true }), 'win32')).toBe('Alt+Up');
    expect(shortcutOf(press('KeyK', { metaKey: true, shiftKey: true }), 'darwin')).toBe(
      'Shift+Command+K',
    );
  });

  it('makes nothing of a modifier alone, a typed key, or a key a shortcut has no name for', () => {
    expect(shortcutOf(press('ControlLeft', { ctrlKey: true }), 'win32')).toBeNull();
    expect(shortcutOf(press('KeyA'), 'win32')).toBeNull();
    expect(shortcutOf(press('KeyA', { shiftKey: true }), 'win32')).toBeNull();
    expect(shortcutOf(press('Enter', { ctrlKey: true }), 'win32')).toBeNull();
    expect(shortcutOf(press('Escape', { altKey: true }), 'win32')).toBeNull();
    expect(shortcutOf(press('IntlBackslash', { ctrlKey: true }), 'win32')).toBeNull();
    // AltGr + Q: @ on a German keyboard, which Windows reports as Ctrl + Alt.
    const altGr = press('KeyQ', { ctrlKey: true, altKey: true });
    expect(shortcutOf({ ...altGr, getModifierState: (k) => k === 'AltGraph' }, 'win32')).toBeNull();
  });

  it('shows the keys as each system names them', () => {
    expect(shortcutKeys('Alt+Shift+A', 'win32')).toEqual(['Alt', 'Shift', 'A']);
    expect(shortcutKeys('Ctrl+Super+Up', 'win32')).toEqual(['Ctrl', 'Win', '↑']);
    expect(shortcutKeys('Ctrl+Super+Up', 'linux')).toEqual(['Ctrl', 'Super', '↑']);
    expect(shortcutKeys('Alt+Shift+Command+K', 'darwin')).toEqual(['⌥', '⇧', '⌘', 'K']);
    expect(shortcutKeys('Ctrl+=', 'win32')).toEqual(['Ctrl', '=']);
  });
});
