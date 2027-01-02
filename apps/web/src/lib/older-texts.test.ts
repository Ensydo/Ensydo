import { describe, expect, it } from 'vitest';
import { OlderTexts } from './older-texts';

describe('OlderTexts', () => {
  it('leaves out what the line said before, until the change is there', () => {
    const older = new OlderTexts();
    older.changed('A', 'B');
    older.changed('B', 'C');
    expect(['A', 'B', 'C'].map((t) => older.takes(t))).toEqual([false, false, true]);
    // Then another device may write any of them.
    expect(older.takes('A')).toBe(true);
  });

  it("changed and changed back, it takes another device's text, even one it said in between", () => {
    const older = new OlderTexts();
    older.changed('A', 'B');
    older.changed('B', 'A');
    expect(older.takes('B')).toBe(true);
    older.changed('A', 'B');
    older.changed('B', 'A');
    expect(older.takes('A')).toBe(true);
    expect(older.takes('B')).toBe(true);
  });

  it('forgets them when the line is typed in', () => {
    const older = new OlderTexts();
    older.changed('A', 'B');
    older.clear();
    expect(older.takes('A')).toBe(true);
  });
});
