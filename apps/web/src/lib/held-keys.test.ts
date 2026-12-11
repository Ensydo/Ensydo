import { describe, expect, it, vi } from 'vitest';
import { holdKeys } from './held-keys';

/** A key as the browser sends it to the window (node has no KeyboardEvent) */
function press(target: EventTarget, key: string, init: Partial<KeyboardEvent> = {}) {
  const e = Object.assign(new Event('keydown', { cancelable: true }), {
    key,
    repeat: false,
    isComposing: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    code: '',
    ...init,
  });
  target.dispatchEvent(e);
  return e;
}

describe('keys held while a dialog loads', () => {
  it('keeps typed text for its field and from the shortcuts; Backspace takes it back', () => {
    const win = new EventTarget();
    let text = '';
    const held = holdKeys(win, { text: { get: () => text, set: (t) => (text = t) } });
    // (In a browser the hold captures on the window, before any handler of the page.)
    const shortcuts = vi.fn();
    win.addEventListener('keydown', shortcuts);
    for (const k of ['>', 'g', 'o', ' ', 't', 'x', 'Backspace', 'o', 'Shift', 'T']) press(win, k);
    expect(text).toBe('>go toT');
    // Ctrl+K again, an arrow: dropped, not typed and not shortcuts.
    expect(press(win, 'k', { ctrlKey: true }).defaultPrevented).toBe(true);
    press(win, 'ArrowDown');
    expect(text).toBe('>go toT');
    expect(shortcuts).not.toHaveBeenCalled();
    expect(held.stop()).toEqual({ enter: false, keys: [] });
    press(win, 's');
    expect(shortcuts).toHaveBeenCalledTimes(1);
    expect(text).toBe('>go toT');
  });

  it('Escape calls the open off; Enter is kept for when the dialog is there', () => {
    const win = new EventTarget();
    const cancel = vi.fn();
    const a = holdKeys(win, { cancel });
    press(win, 'Enter');
    press(win, 'Escape');
    expect(cancel).toHaveBeenCalledTimes(1);
    // Escape after Enter: nothing to press any more.
    expect(a.stop()).toEqual({ enter: false, keys: [] });

    const b = holdKeys(win, { cancel });
    press(win, 'x');
    press(win, 'Enter');
    expect(b.stop()).toEqual({ enter: true, keys: [] });
  });

  it('leaves keys of an input method mid-composition alone', () => {
    const win = new EventTarget();
    let text = '';
    const held = holdKeys(win, { text: { get: () => text, set: (t) => (text = t) } });
    expect(press(win, 'a', { isComposing: true }).defaultPrevented).toBe(false);
    expect(text).toBe('');
    held.stop();
  });

  it("a view's keys are kept in order and pressed again; ⌘ keys and typing pass (agiJHkae)", () => {
    const win = new EventTarget();
    const held = holdKeys(win, { replay: true });
    // (In a browser the hold captures on the window, before any handler of the page.)
    const shortcuts = vi.fn();
    win.addEventListener('keydown', shortcuts);
    press(win, 'p', { code: 'KeyP' });
    press(win, 'p', { repeat: true });
    press(win, 'W', { shiftKey: true });
    press(win, 'Escape');
    expect(shortcuts).not.toHaveBeenCalled();
    // ⌘K and a field's typing are not the view's.
    expect(press(win, 'k', { metaKey: true }).defaultPrevented).toBe(false);
    const field = Object.assign(new EventTarget(), { closest: () => ({}) });
    const typed = Object.assign(new Event('keydown', { cancelable: true }), { key: 'x' });
    Object.defineProperty(typed, 'target', { value: field });
    win.dispatchEvent(typed);
    expect(typed.defaultPrevented).toBe(false);
    expect(shortcuts).toHaveBeenCalledTimes(2);
    expect(held.stop()).toEqual({
      enter: false,
      keys: [
        { key: 'p', code: 'KeyP', shiftKey: false },
        { key: 'W', code: '', shiftKey: true },
        { key: 'Escape', code: '', shiftKey: false },
      ],
    });
  });
});
