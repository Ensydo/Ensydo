import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { deleteAccount } from '../src/accounts';
import { deleteAgent } from '../src/agents';
import type { Sql } from '../src/db';
import { makeOwner, removeMember, ShareError } from '../src/sharing';
import { setupApp } from './helpers';

/*
 * A list that isn't deleted has exactly one owner (02#1 of the deep review): without one,
 * nobody can delete it, remove anyone or rotate its key, and its records count against no quota
 * and ignore the billing pause.
 */

const { sql } = setupApp();

/** A person, or with `of` one of that person's agents. */
async function user(of?: string) {
  const [row] = await sql<{ id: string }[]>`
    insert into users (oidc_issuer, owner_id) values (${of ? 'agent' : 'test'}, ${of ?? null})
    returning id`;
  return row!.id;
}

/** A list `owner` owns, with `editors` in it. */
async function list(owner: string, ...editors: string[]) {
  const id = randomUUID();
  await sql.begin(async (tx) => {
    await tx`insert into spaces (id, kind) values (${id}, 'list')`;
    await tx`insert into space_members ${tx([
      { space_id: id, user_id: owner, role: 'owner' },
      ...editors.map((user_id) => ({ space_id: id, user_id, role: 'editor' })),
    ])}`;
  });
  return id;
}

/** The list's owners, or 'deleted'. */
async function owners(id: string) {
  const [space] = await sql<{ deleted: boolean }[]>`
    select deleted_at is not null as deleted from spaces where id = ${id}`;
  if (space!.deleted) return 'deleted';
  const rows = await sql<{ user_id: string }[]>`
    select user_id from space_members where space_id = ${id} and role = 'owner'`;
  return rows.map((r) => r.user_id);
}

/** Two calls at once, as 'ok' or their ShareError's code each (anything else fails the test). */
async function race(...calls: Promise<unknown>[]) {
  const results = await Promise.allSettled(calls);
  return results
    .map((r) => {
      if (r.status === 'fulfilled') return 'ok';
      if (r.reason instanceof ShareError) return r.reason.code;
      throw r.reason;
    })
    .join(' + ');
}

/** Each race runs this often: before the fix, nearly every run of the first lost the owner. */
const RUNS = 20;

describe('a list keeps exactly one owner', () => {
  it('when "Make owner" races the new owner leaving', async () => {
    for (let i = 0; i < RUNS; i++) {
      const [ann, bob] = [await user(), await user()];
      const id = await list(ann, bob);
      const got = await race(makeOwner(sql, id, ann, bob), removeMember(sql, id, bob, bob));
      // Handed over first: Bob owns it now and can't leave. Left first: nobody to hand it to.
      expect(['ok + owner_cannot_leave', 'not_member + ok']).toContain(got);
      expect(await owners(id)).toEqual(got === 'not_member + ok' ? [ann] : [bob]);
    }
  });

  it('when a deleted account hands a list to a member who leaves at that moment', async () => {
    for (let i = 0; i < RUNS; i++) {
      const [ann, bob] = [await user(), await user()];
      const id = await list(ann, bob);
      const got = await race(
        deleteAccount(sql, undefined, ann, [{ list: id, to: bob }]),
        removeMember(sql, id, bob, bob),
      );
      // Handed over first: Bob owns it. Left first: nobody is left in it, so it's deleted.
      expect(['ok + owner_cannot_leave', 'ok + ok']).toContain(got);
      expect(await owners(id)).toEqual(got === 'ok + ok' ? 'deleted' : [bob]);
    }
  });

  it("when a removed agent's list passes to its person while they leave it", async () => {
    for (let i = 0; i < RUNS; i++) {
      const ann = await user();
      const agent = await user(ann);
      // A converted account: the agent owns a list Ann is in.
      const id = await list(agent, ann);
      const got = await race(deleteAgent(sql, ann, agent), removeMember(sql, id, ann, ann));
      expect(['ok + owner_cannot_leave', 'ok + ok']).toContain(got);
      expect(await owners(id)).toEqual(got === 'ok + ok' ? 'deleted' : [ann]);
    }
  });

  it("can't lose its owner or get a second one: such a change fails when it commits", async () => {
    const [ann, bob] = [await user(), await user()];
    const id = await list(ann, bob);
    const fails = (change: (tx: Sql) => Promise<unknown>) =>
      expect(sql.begin((tx) => change(tx as unknown as Sql))).rejects.toThrow(/owner/);
    await fails((tx) => tx`update space_members set role = 'editor' where user_id = ${ann}`);
    await fails((tx) => tx`delete from space_members where space_id = ${id} and user_id = ${ann}`);
    await fails((tx) => tx`delete from users where id = ${ann}`);
    await fails((tx) => tx`update space_members set role = 'owner' where user_id = ${bob}`);
    expect(await owners(id)).toEqual([ann]);
    // A hand-over in one transaction is fine, and so is deleting the list.
    await sql.begin(async (tx) => {
      await tx`update space_members set role = 'editor' where space_id = ${id} and user_id = ${ann}`;
      await tx`update space_members set role = 'owner' where space_id = ${id} and user_id = ${bob}`;
    });
    expect(await owners(id)).toEqual([bob]);
    await sql.begin(async (tx) => {
      await tx`delete from space_members where space_id = ${id}`;
      await tx`update spaces set deleted_at = now() where id = ${id}`;
    });
    expect(await owners(id)).toBe('deleted');
  });
});
