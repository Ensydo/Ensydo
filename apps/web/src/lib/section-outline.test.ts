import { describe, expect, it } from 'vitest';
import { OUTLINE, outlineForm, sectionInView, shortName } from './section-outline';

describe('outlineForm', () => {
  const names = OUTLINE.names.gap + OUTLINE.names.width + OUTLINE.names.edge;
  const ticks = OUTLINE.ticks.gap + OUTLINE.ticks.width + OUTLINE.ticks.edge;

  it('shows names with room for them, ticks with less, nothing with none', () => {
    expect(outlineForm(names, 3)).toBe('names');
    expect(outlineForm(names - 1, 3)).toBe('ticks');
    expect(outlineForm(ticks, 3)).toBe('ticks');
    expect(outlineForm(ticks - 1, 3)).toBe('none');
    expect(outlineForm(0, 3)).toBe('none');
  });

  it('shows one section too, and nothing without any', () => {
    expect(outlineForm(1000, 1)).toBe('names');
    expect(outlineForm(1000, 0)).toBe('none');
  });

  it('keeps room beside it on both sides', () => {
    expect(names).toBeGreaterThan(OUTLINE.names.width + 60);
    expect(ticks).toBeGreaterThan(OUTLINE.ticks.width + 40);
  });
});

describe('shortName', () => {
  it('keeps a name up to the limit whole', () => {
    expect(shortName('This week')).toBe('This week');
    expect(shortName('a'.repeat(OUTLINE.chars))).toBe('a'.repeat(OUTLINE.chars));
  });

  it('cuts a longer one to the limit, ellipsis included, without a space before it', () => {
    const cut = shortName('Things to sort out with the landlord');
    expect(cut).toBe('Things to sort out wi…');
    expect([...cut]).toHaveLength(OUTLINE.chars);
    expect(shortName('Things to sort out with', 20)).toBe('Things to sort out…');
  });

  it('counts an emoji as one character', () => {
    expect(shortName('🏡'.repeat(30), 5)).toBe('🏡🏡🏡🏡…');
  });
});

describe('sectionInView', () => {
  const tops = [
    { id: 'a', top: -400 },
    { id: 'b', top: 10 },
    { id: 'c', top: 300 },
  ];

  it('is the last heading that has reached the line', () => {
    expect(sectionInView(tops, 24)).toBe('b');
    expect(sectionInView(tops, 5)).toBe('a');
  });

  it('is the first before any heading reached it', () => {
    expect(sectionInView([{ id: 'a', top: 50 }], 24)).toBe('a');
    expect(sectionInView([], 24)).toBeNull();
  });

  it('at the end, is the last heading in the upper half', () => {
    expect(sectionInView(tops, 24, { atEnd: true, half: 350 })).toBe('c');
    expect(sectionInView(tops, 24, { atEnd: true, half: 200 })).toBe('b');
  });
});
