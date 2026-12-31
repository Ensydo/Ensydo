import { readFileSync } from 'node:fs';
import { cwd } from 'node:process';
import { describe, expect, it } from 'vitest';
import {
  mergeBase,
  mergePayloads,
  normalize,
  parsePayload,
  setFields,
  withStart,
} from '@ensydo/kernel';
import type { Payload, Stamped } from '../src/types/schema';
import type { LocalRecord } from '../src/types/sync/storage';

/** The table the Rust kernel's `empty_value` is tested with too (crates/ensydo-types). */
const table = JSON.parse(
  new TextDecoder().decode(
    readFileSync(`${cwd()}/../../crates/ensydo-types/fixtures/empty-values.json`),
  ),
) as Record<'item' | 'list', Record<string, unknown>>;

const T1 = '00000000100aadev1';
const T2 = '00000000200aadev2';
const needed = { item: { title: 'x', order: 'a0' }, list: { name: 'x', order: 'a0' } };
const payload = (type: 'item' | 'list', fields: object, ts: object = {}) =>
  ({ type, schema: 4, t: T1, ts, fields: { ...needed[type], ...fields } }) as unknown as Payload;
const field = (p: Payload | null, name: string) =>
  (p as unknown as Stamped & { fields: Record<string, unknown> }).fields[name];
const record = (p: Payload, synced: Payload | null = null): LocalRecord => ({
  id: '0'.repeat(8),
  spaceId: 's',
  keyId: 's:1',
  payload: p,
  seq: 1,
  dirty: false,
  rev: 1,
  synced,
  pending: null,
});

const cases = (['item', 'list'] as const).flatMap((type) =>
  Object.entries(table[type]).map(([name, empty]) => ({ type, name, empty })),
);

describe('the empty values of fields that are never null', () => {
  it.each(cases)('$type $name', ({ type, name, empty }) => {
    const nothing = payload(type, { [name]: null }, { [name]: T2 });
    const same = payload(type, { [name]: empty }, { [name]: T2 });
    expect(field(parsePayload(nothing), name)).toEqual(empty);
    expect(normalize(nothing)).toEqual(normalize(same));
    expect(mergeBase(nothing)).toEqual(mergeBase(same));
    // As read from storage, the last synced version too.
    const read = withStart(record(nothing, nothing));
    expect(read.payload).toEqual(normalize(same));
    expect(field(read.synced, name)).toEqual(empty);
    expect(withStart(record(normalize(same)))).toEqual(record(normalize(same)));
    // A version that says null and one that says the empty value merge as the same one.
    expect(mergePayloads(nothing, same)).toEqual(normalize(same));
    expect(mergePayloads(same, nothing)).toEqual(normalize(same));
    // Writing null writes the empty value; over the empty value that's no change.
    const next = () => '00000000300aadev1';
    expect(setFields(same as never, { [name]: null } as never, next)).toEqual(normalize(same));
  });

  it('fills in what a template holds, the last synced version too', () => {
    const nulls = (type: 'item' | 'list') =>
      Object.fromEntries(Object.keys(table[type]).map((name) => [name, null]));
    const template = (list: object, task: object) =>
      ({
        type: 'template',
        schema: 4,
        t: T1,
        fields: {
          name: 'x',
          content: {
            ...list,
            sections: [],
            tasks: [
              { id: 't1', fields: { title: 'a', start: null, ...task } },
              { id: 't2', fields: { title: 'b' } },
            ],
          },
        },
      }) as unknown as Payload;
    const nothing = template(nulls('list'), nulls('item'));
    const same = template(table.list, table.item);
    const read = withStart(record(nothing, nothing));
    expect(read.synced).toEqual(same);
    expect(read.payload).toEqual(normalize(same));
    expect(withStart(record(same, same)).synced).toBe(same);
  });

  it('leaves a last synced version without fields as it is', () => {
    const bare = { type: 'item', schema: 1 } as unknown as Payload;
    const p = normalize(payload('item', {}));
    expect(withStart(record(p, bare)).synced).toEqual(bare);
  });

  it('leaves null where it is a value', () => {
    const p = payload('item', { start: null, completedAt: null, section: null });
    const read = withStart(record(p)).payload;
    for (const name of ['start', 'completedAt', 'section']) expect(field(read, name)).toBeNull();
  });

  it.each(['title', 'order', 'checklist', 'attachments', 'occurrence', 'formerIds'])(
    'item.%s has none',
    (name) => {
      expect(() => parsePayload(payload('item', {}))).not.toThrow();
      expect(() => parsePayload(payload('item', { [name]: null }))).toThrow();
    },
  );
});
