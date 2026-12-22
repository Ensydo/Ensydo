import { describe, expect, it } from 'vitest';
import { parseMarks, parseQuickAdd, reading, wordsToKeep } from './quickadd';

describe('how the app reads dates', () => {
  it('takes the day first everywhere but where the month comes first', () => {
    expect(reading('en', 'en-US').dayFirst).toBe(false);
    expect(reading('en', 'en').dayFirst).toBe(false);
    expect(reading('en', 'en-GB').dayFirst).toBe(true);
    expect(reading('en', 'en-AU').dayFirst).toBe(true);
    expect(reading('de', 'de').dayFirst).toBe(true);
    expect(reading('de', 'de-AT').dayFirst).toBe(true);
  });

  it('reads a slashed date in the region’s order', () => {
    // Sunday, 15 November 2026
    const now = new Date(2026, 10, 15, 10, 0);
    expect(parseQuickAdd('dentist 10/12', now, reading('en', 'en-US')).when?.date).toBe(
      '2027-10-12',
    );
    expect(parseQuickAdd('dentist 10/12', now, reading('en', 'en-GB')).when?.date).toBe(
      '2026-12-10',
    );
  });
});

// osTSPFyK
describe("a shared page's title", () => {
  const lists = [{ id: 'l1', name: 'Team' }];
  it.each([
    '[Release](https://blog.example.com/2026/12/24/post)',
    '[Meeting notes Friday 5pm](https://example.com/x)',
    '[Fix it ~Team {fri}](https://github.com/a/b)',
    'Tomorrow, tomorrow and every monday',
  ])('stays as it is: %s', (title) => {
    const words = wordsToKeep(title, lists);
    expect(words.length).toBeGreaterThan(0);
    const read = parseQuickAdd(title, undefined, undefined, lists, words);
    expect([read?.when ?? null, read?.repeat ?? null]).toEqual([null, null]);
    const marks = parseMarks(title, lists, words);
    expect(marks.rest.trim()).toBe(title);
    expect(marks).toMatchObject({ tags: [], priority: 0, deadline: null });
    expect(marks.listId ?? null).toBeNull();
  });
});
