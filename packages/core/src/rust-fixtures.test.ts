import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { contentFixtures } from './rust-fixtures/content';
import { payloadFixtures } from './rust-fixtures/payloads';
import { peopleFixtures } from './rust-fixtures/people';
import { protocolFixtures } from './rust-fixtures/protocol';
import { encodeWire } from './wire';

/**
 * The Rust types' fixtures (crates/AGENTS.md, "Fixtures"): each value as TS writes it, the bytes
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
