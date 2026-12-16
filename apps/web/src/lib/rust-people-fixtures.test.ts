import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { autoPersonColor } from './colors';
import { displayName, initials } from './people';

/**
 * The Rust core's members screen (`crates/ensydo-core/src/screens/members.rs`) names people,
 * makes their letters and picks their colour as these do: it checks itself against
 * `people.fixture.json`, which this test keeps equal to what they give.
 *
 * After changing either: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-people` in `apps/web`, then
 * `pnpm format` (this test compares the file as `JSON.stringify` writes it, so formatting
 * doesn't matter).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/people.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const inputs: (string | null)[] = [
  null,
  '',
  'carol.miller@example.com',
  'bob@example.com',
  '@example.com',
  'no-at-sign',
  'Ada Lovelace',
  'Ada  Lovelace-Byron',
  'jean_luc.picard@enterprise.org',
  '..',
  '-_-',
  'ölaf.ßtrand@example.de',
  'émile zola',
  ' leading space',
  'tab\tseparated',
  'zero nbsp',
  'bom\ufeffsplit',
  'nel\u0085kept',
  'Ωmega\u2003Ψ',
  'a@b@c',
  'u1',
  'u2',
  'u3',
  '0f8e5a3c-6c1b-4bde-9d6f-0a1b2c3d4e5f',
  'Ωmega Ψ',
  '李 小龍',
];

describe('people.fixture.json', () => {
  it('holds what displayName, initials and autoPersonColor give', () => {
    const cases = inputs.map((input) => ({
      input,
      displayName: displayName(input),
      initials: initials(input),
      autoPersonColor: autoPersonColor(input ?? ''),
    }));
    const now = { cases };
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
