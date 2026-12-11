import { describe, expect, it } from 'vitest';
import { noteAt, TASK_SHARE } from './add-spots.js';

describe('noteAt', () => {
  const line = { left: 12, width: 366 };
  const split = line.left + line.width * TASK_SHARE;

  it("is New task over the outline's larger left part", () => {
    expect(noteAt(line.left, line)).toBe(false);
    expect(noteAt(line.left + line.width / 2, line)).toBe(false);
    expect(noteAt(split, line)).toBe(false);
  });

  it('is New note over its narrower right part, and past its right edge', () => {
    expect(noteAt(split + 1, line)).toBe(true);
    expect(noteAt(line.left + line.width, line)).toBe(true);
    expect(noteAt(line.left + line.width + 40, line)).toBe(true);
  });

  it('leaves New task about two thirds of the width', () => {
    expect(TASK_SHARE).toBeGreaterThan(0.6);
    expect(TASK_SHARE).toBeLessThan(0.75);
  });
});
