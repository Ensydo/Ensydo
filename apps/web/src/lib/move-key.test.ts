import { describe, expect, it, vi } from 'vitest';
import { moveDir, onMoveKey } from './move-key';

const key = (k: string, mods: Partial<KeyboardEvent> = {}) =>
  ({
    key: k,
    altKey: false,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    preventDefault: vi.fn(),
    ...mods,
  }) as unknown as KeyboardEvent;

describe('moving with the keyboard', () => {
  it('Alt with ↑ and ↓, Alt+Shift with ← and →', () => {
    expect(moveDir(key('ArrowUp', { altKey: true }))).toBe('up');
    expect(moveDir(key('ArrowDown', { altKey: true }))).toBe('down');
    expect(moveDir(key('ArrowLeft', { altKey: true, shiftKey: true }))).toBe('left');
    expect(moveDir(key('ArrowRight', { altKey: true, shiftKey: true }))).toBe('right');
  });

  it("leaves the browser's Back and the plain arrows alone", () => {
    expect(moveDir(key('ArrowLeft', { altKey: true }))).toBeNull();
    expect(moveDir(key('ArrowRight', { altKey: true }))).toBeNull();
    expect(moveDir(key('ArrowUp'))).toBeNull();
    expect(moveDir(key('ArrowUp', { altKey: true, ctrlKey: true }))).toBeNull();
  });

  it('a handler moves by one and keeps the key from doing anything else', () => {
    const move = vi.fn();
    const e = key('ArrowUp', { altKey: true });
    expect(onMoveKey(move)(e)).toBe(true);
    expect(move).toHaveBeenCalledWith(-1);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(onMoveKey(move)(key('ArrowDown'))).toBe(false);
    expect(move).toHaveBeenCalledTimes(1);
  });
});
