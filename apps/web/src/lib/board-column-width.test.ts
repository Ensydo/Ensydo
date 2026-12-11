import { describe, expect, it } from 'vitest';
import { COLUMN_WIDTH, fromOldColumnWidth } from './board-column-width';

describe('fromOldColumnWidth', () => {
  it('keeps a width dragged before the default changed', () => {
    expect(fromOldColumnWidth('300')).toBe(300);
    expect(fromOldColumnWidth('512')).toBe(512);
  });
  it('gives the new default for the old default, nothing or junk', () => {
    expect(fromOldColumnWidth('288')).toBe(COLUMN_WIDTH);
    expect(fromOldColumnWidth(null)).toBe(COLUMN_WIDTH);
    expect(fromOldColumnWidth('')).toBe(COLUMN_WIDTH);
    expect(fromOldColumnWidth('wide')).toBe(COLUMN_WIDTH);
    expect(fromOldColumnWidth('-5')).toBe(COLUMN_WIDTH);
  });
});
