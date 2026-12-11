import { describe, expect, it } from 'vitest';
import {
  autoPersonColor,
  chipClass,
  colorBg,
  colorText,
  customColor,
  freshColor,
  parseColor,
  PALETTE,
  STRENGTH,
  type Strength,
} from './colors';

describe('parseColor', () => {
  it('reads the palette names stored so far', () => {
    expect(parseColor('blue')).toEqual({ hue: 255, strength: 'vivid' });
    expect(parseColor('gray')).toEqual({ hue: 285, strength: 'gray' });
  });
  it('reads custom hues, snapped to the classes that exist', () => {
    expect(parseColor(customColor(203))).toEqual({ hue: 205, strength: 'vivid' });
    expect(parseColor(customColor(359, true))).toEqual({ hue: 0, strength: 'soft' });
    expect(customColor(42, true)).toBe('hue:40:soft');
  });
  it('treats none and unknown as no colour', () => {
    for (const c of [null, undefined, '', 'chartreuse', 'hue:', 'hue:12:loud', '#ff0000'])
      expect(parseColor(c)).toBeNull();
    expect(colorText('chartreuse')).toBe('');
    expect(colorBg(null)).toBe('');
    expect(chipClass(null)).toBe('bg-muted text-muted-foreground');
  });
  it('always sets hue and strength, so a colour inside another never takes its strength', () => {
    expect(colorText('red')).toBe('text-tint tint-h-25 tint-vivid');
    expect(colorBg('hue:90:soft')).toBe('bg-tint tint-h-90 tint-soft');
  });
});

describe('the palette', () => {
  it('keeps the hues of the names stored so far', () => {
    const was = { red: 25, orange: 50, amber: 75, green: 145, teal: 185, blue: 255 };
    for (const [name, hue] of Object.entries(was))
      expect(parseColor(name)).toEqual({ hue, strength: 'vivid' });
    expect(parseColor('indigo')!.hue).toBe(275);
    expect(parseColor('purple')!.hue).toBe(305);
    expect(parseColor('pink')!.hue).toBe(350);
  });
  it('has classes for every colour, and no name twice', () => {
    for (const c of PALETTE) expect(parseColor(c.name)!.hue % 5).toBe(0);
    expect(new Set(PALETTE.map((c) => c.name)).size).toBe(PALETTE.length);
    expect(parseColor('sage')).toEqual({ hue: 145, strength: 'soft' });
  });
  it('gives each strength its class', () => {
    for (const s of Object.keys(STRENGTH) as Strength[])
      expect(colorBg(s === 'vivid' ? 'red' : s === 'soft' ? 'sand' : 'gray')).toContain(
        `tint-${s}`,
      );
  });
});

describe('autoPersonColor', () => {
  const ids = Array.from({ length: 40 }, (_, i) => `user-${i}`);
  it('gives an account the same colour every time, one of the palette, never gray', () => {
    for (const id of ids) {
      expect(autoPersonColor(id)).toBe(autoPersonColor(id));
      expect(parseColor(autoPersonColor(id))?.strength).toBe('vivid');
    }
  });
  it('tells people apart', () => {
    expect(new Set(ids.map(autoPersonColor)).size).toBeGreaterThan(4);
  });
});

describe('freshColor (7JWccrgq)', () => {
  const named = PALETTE.filter((c) => c.strength !== 'gray');
  const names = named.map((c) => c.name);
  it('picks one of the palette, never gray', () => {
    for (let i = 0; i < 50; i++) expect(names).toContain(freshColor([]));
    expect(freshColor([], () => 0.999999)).not.toBe('gray');
  });
  it('picks a hue that isn’t used yet', () => {
    // Every hue but teal's (no soft twin) taken
    const used = names.filter((n) => n !== 'teal');
    for (const r of [0, 0.5, 0.99])
      expect(freshColor([...used, null, 'gray'], () => r)).toBe('teal');
  });
  it('counts a custom hue and a soft twin as that hue taken', () => {
    // Blue's, amber's (sand's) and teal's hues free, then blue's taken by a custom hue and
    // amber's by sand: teal is the one left
    const used = names.filter((n) => !['blue', 'amber', 'sand', 'teal'].includes(n));
    for (const r of [0, 0.5, 0.99]) {
      expect(freshColor(used, () => r)).toMatch(/^(blue|amber|sand|teal)$/);
      expect(freshColor([...used, 'hue:255', 'sand'], () => r)).toBe('teal');
    }
  });
  it('picks among the least used once every hue is taken', () => {
    const used = [...names, ...names.filter((n) => n !== 'teal')];
    expect(freshColor(used, () => 0.3)).toBe('teal');
  });
  it('picks at random', () => {
    expect(freshColor([], () => 0)).toBe(names[0]);
    expect(freshColor([], () => 0.99)).toBe(names.at(-1));
  });
});
