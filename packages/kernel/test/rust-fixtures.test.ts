import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { contentFixtures } from './rust-fixtures/content';
import { payloadFixtures } from './rust-fixtures/payloads';
import { peopleFixtures } from './rust-fixtures/people';
import { protocolFixtures } from './rust-fixtures/protocol';
import { PayloadSchema } from '@ensydo/kernel';
import { encodeWire } from '@ensydo/kernel/wire';

/**
 * The Rust types' fixtures (crates/docs/fixtures.md): each value as TS writes it, the bytes
 * the Rust tests (crates/ensydo-types/tests/fixtures.rs) must write again after parsing them.
 * After changing a schema or a sample: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-fixtures`.
 */
const dir = `${cwd()}/../../crates/ensydo-types/fixtures`;
const join = (...parts: string[]) => parts.join('/');
const all = [...protocolFixtures, ...payloadFixtures, ...peopleFixtures, ...contentFixtures];
const update = !!env.UPDATE_RUST_FIXTURES;

const file = (f: (typeof all)[number]) => `${f.kind}/${f.name}.${f.kind}`;
const bytes = (f: (typeof all)[number]) =>
  f.kind === 'json' ? new TextEncoder().encode(JSON.stringify(f.value())) : encodeWire(f.value());

/** Shown as text when it's JSON, so a failure reads as a diff. */
const shown = (b: Uint8Array) =>
  new TextDecoder().decode(b).includes('\uFFFD')
    ? Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
    : new TextDecoder().decode(b);

describe('the Rust types’ fixtures', () => {
  if (update) {
    rmSync(dir, { recursive: true, force: true });
    for (const kind of ['json', 'msgpack']) mkdirSync(join(dir, kind), { recursive: true });
    for (const f of all) writeFileSync(join(dir, file(f)), bytes(f));
  }

  it('have unique names', () => {
    expect(new Set(all.map(file)).size).toBe(all.length);
  });

  for (const f of all)
    it(`${f.name} is what TS writes`, () => {
      expect(shown(readFileSync(join(dir, file(f))))).toBe(shown(bytes(f)));
    });

  it('has no files left from samples that are gone', () => {
    const files = ['json', 'msgpack'].flatMap((k) =>
      readdirSync(join(dir, k)).map((n: string) => `${k}/${n}`),
    );
    expect(files.sort()).toEqual(all.map(file).sort());
  });
});

type Schema = {
  type: string;
  entries?: Record<string, Schema>;
  wrapped?: Schema;
  value?: Schema;
  item?: Schema;
  options?: Schema[];
};

/** Every key path a schema can hold: `item.fields.start.date`, `*` for a record's keys, `[]` for array items. */
function schemaPaths(s: Schema, at: string, out: Set<string>) {
  if (s.entries)
    for (const [k, e] of Object.entries(s.entries)) {
      out.add(`${at}.${k}`);
      schemaPaths(e, `${at}.${k}`, out);
    }
  else if (s.wrapped) schemaPaths(s.wrapped, at, out);
  else if (s.type === 'record' && s.value) schemaPaths(s.value, `${at}.*`, out);
  else if (s.type === 'array' && s.item) schemaPaths(s.item, `${at}[]`, out);
  else if (s.options) for (const o of s.options) schemaPaths(o, at, out);
}

/** The schema's key paths a value holds. */
function valuePaths(s: Schema, x: unknown, at: string, out: Set<string>) {
  if (x === null || x === undefined) return;
  if (s.entries) {
    for (const [k, e] of Object.entries(s.entries))
      if (k in (x as object)) {
        out.add(`${at}.${k}`);
        valuePaths(e, (x as Record<string, unknown>)[k], `${at}.${k}`, out);
      }
  } else if (s.wrapped) valuePaths(s.wrapped, x, at, out);
  else if (s.type === 'record' && s.value)
    for (const y of Object.values(x as object)) valuePaths(s.value, y, `${at}.*`, out);
  else if (s.type === 'array' && s.item)
    for (const y of x as unknown[]) valuePaths(s.item, y, `${at}[]`, out);
  else if (s.options) for (const o of s.options) valuePaths(o, x, at, out);
}

/**
 * Paths no fixture needs to set: they're the same Rust type as one a fixture covers elsewhere.
 * `ts`: every stamp map is a `Record<Hlc>`. A template's tasks are `ItemFields` and its view a
 * `ListView` (the item and list fixtures); a comment's attachments are an item's.
 */
const NOT_NEEDED = [
  /(^|\.)ts(\.|$)/,
  /^template\.fields\.content\.tasks\[\]\.fields\./,
  /^template\.fields\.content\.view\./,
  /^comment\.fields\.attachments\.\*\.fields\./,
];

describe('the Rust types’ payload fixtures', () => {
  it('set every key of every payload schema, so a schema change shows in crates/', () => {
    const options = (PayloadSchema as unknown as Schema).options!;
    const want = new Set<string>();
    const seen = new Set<string>();
    for (const o of options) {
      const type = (o.entries!.type as unknown as { literal: string }).literal;
      schemaPaths(o, type, want);
    }
    for (const f of all.filter((f) => f.name.startsWith('payload.'))) {
      const value = f.value() as { type: string };
      const o = options.find(
        (o) => (o.entries!.type as unknown as { literal: string }).literal === value.type,
      )!;
      valuePaths(o, value, value.type, seen);
    }
    const missing = [...want].filter((p) => !seen.has(p) && !NOT_NEEDED.some((re) => re.test(p)));
    expect(missing).toEqual([]);
  });
});
