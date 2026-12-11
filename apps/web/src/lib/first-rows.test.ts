import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BATCH_MS,
  cardRows,
  FIRST_ROWS,
  FirstRows,
  firstRowsFor,
  rememberCards,
  restBatch,
} from './first-rows.js';

const rows = (n: number) => Array.from({ length: n }, (_, i) => i);

describe('FirstRows', () => {
  it('shares the first rows among lists stacked down the page, top to bottom', () => {
    const first = new FirstRows();
    const [a, b, c] = [{}, {}, {}];
    expect(first.take(rows(10), a)).toHaveLength(10);
    expect(first.take(rows(40), b)).toHaveLength(FIRST_ROWS - 10);
    expect(first.take(rows(5), c)).toHaveLength(0);
    // Asked again (a list built anew), each keeps what it got.
    expect(first.take(rows(40), b)).toHaveLength(FIRST_ROWS - 10);
  });

  it("gives a board's columns as many each", () => {
    const first = new FirstRows();
    for (let i = 0; i < 5; i++) expect(first.take(rows(40))).toHaveLength(FIRST_ROWS);
  });

  it("gives a phone's board only its first two columns, left to right", () => {
    const first = new FirstRows();
    const cols = [{}, {}, {}, {}];
    expect(cols.map((c) => first.take(rows(40), undefined, c).length)).toEqual([
      FIRST_ROWS,
      FIRST_ROWS,
      0,
      0,
    ]);
    // A column built again keeps what it got; one with few rows gets them all.
    expect(first.take(rows(40), undefined, cols[0])).toHaveLength(FIRST_ROWS);
    const short = new FirstRows();
    expect(short.take(rows(3), undefined, {})).toHaveLength(3);
  });

  it('shares as many as it was given', () => {
    const first = new FirstRows(70);
    expect(first.take(rows(60), {})).toHaveLength(60);
    expect(first.take(rows(60), {})).toHaveLength(10);
  });
});

describe('firstRowsFor', () => {
  it("fills the window at the shortest row, a few more, so the next section's header is below it", () => {
    // A desktop's 1461 px window at 25 px rows: 59 fit (25 left it half empty, BFgYhAQH).
    expect(firstRowsFor(1461, 25)).toBeGreaterThanOrEqual(59);
    expect(firstRowsFor(1461, 25)).toBeLessThanOrEqual(65);
    expect(firstRowsFor(936, 40)).toBeGreaterThanOrEqual(24);
  });

  it("falls back to FIRST_ROWS where it can't measure", () => {
    expect(firstRowsFor(0, 25)).toBe(FIRST_ROWS);
    expect(firstRowsFor(900, 0)).toBe(FIRST_ROWS);
    expect(firstRowsFor(900, NaN)).toBe(FIRST_ROWS);
  });
});

describe('FirstRows.cut', () => {
  it('says whether a list asked for more rows than it got', () => {
    const first = new FirstRows(10);
    first.take(rows(4), {});
    expect(first.cut).toBe(false);
    first.take(rows(20), {});
    expect(first.cut).toBe(true);
  });

  it("gives as many of a phone's board's columns as it's told rows", () => {
    const first = new FirstRows(10, Infinity);
    const cols = [{}, {}, {}, {}];
    expect(cols.map((c) => first.take(rows(40), undefined, c).length)).toEqual([10, 10, 10, 10]);
  });
});

describe('restBatch', () => {
  it('sizes the next batch to take about BATCH_MS of script', () => {
    expect(restBatch(30, 120)).toBe(10);
    expect(restBatch(30, BATCH_MS)).toBe(30);
  });

  it('grows at most 4× a step, and builds a few rows at least', () => {
    expect(restBatch(30, 1)).toBe(120);
    expect(restBatch(30, 0)).toBe(120);
    expect(restBatch(30, 5000)).toBe(5);
  });
});

describe('board columns (80TYXFAJ)', () => {
  /** A window `height` px tall at 27 + 2 × 2 px list rows, with this storage */
  const stubWindow = (height: number, stored: Record<string, string> = {}) => {
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('innerHeight', height);
    vi.stubGlobal('document', { documentElement: {} });
    vi.stubGlobal('getComputedStyle', () => ({
      getPropertyValue: (name: string) => (name === '--row-line' ? '27px' : '2px'),
    }));
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => stored[k] ?? null,
      setItem: (k: string, v: string) => void (stored[k] = v),
    });
    return stored;
  };
  /** Board cards drawn at these tops and heights */
  const cards = (rects: { top: number; height: number }[]) => ({
    querySelectorAll: () =>
      rects.map((r) => ({
        getBoundingClientRect: () => ({ ...r, bottom: r.top + r.height }),
      })),
  });
  afterEach(() => vi.unstubAllGlobals());

  it('gives each column its own rows, apart from the stacked lists', () => {
    const first = new FirstRows(40, 2, 15);
    expect(first.take(rows(60))).toHaveLength(15);
    expect(first.take(rows(60))).toHaveLength(15);
    expect(first.take(rows(60), {})).toHaveLength(40);
    // A phone's first two columns, likewise.
    const phone = new FirstRows(40, 2, 15);
    expect([{}, {}, {}].map((c) => phone.take(rows(60), undefined, c).length)).toEqual([15, 15, 0]);
  });

  it("reckons with list rows until a board's cards were drawn", () => {
    stubWindow(900);
    // 900 px at 31 px rows, and a few more.
    expect(cardRows()).toBe(firstRowsFor(900, 31));
  });

  it('fits the cards below where they start, at the height they were drawn at', () => {
    stubWindow(900, { 'ensydo:board-cards': '48,177' });
    // (900 - 177) / 48 = 15.1: 16, and two more.
    expect(cardRows()).toBe(18);
    // Never more than list rows (cards a row's height at the least).
    stubWindow(900, { 'ensydo:board-cards': '10,0' });
    expect(cardRows()).toBe(firstRowsFor(900, 31));
    // Nonsense stored: as list rows.
    stubWindow(900, { 'ensydo:board-cards': 'x' });
    expect(cardRows()).toBe(firstRowsFor(900, 31));
    stubWindow(900, { 'ensydo:board-cards': '48,950' });
    expect(cardRows()).toBe(firstRowsFor(900, 31));
  });

  it('remembers a short card of those on the screen, and where they start', () => {
    const stored = stubWindow(900);
    const drawn = [
      ...Array.from({ length: 6 }, (_, i) => ({ top: 177 + i * 80, height: 76 })),
      ...Array.from({ length: 6 }, (_, i) => ({ top: 200 + i * 50, height: 48 })),
      // Off the screen: not counted.
      { top: 1200, height: 31 },
      { top: -300, height: 31 },
    ];
    rememberCards(cards(drawn) as unknown as ParentNode);
    expect(stored['ensydo:board-cards']).toBe('48,177');
    // Too few cards to tell: nothing.
    const none = stubWindow(900);
    rememberCards(cards(drawn.slice(0, 5)) as unknown as ParentNode);
    expect(none).toEqual({});
  });
});
