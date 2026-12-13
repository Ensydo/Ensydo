import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { DeletedAccountInfo, IncomingShare, Me, PullResponse } from '@ensydo/core/protocol';
import { beforeAll, describe, expect, it } from 'vitest';
import { testConfig } from './env';
import { adminCli, Client, LOGIN_PASSWORD, setupApp } from './helpers';
import { emailLookup, openEmail } from '../src/data-key';

const { app, sql } = setupApp();

/** An account's address (sealed since 049, the plain column unwritten since 052). */
const emailOf = async (id: string) =>
  openEmail(
    (await sql<{ email_enc: Buffer }[]>`select email_enc from users where id = ${id}`)[0]!
      .email_enc,
  )!;
const files = testConfig.files!;

const key = () => randomBytes(32).toString('base64');

/** An admin who stays, so the people deleted here are never the last one (and aren't admins). */
let keeper: Client & { id: string };
beforeAll(async () => {
  keeper = await person();
  await sql`update users set role = 'admin' where id = ${keeper.id}`;
});

async function person() {
  const c = new Client(app);
  await c.login(`user-${randomUUID()}`);
  const me = (await (await c.request('/api/me')).json()) as Me;
  expect((await c.json('/api/identity', 'PUT', { publicKey: key() })).status).toBe(204);
  return Object.assign(c, { id: me.id });
}

let n = 0;
/** A password account (the tests send the password as the client's derived key). */
async function passwordPerson() {
  const c = new Client(app);
  const email = `del${++n}-${Date.now()}@example.test`;
  const res = await c.json('/api/auth/password/signup', 'POST', { email, password: 'hunter22' });
  expect(res.status).toBe(200);
  const me = (await (await c.request('/api/me')).json()) as Me;
  expect((await c.json('/api/identity', 'PUT', { publicKey: key() })).status).toBe(204);
  return Object.assign(c, { id: me.id });
}

/** `personal`: a record in someone's personal space (its key is the master key). */
const rec = (space: string, id: string, personal = false) => ({
  space_id: space,
  id,
  key_id: personal ? 'master' : `${space}:1`,
  base_seq: 0,
  ciphertext: Buffer.from([3, ...Buffer.from('opaque')]).toString('base64'),
});

async function write(c: Client & { id: string }, space: string, id = randomUUID()) {
  const records = [rec(space, id, space === c.id)];
  const res = await c.json('/api/sync/push', 'POST', { records });
  expect(res.status, await res.clone().text()).toBe(200);
  return id;
}

/** A list of `owner`'s that `others` joined as editors. */
async function sharedList(owner: Client & { id: string }, ...others: (Client & { id: string })[]) {
  const list = randomUUID();
  await write(owner, list, list);
  for (const o of others) {
    const invite = { to: o.id, kind: 'invite', sealed: 'AnNlYWxlZA==' };
    expect((await owner.json(`/api/spaces/${list}/shares`, 'POST', invite)).status).toBe(204);
    const { shares } = (await (await o.request('/api/shares')).json()) as {
      shares: IncomingShare[];
    };
    const share = shares.find((s) => s.spaceId === list)!;
    expect((await o.request(`/api/shares/${share.id}/accept`, { method: 'POST' })).status).toBe(
      204,
    );
  }
  return list;
}

const upload = async (c: Client, space: string, item: string) => {
  const id = randomUUID();
  const res = await c.request(`/api/spaces/${space}/files/${id}?item=${item}`, {
    method: 'PUT',
    body: new Uint8Array(100),
    headers: { 'content-type': 'application/octet-stream' },
  });
  expect(res.status).toBe(204);
  return id;
};

const stored = async (space: string) => readdir(join(files.dir, space)).catch(() => []);

const pull = async (c: Client) =>
  (await (await c.json('/api/sync/pull', 'POST', { cursors: {} })).json()) as PullResponse;

const deleteMe = (c: Client, body: Record<string, unknown> = {}) =>
  c.json('/api/me/delete', 'POST', { password: LOGIN_PASSWORD, ...body });

const owners = async (space: string) =>
  (
    await sql<{ user_id: string }[]>`
      select user_id from space_members where space_id = ${space} and role = 'owner'`
  ).map((r) => r.user_id);

describe('deleting an account', () => {
  it("removes what's only theirs, hands shared lists over and leaves others' lists", async () => {
    const ann = await person();
    const bob = await person();
    const cat = await person();
    // Someone with nothing to do with Ann, whose data must not change.
    const dan = await person();
    const dansList = await sharedList(dan, cat);
    const dansRecords = await write(dan, dan.id);

    // Ann's own data: a task with a file in her personal space, a list only she has, her profile.
    const task = await write(ann, ann.id);
    const annsFile = await upload(ann, ann.id, task);
    const alone = randomUUID();
    await write(ann, alone, alone);
    const profile = (
      (await (await ann.json('/api/profile/space', 'POST', {})).json()) as { id: string }
    ).id;
    // Lists she owns that others are in: one goes to Cat (her pick), one she deletes, one goes to
    // whoever is in it longest (Bob) as she names nobody who can.
    const toCat = await sharedList(ann, bob, cat);
    const doomed = await sharedList(ann, bob);
    const byDefault = await sharedList(ann, bob, cat);
    const kept = await write(ann, byDefault);
    // Bob's list Ann is in, with her comment and a file of Bob's.
    const bobs = await sharedList(bob, ann);
    const comment = await write(ann, bobs);
    const bobsTask = await write(bob, bobs);
    const bobsFile = await upload(bob, bobs, bobsTask);
    // Her agent, in Bob's list too.
    const agent = (
      (await (await ann.json('/api/agents', 'POST', { publicKey: key() })).json()) as { id: string }
    ).id;
    await sql`insert into space_members (space_id, user_id, role) values (${bobs}, ${agent}, 'editor')`;

    // She decides about every list others are in: one left out, and nothing happens.
    const choices = [
      { list: toCat, to: cat.id },
      { list: doomed, to: null },
    ];
    const refused = await deleteMe(ann, { lists: choices });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: 'shared_lists' });
    expect((await ann.request('/api/me')).status).toBe(200);
    expect(await owners(toCat)).toEqual([ann.id]);
    // Someone who isn't a person in it (her agent, a stranger) can't take it: the longest in it does.
    const res = await deleteMe(ann, {
      lists: [...choices, { list: byDefault, to: dan.id }],
    });
    expect(res.status).toBe(200);
    expect((await res.json()) as DeletedAccountInfo).toEqual({
      handedOver: { [toCat]: cat.id, [byDefault]: bob.id },
      deletedLists: [doomed],
    });

    // Signed out, and nothing of hers is left.
    expect((await ann.request('/api/me')).status).toBe(401);
    expect(await sql`select 1 from users where id in ${sql([ann.id, agent])}`).toEqual([]);
    expect(await sql`select 1 from sessions where user_id = ${ann.id}`).toEqual([]);
    expect(await sql`select 1 from user_keys where user_id = ${ann.id}`).toEqual([]);
    expect(await sql`select 1 from space_members where user_id in ${sql([ann.id, agent])}`).toEqual(
      [],
    );
    for (const space of [ann.id, profile, agent])
      expect(await sql`select 1 from spaces where id = ${space}`).toEqual([]);
    expect(await sql`select 1 from records where space_id in ${sql([ann.id, alone])}`).toEqual([]);
    expect(await stored(ann.id)).toEqual([]);
    expect(await sql`select 1 from files where id = ${annsFile}`).toEqual([]);
    // Deleted lists keep their row, so an offline push can't make them again.
    for (const space of [alone, doomed]) {
      const [row] = await sql<{ deleted: boolean }[]>`
        select deleted_at is not null as deleted from spaces where id = ${space}`;
      expect(row).toEqual({ deleted: true });
    }

    // Handed over: the new owners have the lists with everything in them.
    expect(await owners(toCat)).toEqual([cat.id]);
    expect(await owners(byDefault)).toEqual([bob.id]);
    const bobPull = await pull(bob);
    expect(bobPull.records.map((r) => r.id)).toEqual(expect.arrayContaining([kept, comment]));
    // What she wrote in Bob's list stays, and Bob's file too.
    expect(bobPull.records.map((r) => r.id)).toEqual(expect.arrayContaining([comment, bobsTask]));
    expect(await stored(bobs)).toEqual([bobsFile]);
    // Bob no longer has the list she deleted; the others show who left, and owners rekey.
    const spaces = new Map(bobPull.spaces.map((s) => [s.id, s]));
    expect(spaces.has(doomed)).toBe(false);
    expect(spaces.get(bobs)).toMatchObject({
      role: 'owner',
      members: 1,
      rekey: expect.any(String),
      deleted: [ann.id, agent].sort(),
    });
    expect(spaces.get(byDefault)).toMatchObject({ role: 'owner', rekey: expect.any(String) });
    // Bob's devices see who owns it now (core's ensureOwners follows them).
    expect(spaces.get(toCat)).toMatchObject({ role: 'editor', deleted: [ann.id], owner: cat.id });
    expect(spaces.get(toCat)!.rekey).toBeUndefined();
    expect((await pull(cat)).spaces.find((s) => s.id === toCat)).toMatchObject({
      role: 'owner',
      rekey: expect.any(String),
    });

    // Dan's data didn't move.
    expect((await pull(dan)).records.map((r) => r.id).sort()).toEqual(
      [dansList, dansRecords].sort(),
    );
    expect((await pull(dan)).spaces.find((s) => s.id === dansList)).toEqual({
      id: dansList,
      kind: 'list',
      role: 'owner',
      members: 2,
      membersTag: expect.any(String),
      owner: dan.id,
    });
  });

  it('clears the rekey mark once the owner made a new key, and forgets who left', async () => {
    const ann = await person();
    const bob = await person();
    const list = await sharedList(bob, ann);
    expect((await deleteMe(ann)).status).toBe(200);
    const before = (await pull(bob)).spaces.find((s) => s.id === list)!;
    expect(before.deleted).toEqual([ann.id]);
    const seen = before.rekey!;
    const left = () => sql`select user_id from deleted_members where space_id = ${list}`;
    // Only the owner, and only up to the mark they saw.
    const early = new Date(Date.parse(seen) - 1000).toISOString();
    expect(
      (await bob.request(`/api/spaces/${list}/rekey?seen=${early}`, { method: 'DELETE' })).status,
    ).toBe(404);
    expect(await left()).toHaveLength(1);
    expect(
      (await bob.request(`/api/spaces/${list}/rekey?seen=${seen}`, { method: 'DELETE' })).status,
    ).toBe(204);
    const after = (await pull(bob)).spaces.find((s) => s.id === list)!;
    expect(after.rekey).toBeUndefined();
    // The new key shuts Ann out: from now on a dump shows only who is in the list (HS7FANsw).
    expect(after.deleted).toBeUndefined();
    expect(await left()).toEqual([]);
    const cat = await person();
    const cats = await sharedList(bob, cat);
    expect(
      (await cat.request(`/api/spaces/${cats}/rekey?seen=${seen}`, { method: 'DELETE' })).status,
    ).toBe(404);
  });

  it('needs the password of a password account', async () => {
    const pat = await passwordPerson();
    for (const body of [{}, { password: 'wrong-one' }]) {
      const res = await deleteMe(pat, body);
      expect(res.status).toBe(401);
    }
    expect((await pat.request('/api/me')).status).toBe(200);
    expect((await deleteMe(pat, { password: 'hunter22' })).status).toBe(200);
    expect(await sql`select 1 from users where id = ${pat.id}`).toEqual([]);
  });

  it('needs a fresh sign-in of an account without a password', async () => {
    const sam = await person();
    await sql`update users set password_hash = null where id = ${sam.id}`;
    // A session cookie alone, signed in longer ago than REAUTH_MS, doesn't delete it.
    await sql`update sessions set authed_at = now() - interval '1 hour' where user_id = ${sam.id}`;
    const stale = await deleteMe(sam, { password: undefined });
    expect(stale.status).toBe(403);
    expect(await stale.json()).toEqual({ error: 'reauth_required' });
    expect(await sql`select 1 from users where id = ${sam.id}`).toHaveLength(1);

    await sql`update sessions set authed_at = now() where user_id = ${sam.id}`;
    expect((await deleteMe(sam, { password: undefined })).status).toBe(200);
    expect(await sql`select 1 from users where id = ${sam.id}`).toEqual([]);
  });

  it('is refused to agents', async () => {
    const ann = await person();
    const { id } = (await (await ann.json('/api/agents', 'POST', { publicKey: key() })).json()) as {
      id: string;
    };
    const auth = key();
    const sealed = { nonce: key(), ciphertext: Buffer.from('k').toString('base64') };
    await ann.json(`/api/agents/${id}/pairing`, 'POST', { auth, sealed });
    const login = await app.request('http://app.test/api/auth/agent', {
      method: 'POST',
      body: JSON.stringify({ auth }),
      headers: { 'content-type': 'application/json' },
    });
    const { token } = (await login.json()) as { token: string };
    const res = await app.request('http://app.test/api/me/delete', {
      method: 'POST',
      body: '{}',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(403);
    expect(await sql`select 1 from users where id = ${id}`).toHaveLength(1);
  });
});

describe('an admin deleting an account', () => {
  it('deletes someone else, never themselves; others may not', async () => {
    const admin = keeper;
    const bob = await person();
    const cat = await person();
    const list = await sharedList(bob, cat);

    expect((await cat.request(`/api/admin/users/${bob.id}`, { method: 'DELETE' })).status).toBe(
      403,
    );
    const self = await admin.request(`/api/admin/users/${admin.id}`, { method: 'DELETE' });
    expect(self.status).toBe(409);
    const res = await admin.request(`/api/admin/users/${bob.id}`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ handedOver: { [list]: cat.id }, deletedLists: [] });
    expect((await bob.request('/api/me')).status).toBe(401);
    expect(await owners(list)).toEqual([cat.id]);
    expect((await admin.request(`/api/admin/users/${bob.id}`, { method: 'DELETE' })).status).toBe(
      404,
    );
  });
});

describe('cli.js', () => {
  // The commands run in-process (adminCli); this is the one process start, for the entry's wiring:
  // arguments, stdin, stderr and the exit code.
  it(
    'starts as a script, reads the password from stdin and exits 1 on a refusal',
    {
      timeout: 30_000,
    },
    async () => {
      const run = promisify(execFile)(
        'node_modules/.bin/tsx',
        ['src/cli.ts', 'set-password', 'a@b.test'],
        {
          env: { ...process.env, DATABASE_URL: testConfig.databaseUrl },
        },
      );
      run.child.stdin!.end('short\n');
      await expect(run).rejects.toMatchObject({
        code: 1,
        stdout: '',
        stderr: expect.stringMatching(/The password needs at least \d+ characters\.\n$/),
      });
    },
  );

  it('refuses unknown commands with the usage', async () => {
    expect(await adminCli(['nope'])).toMatchObject({
      code: 1,
      stdout: '',
      stderr: expect.stringMatching(/^usage: cli\.js /),
    });
  });

  it('set-password ends the sessions of an existing account, or creates one', async () => {
    const pat = await passwordPerson();
    const email = await emailOf(pat.id);
    expect(await adminCli(['set-password', email], { password: 'a new password' })).toEqual({
      code: 0,
      stdout: `Password set for ${email}; their sessions were ended. They unlock their data once with their recovery key.\n`,
      stderr: '',
    });
    expect((await pat.request('/api/me')).status).toBe(401);

    const fresh = `cli-${randomUUID()}@example.test`;
    expect(
      await adminCli(['set-password', fresh.toUpperCase()], { password: 'a new password' }),
    ).toEqual({
      code: 0,
      stdout: `Created the account ${fresh}.\n`,
      stderr: '',
    });
    expect(
      await sql`select email_verified from users where email_hmac = ${emailLookup(fresh)}`,
    ).toEqual([{ email_verified: true }]);
  });
});

describe('cli.js delete-user', () => {
  const cli = async (...args: string[]) => {
    const result = await adminCli(args);
    expect(result).toMatchObject({ code: 0, stderr: '' });
    return result;
  };
  const deleted = async (space: string) =>
    (
      await sql<{ deleted: boolean }[]>`
        select deleted_at is not null as deleted from spaces where id = ${space}`
    )[0]?.deleted;

  // The one-owner constraint trigger (034) checks every commit: deleting through the CLI must pass it.
  // On this schema's table: the migration tests leave schemas of their own with one in this database.
  beforeAll(async () => {
    expect(
      await sql`
        select tgenabled from pg_trigger
        where tgrelid = 'space_members'::regclass and tgname = 'one_owner'`,
    ).toEqual([{ tgenabled: 'O' }]);
  });

  it('deletes the account with that email, handing its shared lists over', async () => {
    const pat = await passwordPerson();
    const bob = await person();
    const list = await sharedList(pat, bob);
    const alone = randomUUID();
    await write(pat, alone, alone);
    const email = await emailOf(pat.id);
    const { stdout } = await cli('delete-user', email.toUpperCase());
    expect(stdout).toBe(`Deleted the account ${email}. 1 shared list(s) went to another member.\n`);
    expect(await sql`select 1 from users where id = ${pat.id}`).toEqual([]);
    expect(await owners(list)).toEqual([bob.id]);
    expect(await deleted(list)).toBe(false);
    expect(await deleted(alone)).toBe(true);
    expect(await adminCli(['delete-user', email])).toMatchObject({
      code: 1,
      stderr: `No account with the email ${email}.\n`,
    });
  });

  it('deletes an account whose lists nobody else is in', async () => {
    const pat = await passwordPerson();
    const alone = randomUUID();
    await write(pat, alone, alone);
    const email = await emailOf(pat.id);
    const { stdout } = await cli('delete-user', email);
    expect(stdout).toBe(`Deleted the account ${email}.\n`);
    expect(await sql`select 1 from users where id = ${pat.id}`).toEqual([]);
    expect(await sql`select 1 from space_members where space_id = ${alone}`).toEqual([]);
    expect(await deleted(alone)).toBe(true);
  });
});
