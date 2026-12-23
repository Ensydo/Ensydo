import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { utf8 } from '@ensydo/kernel';
import { generateKey, sealForUser } from '@ensydo/kernel';
import { openSpaceKey } from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';

/**
 * The Rust kernel's share-message fixtures (crates/ensydo-kernel `tests/sharing.rs`): what
 * openSpaceKey makes of a message once it opened (valibot's ShareMessageSchema, then the checks on
 * its list and key versions): its output, the schema's keys in its order, or BadShareError's
 * message, valibot's first issue. The Rust port must give the same for each.
 * After changing ShareMessageSchema or upgrading valibot: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-share`.
 */
const file = `${cwd()}/../../crates/ensydo-kernel/fixtures/share-message.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const K = `${'A'.repeat(43)}=`;
const base = { spaceId: 'list', version: 1, key: K };

/** Share messages, good and bad, as a sender's JSON would carry them. */
const CASES: unknown[] = [
  base,
  {
    unknown: 5,
    owner: { publicKey: 'pk', id: 'o', extra: 1 },
    holds: ['a', 'b'],
    parent: 'p',
    routine: true,
    name: 'Groceries',
    keys: [
      { key: K, version: 1 },
      { version: 2, key: K, extra: true },
    ],
    key: K,
    version: 3,
    spaceId: 'list',
  },
  { ...base, version: 1e3, routine: false, holds: [], keys: [] },
  // Case-insensitive with the u flag, [a-z] takes ſ and the Kelvin sign too.
  { ...base, key: `ſK${'A'.repeat(41)}=` },
  'not a message',
  null,
  5,
  [],
  {},
  { version: 1, key: K },
  { ...base, spaceId: 5 },
  { ...base, version: '1' },
  { ...base, version: 1.5 },
  { ...base, version: 0 },
  { ...base, version: -2 },
  { ...base, version: null },
  { ...base, version: true },
  { spaceId: 'list', version: 1 },
  { ...base, key: 'abc' },
  { ...base, key: 'AAAA'.repeat(4) },
  { ...base, key: `${'A'.repeat(42)}==` },
  { ...base, key: `-${'A'.repeat(42)}=` },
  { ...base, key: `${'A'.repeat(41)}===` },
  { ...base, key: ['x'] },
  { ...base, keys: 'x' },
  { ...base, keys: {} },
  { ...base, keys: [5] },
  { ...base, keys: [null] },
  { ...base, keys: [{ version: 1 }] },
  { ...base, version: 3, keys: [{ version: 1, key: K }, { version: 'x' }] },
  { ...base, keys: [{ version: 0, key: 'bad' }] },
  { ...base, name: 'n'.repeat(500) },
  { ...base, name: 'n'.repeat(501) },
  { ...base, name: '😀'.repeat(251) },
  { ...base, name: null },
  { ...base, routine: 'yes' },
  { ...base, parent: 1 },
  { ...base, holds: 'a' },
  { ...base, holds: [1] },
  { ...base, holds: Array.from({ length: 101 }, (_, i) => `h${i}`) },
  { ...base, holds: Array.from({ length: 100 }, (_, i) => `h${i}`) },
  { ...base, owner: 'x' },
  { ...base, owner: [] },
  { ...base, owner: { id: 'o' } },
  { ...base, owner: { id: 'o', publicKey: 'p'.repeat(65) } },
  { ...base, owner: { id: 5, publicKey: 'p'.repeat(65) } },
  { ...base, owner: { id: 'o', publicKey: 'pk' }, next: { publicKey: 'nk', id: 'n', extra: 1 } },
  { ...base, next: 'x' },
  { ...base, next: { id: 'n' } },
  { ...base, next: { id: 'n', publicKey: 'p'.repeat(65) } },
  { ...base, version: 0, key: 'bad' },
  { ...base, spaceId: 'another' },
  { ...base, keys: [{ version: 1, key: K }] },
  { ...base, version: 2, keys: [{ version: 3, key: K }] },
  {
    ...base,
    version: 3,
    keys: [
      { version: 2, key: K },
      { version: 2, key: K },
    ],
  },
];

async function fixtures() {
  const device = async () =>
    SyncEngine.create({
      storage: new MemoryStorage(),
      transport: new FakeServer().transport(),
      userId: FAKE_USER_ID,
      masterKey: await generateKey(),
      historyHoldMs: 0,
    });
  const [ann, bob] = [await device(), await device()];
  const from = { id: 'ann', email: null, publicKey: (await ann.identity()).publicKey };
  const to = { ...(await bob.identity()), ...(await bob.kemIdentity()) };
  const { secretKey } = await ann.identity();
  const cases = [];
  for (const input of CASES) {
    const sealed = await sealForUser(input, to, secretKey);
    try {
      cases.push({ input, output: await openSpaceKey(bob, { spaceId: 'list', sealed, from }) });
    } catch (e) {
      cases.push({ input, error: `${(e as Error).name}: ${(e as Error).message}` });
    }
  }
  return { spaceId: 'list', cases };
}

describe('the Rust kernel’s share-message fixtures', () => {
  it('share-message.fixture.json holds what TS computes', async () => {
    const now = JSON.parse(JSON.stringify(await fixtures()));
    if (update) writeFileSync(file, utf8(`${JSON.stringify(now, null, 2)}\n`));
    expect(JSON.parse(new TextDecoder().decode(readFileSync(file)))).toEqual(now);
  });
});
