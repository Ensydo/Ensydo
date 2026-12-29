/**
 * The merge rules against random records (u6vvre0Z), for what the sync simulation
 * (sync/simulation.test.ts, nightly in sync-sim.yaml) doesn't reach: it plays tasks, checklists
 * and comments through the whole engine; these are the laws devices converge by, for every record
 * type in MERGE_STRATEGIES (lists, habits and their logs, settings, contacts, members, …), each
 * field by its strategy, and the line-by-line merge of texts. Runs: fuzz.ts.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fuzz } from '../../test-support/src/fuzz';
import { formatHlc } from '@ensydo/kernel';
import {
  MERGE_STRATEGIES,
  mergePayloads,
  mergeText,
  normalize,
  payloadsEqual,
} from '@ensydo/kernel';
import type { FieldPayload, Payload, Stamped } from '../src/types/schema';

const TYPES = Object.keys(MERGE_STRATEGIES) as FieldPayload['type'][];

/** HLC times from a few devices close together, so ties and near-ties are common */
const time = fc
  .record({
    wall: fc.integer({ min: 1000, max: 1003 }),
    counter: fc.integer({ min: 0, max: 1 }),
    device: fc.constantFrom('aa', 'bb', 'cc'),
  })
  .map((h) => formatHlc(h));

const LINES = ['milk', 'eggs', '', '- [ ] call', 'Größe', 'end'];
/** A text of a few lines (a description, a list's notes) */
const text = fc.array(fc.constantFrom(...LINES), { maxLength: 5 }).map((l) => l.join('\n'));

/** A last-write-wins field's value: what fields hold (strings, numbers, null, dates, flags) */
const plain = fc.oneof(
  fc.constant(null),
  fc.constantFrom('a', 'b', 'Work', '2026-10-12T00:00:00Z'),
  fc.integer({ min: 0, max: 3 }),
  fc.boolean(),
  fc.record({ date: fc.constantFrom('2026-10-11', '2026-10-12'), time: fc.constant(null) }),
  fc.array(fc.constantFrom('x', 'y'), { maxLength: 2 }),
);

/** Values with a time each, in the stamped form (`t` the newest of them) */
const stamped = (timed: Record<string, [unknown, string]>): Stamped => {
  const ts = Object.fromEntries(Object.entries(timed).map(([k, [, t]]) => [k, t]));
  const t = Object.values(ts).sort().at(-1) ?? formatHlc({ wall: 1000, counter: 0, device: 'aa' });
  return { t, ts, fields: Object.fromEntries(Object.entries(timed).map(([k, [v]]) => [k, v])) };
};

/** A checklist line, a check-in, an attachment: entries merged property by property */
const entry = fc
  .record(
    { text: fc.tuple(plain, time), done: fc.tuple(plain, time), order: fc.tuple(plain, time) },
    { requiredKeys: [] },
  )
  .map((e) => stamped(e as Record<string, [unknown, string]>));
const entries = fc.dictionary(fc.constantFrom('e1', 'e2', 'e3'), entry, { maxKeys: 3 });

/** A field's value by its strategy (a number for `max`: those fields only ever hold numbers) */
const valueFor = (strategy: string): fc.Arbitrary<unknown> =>
  strategy === 'text'
    ? text
    : strategy === 'max'
      ? fc.integer({ min: 0, max: 5 })
      : strategy === 'entries'
        ? entries
        : strategy === 'set'
          ? fc.uniqueArray(fc.constantFrom('x', 'y', 'z'))
          : plain;

/** Fields whose values are of one kind, which a rule relies on */
const KINDS: Record<string, Record<string, fc.Arbitrary<unknown>>> = {
  // verifiedWithKey compares keys with ===: they're strings.
  contact: { publicKey: fc.constantFrom('key-1', 'key-2') },
};

/** Versions of one record of `type`: each field set or not, with a time */
const version = (type: FieldPayload['type']) => {
  const fields = Object.entries(MERGE_STRATEGIES[type]);
  const value = (name: string, s: string) => KINDS[type]?.[name] ?? valueFor(s);
  return fc
    .record(Object.fromEntries(fields.map(([name, s]) => [name, fc.tuple(value(name, s), time)])), {
      requiredKeys: [],
    })
    .map(
      (timed) =>
        normalize({
          type,
          schema: 4,
          ...stamped(timed as Record<string, [unknown, string]>),
        } as unknown as Payload) as Payload,
    );
};

/** Three versions of one record, of any type (of `types`) */
const threeOf = (types: FieldPayload['type'][]) =>
  fc.constantFrom(...types).chain((type) => fc.tuple(version(type), version(type), version(type)));
const three = threeOf(TYPES);

const same = (x: Payload, y: Payload) =>
  expect(payloadsEqual(x, y), `${JSON.stringify(x)}\n${JSON.stringify(y)}`).toBe(true);

describe('merging records of every type', () => {
  it('is commutative, also against a base', () => {
    fc.assert(
      fc.property(three, ([a, b, base]) => {
        same(mergePayloads(a, b), mergePayloads(b, a));
        same(mergePayloads(a, b, base), mergePayloads(b, a, base));
      }),
      fuzz(200),
    );
  });

  // (Not contacts yet: their verified mark goes with the key that won each merge, so three
  // versions can end up verified or not by the order they merge in. 7bZlxrWC)
  it('is associative', () => {
    fc.assert(
      fc.property(threeOf(TYPES.filter((t) => t !== 'contact')), ([a, b, c]) => {
        same(mergePayloads(mergePayloads(a, b), c), mergePayloads(a, mergePayloads(b, c)));
      }),
      fuzz(200),
    );
  });

  it('is idempotent', () => {
    fc.assert(
      fc.property(three, ([a, b, base]) => {
        same(mergePayloads(a, a), a);
        same(mergePayloads(a, a, base), a);
        const ab = mergePayloads(a, b);
        same(mergePayloads(ab, b), ab);
        same(mergePayloads(ab, a), ab);
      }),
      fuzz(200),
    );
  });
});

describe('merging two edits of a text', () => {
  const texts = fc.tuple(text, text, text);

  it('takes the one side that changed', () => {
    fc.assert(
      fc.property(texts, ([older, base, newer]) => {
        expect(mergeText(base, base, newer)).toBe(newer);
        expect(mergeText(older, base, base)).toBe(older);
        expect(mergeText(newer, base, newer)).toBe(newer);
      }),
      fuzz(),
    );
  });

  it('never loses a line all three have once, wherever each moved it', () => {
    const times = (text: string, line: string) => text.split('\n').filter((l) => l === line).length;
    fc.assert(
      fc.property(texts, ([older, base, newer]) => {
        const merged = mergeText(older, base, newer);
        for (const line of LINES)
          if (line && [older, base, newer].every((side) => times(side, line) === 1))
            expect(
              times(merged, line),
              JSON.stringify({ line, older, base, newer }),
            ).toBeGreaterThan(0);
      }),
      fuzz(),
    );
  });

  it('keeps every line either side added', () => {
    fc.assert(
      fc.property(texts, ([older, base, newer]) => {
        const merged = mergeText(older, base, newer).split('\n');
        const was = new Set(base.split('\n'));
        // (An emptied text has no line of its own.)
        const lines = [older, newer].flatMap((side) => (side ? side.split('\n') : []));
        for (const line of lines)
          if (!was.has(line))
            expect(merged, JSON.stringify({ older, base, newer })).toContain(line);
      }),
      fuzz(),
    );
  });
});
