import { describe, expect, it } from 'vitest';
import { appendEntries, withVia } from '@ensydo/kernel';
import type { LogEntry } from '../src/types/schema';

const at = Date.UTC(2026, 10, 30, 9);
const title = (old: string, next: string, ms: number): LogEntry => ({
  at: at + ms,
  item: 'a',
  k: 'set',
  f: 'title',
  old,
  new: next,
});

describe('appendEntries and via', () => {
  it("never folds an AI app's change into the person's own, nor the other way round", () => {
    const mine = title('Milk', 'Oat milk', 0);
    const ai = withVia([title('Oat milk', 'Soy milk', 60_000)], 'mcp');
    const back = title('Soy milk', 'Oat milk', 120_000);
    const out = appendEntries(appendEntries([mine], ai), [back]);
    // Without via the AI's edit would have merged into "Milk → Soy milk".
    expect(out.map((e) => [e.old, e.new, e.via])).toEqual([
      ['Milk', 'Oat milk', undefined],
      ['Oat milk', 'Soy milk', 'mcp'],
      // The person's own edits still fold together across it (decision doc: known gap).
    ]);
    expect(out).toHaveLength(2);
  });

  it('folds changes that came the same way, as before', () => {
    const ai = withVia([title('A', 'B', 0), title('B', 'C', 60_000)], 'mcp');
    expect(appendEntries([], ai).map((e) => [e.old, e.new, e.via])).toEqual([['A', 'C', 'mcp']]);
  });

  it('leaves entries alone without via', () => {
    const e = [title('A', 'B', 0)];
    expect(withVia(e, undefined)).toBe(e);
  });
});
