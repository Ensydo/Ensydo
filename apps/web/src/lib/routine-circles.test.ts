import { describe, expect, it } from 'vitest';
import { circleName, circlePitch, leastPitch, steadyOrder } from './routine-circles';

/** Every letter 6 px wide */
const measure = (text: string) => [...text].length * 6;

describe('circlePitch', () => {
  it('stands few circles as far apart as they may, never further', () => {
    expect(circlePitch(1000, 3)).toBe(84);
  });
  it('shares the room between those that just fit', () => {
    expect(circlePitch(358, 5)).toBe(72);
  });
  it('stands further apart for a long word than few circles do', () => {
    expect(circlePitch(1000, 3, 90)).toBe(90);
  });
  it('cuts the last one in sight in half when more than fit', () => {
    const pitch = circlePitch(352, 9);
    expect(pitch).toBeGreaterThanOrEqual(64);
    expect((352 / pitch) % 1).toBeCloseTo(0.5);
  });
});

describe('leastPitch', () => {
  it('keeps a long word whole', () => {
    expect(leastPitch(['Read', 'Water'], measure)).toBe(64);
    // 11 letters, the chevron and the gap
    expect(leastPitch(['Zähneputzen'], measure)).toBe(80);
  });
  it('leaves out a word that no circle has room for', () => {
    expect(leastPitch(['Donaudampfschifffahrt'], measure)).toBe(64);
  });
});

describe('circleName', () => {
  it('leaves a name that fits two lines with its chevron', () => {
    expect(circleName('Drink water', 62, measure)).toBe('Drink water');
  });
  it('cuts a longer one so that the chevron still fits', () => {
    const short = circleName('Read ten pages of a book', 62, measure);
    expect(short).toMatch(/^Read ten.*…$/);
    expect(circleName(short, 62, measure)).toBe(short);
  });
  it('never cuts an emoji in half', () => {
    expect(circleName('🧘'.repeat(40), 62, measure)).toMatch(/^(🧘)+…$/u);
  });
});

describe('steadyOrder', () => {
  const of = (...ids: string[]) => ids.map((id) => ({ id }));
  const ids = (list: { id: string }[]) => list.map((r) => r.id).join('');
  it('keeps a routine where it was once it is done', () => {
    expect(ids(steadyOrder(['a', 'b', 'c'], of('b', 'c', 'a')))).toBe('abc');
  });
  it('puts a new one after the one it comes after, or first', () => {
    expect(ids(steadyOrder(['a', 'b'], of('b', 'n', 'a')))).toBe('abn');
    expect(ids(steadyOrder(['a', 'b'], of('n', 'b', 'a')))).toBe('nab');
  });
  it('puts one where + was let go, whatever the stored order', () => {
    const drop = (before: string, now: string, routine: string, left: boolean) =>
      ids(
        steadyOrder([...before], of(...now), (r) =>
          r.id === 'n' ? { routine, before: left } : null,
        ),
      );
    // b ticked while shown: stored last, shown between.
    expect(drop('abc', 'ancb', 'c', true)).toBe('abnc');
    // b done when it opened and unticked since: shown last, stored between.
    expect(drop('acb', 'abnc', 'b', false)).toBe('acbn');
    expect(drop('acb', 'abnc', 'c', true)).toBe('ancb');
    // Beside one gone since: after the one it follows.
    expect(drop('ab', 'anb', 'x', true)).toBe('anb');
  });
  it('leaves out the ones gone', () => {
    expect(ids(steadyOrder(['a', 'b', 'c'], of('c', 'a')))).toBe('ac');
  });
});
