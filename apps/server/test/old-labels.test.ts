import { randomUUID } from 'node:crypto';
import {
  generateKey,
  movedRecordId,
  occurrenceRecordId,
  oldDerivedIds,
  oldKeyedRecordIds,
} from '@ensydo/core';
import { SYNC_PROTOCOL } from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { upgradeHash } from '../src/auth';
import { oldLabels, oldLabelsDone } from '../src/old-labels';
import { hashPassword, verifyPassword } from '../src/passwords';
import { Client, setupApp } from './helpers';

// Crypto labels moved from todo's to Ensydo's (d5xdrCQS). What was made with todo's moves when it
// next comes by, and `cli.js old-labels` says per account what's left, so the old paths can go
// once it's nothing. These are the server's parts: password hashes, refusals, the counter.

const { app, sql } = setupApp();

let n = 0;
const email = () => `labels${++n}-${Date.now()}@example.test`;
/** What a client sends for a password: the authKey from Ensydo's labels, and from todo's. */
const NEW = 'new-auth-key-from-ensydo-labels';
const OLD = 'old-auth-key-from-todo-labels';

/** A password account as builds with todo's labels left it: the hash of the old authKey, unmarked. */
async function oldAccount() {
  const mail = email();
  const c = new Client(app);
  expect(
    (await c.json('/api/auth/password/signup', 'POST', { email: mail, password: NEW })).status,
  ).toBe(200);
  const { id } = (await (await c.request('/api/me')).json()) as { id: string };
  await sql`update users set password_hash = ${await hashPassword(OLD)}, password_labels = null
    where id = ${id}`;
  return { c, id, mail };
}

const row = async (id: string) =>
  (
    await sql<{ password_hash: string; password_labels: number | null }[]>`
      select password_hash, password_labels from users where id = ${id}`
  )[0]!;

const login = (mail: string, body: object) =>
  new Client(app).json('/api/auth/password/login', 'POST', { email: mail, ...body });

describe("passwords hashed from todo's labels", () => {
  it('a new account is marked new; one from before logs in with both keys and gets the new hash', async () => {
    const mail = email();
    const c = new Client(app);
    await c.json('/api/auth/password/signup', 'POST', { email: mail, password: NEW });
    const { id } = (await (await c.request('/api/me')).json()) as { id: string };
    expect((await row(id)).password_labels).toBe(2);

    const old = await oldAccount();
    // This build sends both; the new one alone doesn't match the old hash.
    expect((await login(old.mail, { password: NEW })).status).toBe(401);
    expect((await login(old.mail, { password: NEW, oldPassword: 'wrong' })).status).toBe(401);
    expect((await login(old.mail, { password: OLD })).status).toBe(200);
    expect((await row(old.id)).password_labels).toBeNull();
    expect((await login(old.mail, { password: NEW, oldPassword: OLD })).status).toBe(200);
    const now = await row(old.id);
    expect(now.password_labels).toBe(2);
    expect(await verifyPassword(NEW, now.password_hash)).toBe(true);
    // From now on the new key alone; the old one no longer counts.
    expect((await login(old.mail, { password: NEW })).status).toBe(200);
    expect((await login(old.mail, { password: OLD })).status).toBe(401);
    expect((await login(old.mail, { password: 'x', oldPassword: OLD })).status).toBe(401);
  });

  it('a signup never takes an old key', async () => {
    const res = await new Client(app).json('/api/auth/password/signup', 'POST', {
      email: email(),
      password: NEW,
      oldPassword: OLD,
    });
    expect(res.status).toBe(400);
  });

  it('checking the password (verify) takes the old key and moves the hash too', async () => {
    const { c, id } = await oldAccount();
    const verify = (body: object) => c.json('/api/auth/password/verify', 'POST', body);
    expect((await verify({ password: NEW })).status).toBe(401);
    expect((await verify({ password: NEW, oldPassword: OLD })).status).toBe(204);
    expect((await row(id)).password_labels).toBe(2);
    expect((await verify({ password: NEW })).status).toBe(204);
  });

  it('changing the password takes the old current one; the new one is marked', async () => {
    const { c, id, mail } = await oldAccount();
    const change = (body: object) => c.json('/api/auth/password/change', 'POST', body);
    expect((await change({ current: NEW, password: 'next-key' })).status).toBe(401);
    expect((await change({ current: NEW, oldCurrent: OLD, password: 'next-key' })).status).toBe(
      204,
    );
    expect((await row(id)).password_labels).toBe(2);
    expect((await login(mail, { password: 'next-key' })).status).toBe(200);
  });

  it('deleting the account confirms with the old key', async () => {
    const { c, id } = await oldAccount();
    const del = (body: object) => c.json('/api/me/delete', 'POST', { lists: [], ...body });
    expect((await del({ password: NEW })).status).toBe(401);
    expect((await del({ password: NEW, oldPassword: OLD })).status).toBe(200);
    expect(await sql`select 1 from users where id = ${id}`).toEqual([]);
  });

  it("doesn't overwrite a password changed in the meantime", async () => {
    const { id } = await oldAccount();
    const seen = (await row(id)).password_hash;
    const changed = await hashPassword('changed-meanwhile');
    await sql`update users set password_hash = ${changed}, password_labels = 2 where id = ${id}`;
    await upgradeHash(sql, id, seen, await hashPassword(NEW));
    expect((await row(id)).password_hash).toBe(changed);
  });
});

describe("the server and IDs keyed with todo's labels", () => {
  async function user() {
    const c = new Client(app);
    await c.login(`user-${randomUUID()}`);
    const { id } = (await (await c.request('/api/me')).json()) as { id: string };
    return { c, id };
  }
  const nextSeq = async (space: string) =>
    (
      await sql<
        { seq: number }[]
      >`update spaces set seq = seq + 1 where id = ${space} returning seq`
    )[0]!.seq;
  /** A UUIDv8 with variant bits 111, as keys.ts made them with todo's labels. */
  const oldKeyed = () =>
    `${randomUUID().slice(0, 14)}8${randomUUID().slice(15, 19)}e${randomUUID().slice(20)}`;
  const current = () =>
    `${randomUUID().slice(0, 14)}8${randomUUID().slice(15, 19)}c${randomUUID().slice(20)}`;

  it('refuses new ones in a personal space, takes current ones, forgets old ones without a trace', async () => {
    const { c, id } = await user();
    const rec = (rid: string) => ({
      space_id: id,
      id: rid,
      key_id: 'master',
      base_seq: 0,
      ciphertext: Buffer.from([3, 1, 2, 3]).toString('base64'),
    });
    const push = (records: object[], purges: object[] = []) =>
      c.json('/api/sync/push', 'POST', { records, purges });
    const old = oldKeyed();
    const res = await push([rec(old)]);
    expect([res.status, await res.json()]).toEqual([400, { error: 'legacy_id' }]);
    expect((await push([rec(current())])).status).toBe(200);

    // One an older build wrote: purged without a tombstone, or forgotten at the seq seen.
    const insert = async (rid: string) =>
      (
        await sql<{ seq: number }[]>`
          insert into records (space_id, id, key_id, seq, ciphertext)
          values (${id}, ${rid}, 'master', ${await nextSeq(id)}, '\\x0301') returning seq`
      )[0]!.seq;
    const purged = oldKeyed();
    await insert(purged);
    expect((await push([], [{ space_id: id, id: purged }])).status).toBe(200);
    expect(await sql`select 1 from records where space_id = ${id} and id = ${purged}`).toEqual([]);

    const forgotten = oldKeyed();
    const seq = await insert(forgotten);
    const forget = async (s: number) =>
      (await (
        await c.json('/api/sync/forget', 'POST', {
          records: [{ space_id: id, id: forgotten, seq: s }],
        })
      ).json()) as { forgotten: unknown[]; conflicts: unknown[] };
    // Written again since the device looked: it comes back, nothing goes.
    expect((await forget(seq - 1)).conflicts).toHaveLength(1);
    expect(await forget(seq)).toEqual({
      forgotten: [{ space_id: id, id: forgotten }],
      conflicts: [],
    });
    expect(await sql`select 1 from records where space_id = ${id} and id = ${forgotten}`).toEqual(
      [],
    );
  });
});

describe('cli.js old-labels', () => {
  it("lists per account what's still under todo's labels, and nothing once it all moved", async () => {
    const { c, id } = await oldAccount();
    const slot = (labels?: 2) => ({
      nonce: 'AAAA',
      ciphertext: 'AAAA',
      ...(labels && { labels }),
    });
    const blob = (labels?: 2) => ({
      v: 2,
      passphrase: { login: true, ...slot(labels) },
      recovery: slot(labels),
    });
    expect((await c.json('/api/keys', 'PUT', { blob: blob(), rev: 0 })).status).toBe(200);
    await sql`insert into passkeys (id, user_id, public_key, wrapped_key)
      values (${randomUUID()}, ${id}, '\\x01', ${sql.json(slot())}),
        (${randomUUID()}, ${id}, '\\x02', ${sql.json(slot(2))}),
        (${randomUUID()}, ${id}, '\\x03', null)`;
    const old = `${randomUUID().slice(0, 14)}8${randomUUID().slice(15, 19)}f${randomUUID().slice(20)}`;
    const legacy = `${randomUUID().slice(0, 14)}8${randomUUID().slice(15, 19)}9${randomUUID().slice(20)}`;
    for (const rid of [old, legacy, randomUUID()])
      await sql`insert into records (space_id, id, key_id, seq, ciphertext)
        values (${id}, ${rid}, 'master', 1, '\\x0301')`;
    // A tombstone under an old ID doesn't count (nothing in it to move). Its last digit differs
    // from `old`'s (a fixed 0 was the same ID whenever `old` ended in 0: 1 run in 16).
    await sql`insert into records (space_id, id, key_id, seq, ciphertext)
      values (${id}, ${`${old.slice(0, -1)}${old.endsWith('0') ? '1' : '0'}`}, null, 2, null)`;
    await sql`insert into reminders (user_id, token, fire_at)
      values (${id}, ${'a'.repeat(32)}, now() + interval '1 day')`;

    const mine = async () => (await oldLabels(sql)).find((r) => r.id === id)!;
    const before = await mine();
    expect(before).toMatchObject({
      kind: 'user',
      passphraseOld: true,
      passphraseLogin: true,
      recoveryOld: true,
      passwordOld: true,
      passkeysOld: 1,
      personalOld: 2,
      listsOld: 0,
      remindersOld: true,
      sessionsOld: 1,
    });
    expect(oldLabelsDone(before)).toBe(false);

    // Everything moves: the slots re-wrapped, the hash on login, the records, the reminders.
    expect((await login(before.email!, { password: NEW, oldPassword: OLD })).status).toBe(200);
    await sql`update key_blobs set blob = ${sql.json(blob(2))} where user_id = ${id}`;
    await sql`update passkeys set wrapped_key = ${sql.json(slot(2))} where user_id = ${id}
      and wrapped_key is not null`;
    await sql`delete from records where space_id = ${id} and id in ${sql([old, legacy])}`;
    expect(
      (
        await c.json('/api/reminders', 'PUT', {
          protocol: SYNC_PROTOCOL,
          reminders: [
            { token: 'b'.repeat(32), fire_at: new Date(Date.now() + 864e5).toISOString() },
          ],
        })
      ).status,
    ).toBe(204);
    // A pull on this protocol marks the session.
    expect((await c.json('/api/sync/pull', 'POST', { cursors: {} })).status).toBe(200);
    const after = await mine();
    expect(after).toMatchObject({
      passphraseOld: false,
      recoveryOld: false,
      passwordOld: false,
      passkeysOld: 0,
      personalOld: 0,
      remindersOld: false,
    });
    // The second session (the login above) never pulled: it shows, but doesn't hold it up.
    expect(after.sessionsOld).toBe(1);
    expect(oldLabelsDone(after)).toBe(true);
  });

  it("doesn't count moved copies and occurrences in a list, which are unkeyed on purpose (4wxRRTZJ)", async () => {
    const c = new Client(app);
    await c.login(`user-${randomUUID()}`);
    const { id } = (await (await c.request('/api/me')).json()) as { id: string };
    const list = randomUUID();
    await sql`insert into spaces (id, kind) values (${list}, 'list')`;
    await sql`insert into space_members (space_id, user_id, role) values (${list}, ${id}, 'owner')`;
    const put = (rid: string) =>
      sql`insert into records (space_id, id, key_id, seq, ciphertext)
        values (${list}, ${rid}, 'k1', 1, '\\x0301')`;
    // As this build makes them, with Ensydo's labels, and as builds with todo's labels did.
    const task = randomUUID();
    for (const rid of [
      await occurrenceRecordId(task, '2026-11-16', '0001'),
      await movedRecordId(randomUUID(), task),
      await oldDerivedIds.occurrence(task, '2026-11-09', '0001'),
      await oldDerivedIds.moved(randomUUID(), task),
      randomUUID(),
    ])
      await put(rid);
    const mine = async () => (await oldLabels(sql)).find((r) => r.id === id)!;
    const now = await mine();
    expect(now.listsOld).toBe(0);
    expect(oldLabelsDone(now)).toBe(true);

    // A member record keyed with todo's labels has to move: it counts.
    await put(await oldKeyedRecordIds.member(await generateKey(), id));
    const left = await mine();
    expect(left.listsOld).toBe(1);
    expect(oldLabelsDone(left)).toBe(false);
  });
});
