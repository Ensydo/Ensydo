import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdKeys, pressKept } from './held-keys';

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

  it('drops Enter for a question that must be seen first, and keeps it from the page', () => {
    const win = new EventTarget();
    const cancel = vi.fn();
    const held = holdKeys(win, { cancel, enter: false });
    const shortcuts = vi.fn();
    win.addEventListener('keydown', shortcuts);
    expect(press(win, 'Enter').defaultPrevented).toBe(true);
    expect(shortcuts).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    expect(held.stop()).toEqual({ enter: false, keys: [] });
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

  // xDzlhfj8 (app-menu.spec's flake): Enter on the account button while Completed loaded was taken.
  it("a view's keys aren't what the focused control takes itself", () => {
    const win = new EventTarget();
    const held = holdKeys(win, { replay: true });
    /** A key on an element inside one that matches only `is` */
    const on = (is: string | null, key: string) => {
      const closest = (all: string) => (is && all.split(', ').includes(is) ? {} : null);
      const e = Object.assign(new Event('keydown', { cancelable: true }), { key, code: '' });
      Object.defineProperty(e, 'target', { value: Object.assign(new EventTarget(), { closest }) });
      win.dispatchEvent(e);
      return !e.defaultPrevented;
    };
    expect(on(null, 'Tab')).toBe(true);
    for (const key of ['Enter', ' ']) {
      expect(on('button', key)).toBe(true);
      expect(on('a[href]', key)).toBe(true);
      expect(on(null, key)).toBe(false);
    }
    expect(on('[aria-haspopup]', 'ArrowDown')).toBe(true);
    for (const key of ['Escape', 'ArrowDown', 'h']) expect(on('[role=menu]', key)).toBe(true);
    // The button just clicked keeps the focus: the letters and arrows are the view's all the same.
    expect(on('button', 'p')).toBe(false);
    expect(on('button', 'ArrowRight')).toBe(false);
    expect(held.stop().keys.map((k) => k.key)).toEqual(['Enter', ' ', 'p', 'ArrowRight']);
  });
});

describe("a view's keys pressed once it's there", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** The keys an element that matches only `is` gets of those kept */
  function pressedOn(is: string | null, keys: string[]) {
    // (Node has no KeyboardEvent.)
    vi.stubGlobal(
      'KeyboardEvent',
      class extends Event {
        key: string;
        constructor(type: string, init: KeyboardEventInit) {
          super(type, init);
          this.key = init.key!;
        }
      },
    );
    const got: string[] = [];
    const closest = (all: string) => (is && all.split(', ').includes(is) ? {} : null);
    const activeElement = Object.assign(new EventTarget(), { closest });
    activeElement.addEventListener('keydown', (e) => got.push((e as KeyboardEvent).key));
    pressKept(
      { activeElement } as unknown as Document,
      keys.map((key) => ({ key })),
    );
    return got;
  }

  // xDzlhfj8: Enter held for Completed ran the first item of the account menu opened after it.
  it("isn't for what has the focus by then: an open menu, a popover, a field, a button", () => {
    const keys = ['Enter', 'ArrowDown', 'p'];
    expect(pressedOn(null, keys)).toEqual(keys);
    expect(pressedOn('[role=menu]', keys)).toEqual([]);
    expect(pressedOn('[data-slot=popover-content]', keys)).toEqual([]);
    expect(pressedOn('input', keys)).toEqual([]);
    expect(pressedOn('button', keys)).toEqual(['ArrowDown', 'p']);
  });
});
