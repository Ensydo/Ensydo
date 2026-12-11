import { describe, expect, it } from 'vitest';
import { nearOpen } from './title-clamp';

type Row = { n: number; card?: boolean; open?: boolean };
const rows = (count: number, open: number | null, cards: number[] = []): Row[] =>
  Array.from({ length: count }, (_, n) => ({
    n,
    open: n === open || undefined,
    card: cards.includes(n) || undefined,
  }));
const pick = (all: Row[], screen = 10) =>
  nearOpen(
    all,
    (r) => !!r.card,
    (r) => !!r.open,
    screen,
  ).map((r) => r.n);

describe('nearOpen (a task link’s start measures the titles around the open row only)', () => {
  it('keeps a screen of rows above the open one and two below', () => {
    const kept = pick(rows(160, 120));
    expect(kept[0]).toBe(110);
    expect(kept.at(-1)).toBe(139);
    expect(kept).toHaveLength(30);
    expect(kept).toContain(120);
  });

  it('stops at the list’s ends', () => {
    expect(pick(rows(160, 3))).toEqual(Array.from({ length: 23 }, (_, i) => i));
    expect(pick(rows(160, 158))).toEqual(Array.from({ length: 12 }, (_, i) => 148 + i));
  });

  it('keeps every board card, and counts only list rows for the window', () => {
    const all = rows(60, 40, [0, 1, 2, 59]);
    const kept = pick(all, 5);
    expect(kept.filter((n) => [0, 1, 2, 59].includes(n))).toEqual([0, 1, 2, 59]);
    // Rows 35…49 around row 40, the cards not counted among them
    expect(kept.filter((n) => ![0, 1, 2, 59].includes(n))).toEqual(
      Array.from({ length: 15 }, (_, i) => 35 + i),
    );
  });

  it('keeps all of them when no row is open (as before)', () => {
    expect(pick(rows(50, null))).toHaveLength(50);
  });
});
