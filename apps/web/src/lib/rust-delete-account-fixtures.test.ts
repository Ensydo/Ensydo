import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import type { SpaceInfo } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import type { Member } from './app/sharing.svelte';
import { DELETE_FOR_ALL, handovers, ownedLists } from './delete-account';

/**
 * Vectors for the Rust core's Delete account screen (`crates/ensydo-core/src/screens/
 * delete_account.rs`, `tests/screens_delete_account.rs`): which shared lists must be handed over
 * or deleted, who could take each, and what the server is told for the picks, as
 * `DeleteAccount.svelte` works them out (`delete-account.ts`).
 *
 * After changing it: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-delete-account` in `apps/web`,
 * then `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/delete_account.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const ME = 'me';

const space = (id: string, role: SpaceInfo['role'], members: number, kind = 'list') =>
  ({ id, kind, role, members }) as SpaceInfo;
const person = (id: string, agentOf: string | null = null): Member => ({
  id,
  email: `${id}@example.com`,
  agentOf,
});

const SPACES: SpaceInfo[] = [
  space('personal', 'owner', 1, 'personal'),
  space('mine-alone', 'owner', 1),
  space('shared', 'owner', 3),
  space('two', 'owner', 2),
  space('agent-only', 'owner', 2),
  space('editing', 'editor', 3),
  space('watching', 'viewer', 2),
  space('unknown', 'owner', 2),
];

const MEMBERS: Record<string, Member[]> = {
  shared: [person(ME), person('bob'), person('carol'), person('bot', ME)],
  two: [person('dave'), person(ME)],
  'agent-only': [person(ME), person('bot', ME)],
  editing: [person('erin'), person(ME)],
  watching: [person('frank'), person(ME)],
};

const PICKS: Record<string, string>[] = [
  {},
  { shared: 'carol' },
  { shared: DELETE_FOR_ALL, two: DELETE_FOR_ALL },
  { two: 'dave', gone: 'bob' },
  // erin isn't in shared (she left while the form was open): the first heir again.
  { shared: 'erin' },
];

describe('the Delete account screen for the Rust core', () => {
  it('matches the fixture', () => {
    const owned = ownedLists(SPACES, (l) => MEMBERS[l] ?? [], ME);
    const now = {
      me: ME,
      spaces: SPACES,
      members: MEMBERS,
      owned: owned.map((l) => ({ id: l.id, heirs: l.heirs.map((p) => p.id) })),
      picks: PICKS.map((picks) => ({ picks, handovers: handovers(owned, picks) })),
    };
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
