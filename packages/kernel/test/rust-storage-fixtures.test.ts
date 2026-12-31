import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { utf8 } from '@ensydo/kernel';
import { contentFixtures } from './rust-fixtures/content';
import { hlc, id } from './rust-fixtures/fixture';
import { payloadFixtures } from './rust-fixtures/payloads';
import type { Payload } from '../src/types/schema';
import { commentTaskOf, completedAtOf, isCold, isLater, parentOf, withStart } from '@ensydo/kernel';
import type { LocalRecord } from '../src/types/sync/storage';

/**
 * The Rust kernel's storage helpers' fixtures (crates/ensydo-kernel, `tests/storage.rs`). On the
 * web these stay TS (the storage shell's, crates/ensydo-wasm/shim `plugin.ts` SHELL); the native
 * stores use the kernel's copies, which must give what sync/storage.ts gives for the same records.
 * After changing sync/storage.ts: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-storage`.
 */
const file = `${cwd()}/../../crates/ensydo-kernel/fixtures/storage.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const CUTOFFS = [
  '2026-12-01T00:00:00.000Z',
  '2026-12-02T08:00:00.000Z',
  '2026-12-02T08:00:00.001Z',
  '2027-01-01T00:00:00.000Z',
];

/** Every payload sample (rust-fixtures/), and items made to differ where the helpers look. */
function payloads(): (Payload | null)[] {
  const samples = [...payloadFixtures, ...contentFixtures]
    .filter((f) => f.name.startsWith('payload.'))
    .map((f) => f.value() as Payload);
  const item = (fields: Record<string, unknown>, ts?: Record<string, string>): Payload =>
    ({
      type: 'item',
      schema: 4,
      t: hlc(20),
      ...(ts ? { ts } : {}),
      fields: { title: 'x', order: 'a0', ...fields },
    }) as unknown as Payload;
  const day = { date: '2026-12-03', time: null };
  const other = { date: '2026-12-04', time: '10:00' };
  return [
    null,
    ...samples,
    item({ start: day, due: day }),
    item({ start: day, due: day }, { start: hlc(21), due: hlc(21) }),
    item({ start: day, due: day }, { start: hlc(21), due: hlc(22) }),
    item({ start: day, due: other }),
    item({ start: day }),
    item({ due: day }, { due: hlc(23) }),
    item({ start: null, due: day }),
    item({ completedAt: '2026-12-02T08:00:00.000Z' }),
    item({ completedAt: '2026-11-30T23:59:59.999Z', parent: id(7) }),
    item({ completedAt: null, parent: null }),
    item({ completedAt: 1765000000000, parent: 7 }),
    item({ completedAt: '', parent: '' }),
    item({ priority: null, tags: null, start: null }, { priority: hlc(21), start: hlc(22) }),
    { type: 'list', schema: 4, t: hlc(24), fields: { name: 'L', order: 'a0', description: null } },
    { type: 'list', schema: 4, t: hlc(24), fields: { name: 'L', order: 'a0', icon: null } },
    {
      type: 'comment',
      schema: 4,
      t: hlc(24),
      fields: { item: id(9), text: 'hi' },
    } as unknown as Payload,
  ] as (Payload | null)[];
}

/** Last synced versions with null in fields that have an empty value, and some without. */
function synced() {
  const nulls = { priority: null, tags: null, start: null, body: 'b' };
  const template = (content: unknown) => ({
    type: 'template',
    schema: 4,
    t: hlc(24),
    fields: { name: 'T', content },
  });
  const versions = [
    { type: 'item', schema: 4, t: hlc(20), fields: { title: 'x', order: 'a0', ...nulls } },
    { type: 'item', schema: 4, t: hlc(20), fields: { title: 'x', order: 'a0' } },
    { type: 'item', schema: 1 },
    { type: 'list', schema: 4, t: hlc(24), fields: { name: 'L', order: 'a0', description: null } },
    template({
      description: null,
      sections: [],
      tasks: [{ id: 'a', fields: { title: 'x', ...nulls } }, { id: 'b' }],
    }),
    template({ description: 'd', sections: [], tasks: [{ id: 'a', fields: { title: 'x' } }] }),
    template({ description: null }),
    template(null),
    { type: 'comment', schema: 4, t: hlc(24), fields: { item: id(9), text: null } },
  ] as unknown as Payload[];
  return versions.map((version) => {
    const r = { ...record(0, null), synced: version };
    return { record: r, synced: JSON.stringify(withStart(r).synced) };
  });
}

function record(i: number, payload: Payload | null): LocalRecord {
  return {
    id: id(1000 + i),
    spaceId: id(1),
    keyId: `${id(1)}:1`,
    payload,
    seq: i,
    dirty: false,
    rev: 1,
    synced: null,
    pending: null,
  };
}

function cases() {
  return payloads().map((payload, i) => {
    const r = record(i, payload);
    let start: unknown;
    try {
      start = { payload: JSON.stringify(withStart(r).payload) };
    } catch (e) {
      start = { error: String(e) };
    }
    return {
      record: r,
      withStart: start,
      completedAtOf: completedAtOf(r),
      isCold: CUTOFFS.map((c) => isCold(r, c)),
      isLater: isLater(r),
      commentTaskOf: commentTaskOf(r),
      parentOf: parentOf(r),
    };
  });
}

describe('the Rust kernel’s storage fixtures', () => {
  it('storage.fixture.json holds what sync/storage.ts computes', () => {
    const now = JSON.parse(JSON.stringify({ cutoffs: CUTOFFS, cases: cases(), synced: synced() }));
    if (update) writeFileSync(file, utf8(`${JSON.stringify(now, null, 2)}\n`));
    expect(JSON.parse(new TextDecoder().decode(readFileSync(file)))).toEqual(now);
  });
});
