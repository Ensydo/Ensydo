import { describe, expect, it } from 'vitest';
import type { HistoryEvent } from '@ensydo/kernel';
import { cardLines, feedCards, seenLineAt } from './activity-feed.js';

const H = 3_600_000;
const day = (d: number, h = 12) => new Date(2026, 10, d, h).getTime();
let n = 0;
const ev = (p: Partial<HistoryEvent> & Pick<HistoryEvent, 'at' | 'item'>): HistoryEvent => ({
  key: `k${n++}`,
  by: 'claude',
  list: 'agents',
  kind: 'edited',
  ...p,
});

describe('feedCards', () => {
  it('puts every event of a task on one day into one card, where its newest event is', () => {
    const a1 = ev({ at: day(18, 18), item: 'a', kind: 'comment' });
    const b1 = ev({ at: day(18, 17), item: 'b', kind: 'comment' });
    const a2 = ev({ at: day(18, 16), item: 'a', kind: 'moved' });
    const b2 = ev({ at: day(18, 15), item: 'b' });
    const cards = feedCards([a1, b1, a2, b2]);
    expect(cards.map((c) => [c.item, c.events.map((e) => e.key)])).toEqual([
      ['a', [a1.key, a2.key]],
      ['b', [b1.key, b2.key]],
    ]);
    expect(cards[0]!.key).toBe('2026-11-18|task|a');
  });

  it('starts a new card on another day, and keeps a list apart from a task with its ID', () => {
    const today = ev({ at: day(18), item: 'a' });
    const tue = ev({ at: day(17), item: 'a' });
    const list = ev({ at: day(17, 11), item: 'a', on: 'list', kind: 'created' });
    const cards = feedCards([today, tue, list]);
    expect(cards.map((c) => [c.day, c.on ?? 'task'])).toEqual([
      ['2026-11-18', 'task'],
      ['2026-11-17', 'task'],
      ['2026-11-17', 'list'],
    ]);
  });
});

describe('cardLines', () => {
  it("joins one person's changes in a row within an hour, but not across people", () => {
    const e1 = ev({ at: day(18, 12), item: 'a' });
    const e2 = ev({ at: day(18, 12) - H / 2, item: 'a', kind: 'moved' });
    const e3 = ev({ at: day(18, 10), item: 'a' });
    const e4 = ev({ at: day(18, 9), item: 'a', by: 'lena' });
    expect(cardLines([e1, e2, e3, e4]).map((l) => l.events.length)).toEqual([2, 1, 1]);
  });

  it('gives each comment its own line', () => {
    const c1 = ev({ at: day(18, 12), item: 'a', kind: 'comment' });
    const c2 = ev({ at: day(18, 12) - 1000, item: 'a', kind: 'comment' });
    const e = ev({ at: day(18, 12) - 2000, item: 'a' });
    expect(cardLines([c1, c2, e]).map((l) => l.events.map((x) => x.kind))).toEqual([
      ['comment'],
      ['comment', 'edited'],
    ]);
  });

  it('keeps new and seen changes on separate lines', () => {
    const e1 = ev({ at: day(18, 12), item: 'a' });
    const e2 = ev({ at: day(18, 12) - 1000, item: 'a' });
    const lines = cardLines([e1, e2], (e) => e === e1);
    expect(lines.map((l) => l.fresh)).toEqual([true, false]);
  });

  it("keeps what came through an AI app apart from the person's own changes", () => {
    const e1 = ev({ at: day(18, 12), item: 'a', via: 'mcp' });
    const e2 = ev({ at: day(18, 12) - 1000, item: 'a', via: 'mcp' });
    const e3 = ev({ at: day(18, 12) - 2000, item: 'a' });
    const e4 = ev({ at: day(18, 12) - 3000, item: 'a', via: 'mcp' });
    expect(cardLines([e1, e2, e3, e4]).map((l) => l.events.map((x) => x.via ?? '-'))).toEqual([
      ['mcp', 'mcp'],
      ['-'],
      ['mcp'],
    ]);
  });

  it("never joins events whose person isn't known", () => {
    const e1 = ev({ at: day(18, 12), item: 'a', by: null });
    const e2 = ev({ at: day(18, 12) - 1000, item: 'a', by: null });
    expect(cardLines([e1, e2])).toHaveLength(2);
  });
});

describe('seenLineAt', () => {
  const card = (fresh: boolean) => ({
    key: '',
    day: '',
    item: '',
    events: [ev({ at: 0, item: 'x', title: fresh ? 'new' : '' })],
  });
  const isNew = (e: HistoryEvent) => e.title === 'new';
  it('goes before the first card of the seen ones after the new ones', () => {
    expect(seenLineAt([card(true), card(true), card(false), card(false)], isNew)).toBe(2);
  });
  it('is not drawn when everything is new or nothing is', () => {
    expect(seenLineAt([card(true), card(true)], isNew)).toBe(-1);
    expect(seenLineAt([card(false), card(false)], isNew)).toBe(-1);
  });
  it('goes after the last card with something new, when seen ones are in between', () => {
    expect(seenLineAt([card(true), card(false), card(true), card(false)], isNew)).toBe(3);
  });
});
