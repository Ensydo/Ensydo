import type { LocalRecord } from '@ensydo/kernel';
import { describe, expect, it, vi } from 'vitest';
import { supportDue } from './support';

vi.mock('./i18n', () => ({ m: new Proxy({}, { get: (_, key) => () => String(key) }) }));
vi.mock('./open', () => ({ openLink: vi.fn() }));

const day = 24 * 60 * 60_000;
const now = Date.parse('2026-11-01T12:00:00Z');
const items = (n: number, kind?: 'note') =>
  Array.from(
    { length: n },
    (_, i) =>
      ({ id: `i${i}`, payload: { type: 'item', fields: { kind } } }) as unknown as LocalRecord,
  );
const ago = (ms: number) => new Date(now - ms).toISOString();

describe('the donate request', () => {
  it('is due from the third day, with any number of tasks', () => {
    expect(supportDue([], ago(2 * day), now)).toBe(true);
    expect(supportDue(items(11), ago(2 * day - 60_000), now)).toBe(false);
  });

  it('is due after 12 tasks, on the first day too', () => {
    expect(supportDue(items(12), ago(60_000), now)).toBe(true);
    expect(supportDue(items(11), ago(60_000), now)).toBe(false);
  });

  it("doesn't count notes", () => {
    expect(supportDue([...items(6), ...items(30, 'note')], ago(day), now)).toBe(false);
  });
});
