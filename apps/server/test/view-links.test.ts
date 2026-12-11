import { randomBytes, randomUUID } from 'node:crypto';
import {
  SYNC_PROTOCOL,
  type IncomingShare,
  type PullResponse,
  type ViewLinkInfo,
  type ViewPage,
} from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { Client, setupApp } from './helpers';

/**
 * A list's live read-only link (src/view-links.ts, task 1i6f9mqd): only the owner makes, changes
 * and deletes it; the token alone reads the list's ciphertexts and files and writes nothing; a
 * link that doesn't work answers the same whatever the reason.
 */

const { app, sql } = setupApp();

async function user() {
  const c = new Client(app);
  await c.login(`user-${randomUUID()}`);
  const me = (await (await c.request('/api/me')).json()) as { id: string };
  const publicKey =
    Buffer.from(randomUUID().replace(/-/g, '')).toString('base64').slice(0, 43) + '=';
  expect((await c.json('/api/identity', 'PUT', { publicKey })).status).toBe(204);
  return Object.assign(c, { id: me.id });
}

const rec = (space: string, id: string, text = 'opaque') => ({
  space_id: space,
  id,
  key_id: `${space}:1`,
  base_seq: 0,
  ciphertext: Buffer.from([3, ...Buffer.from(text)]).toString('base64'),
});
const token = () => randomBytes(32).toString('base64url');
// Starts with share box v2's first byte: it goes out as a share too (oy3ABmLw).
const sealed = Buffer.from([2, ...Buffer.from('a blob sealed with the link secret')]).toString(
  'base64',
);
const pull = async (c: Client) =>
  (await (await c.json('/api/sync/pull', 'POST', { cursors: {} })).json()) as PullResponse;

/** Ann's list with a task, shared with Bob (an editor) */
async function sharedList() {
  const [ann, bob, cy] = [await user(), await user(), await user()];
  const list = randomUUID();
  const task = randomUUID();
  await ann.json('/api/sync/push', 'POST', { records: [rec(list, list), rec(list, task, 'task')] });
  await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: bob.id, kind: 'invite', sealed });
  const { shares } = (await (await bob.request('/api/shares')).json()) as {
    shares: IncomingShare[];
  };
  await bob.request(`/api/shares/${shares[0]!.id}/accept`, { method: 'POST' });
  return { ann, bob, cy, list, task };
}

const create = (c: Client, list: string, t: string, expiresAt: string | null = null) =>
  c.json(`/api/spaces/${list}/link`, 'POST', { id: randomUUID(), token: t, sealed, expiresAt });
/** Opening a link, as a browser without an account */
const view = (path: string, init?: RequestInit) => new Client(app).request(path, init);

describe('read-only links', () => {
  it('only the owner makes, changes and deletes one; members see it exists', async () => {
    const { ann, bob, cy, list } = await sharedList();
    const t = token();
    expect((await create(bob, list, t)).status).toBe(403);
    expect((await create(cy, list, t)).status).toBe(404);
    expect((await create(ann, list, t)).status).toBe(204);
    // One per list.
    expect((await create(ann, list, token())).status).toBe(409);
    expect((await bob.json(`/api/spaces/${list}/link`, 'PUT', { sealed })).status).toBe(403);
    expect((await bob.request(`/api/spaces/${list}/link`, { method: 'DELETE' })).status).toBe(403);

    // The owner sees how often it was opened; members only that there's one.
    await view(`/api/view/${t}`);
    const info = async (c: Client) =>
      ((await (await c.request(`/api/spaces/${list}/link`)).json()) as { link: ViewLinkInfo }).link;
    expect(await info(ann)).toMatchObject({ expiresAt: null, opens: 1 });
    expect(await info(bob)).not.toHaveProperty('opens');
    expect((await cy.request(`/api/spaces/${list}/link`)).status).toBe(404);
    expect((await pull(bob)).spaces.find((s) => s.id === list)?.link).toBe(true);

    // A new expiry, a new seal.
    const later = new Date(Date.now() + 86_400_000).toISOString();
    expect((await ann.json(`/api/spaces/${list}/link`, 'PUT', { expiresAt: later })).status).toBe(
      204,
    );
    expect((await info(ann)).expiresAt).toBe(later);
    expect((await ann.request(`/api/spaces/${list}/link`, { method: 'DELETE' })).status).toBe(204);
    expect(await info(ann)).toBeNull();
    expect((await pull(bob)).spaces.find((s) => s.id === list)?.link).toBeUndefined();
    // Gone: a new seal finds nothing.
    expect((await ann.json(`/api/spaces/${list}/link`, 'PUT', { sealed })).status).toBe(404);
  });

  it('keeps only the token’s hash', async () => {
    const { ann, list } = await sharedList();
    const t = token();
    await create(ann, list, t);
    const [row] = await sql<{ token_hash: Buffer }[]>`
      select token_hash from view_links where space_id = ${list}`;
    expect(row!.token_hash.toString('base64url')).not.toBe(t);
    expect(row!.token_hash).toHaveLength(32);
  });

  it('opens the list’s records and files by the token, counting page loads only', async () => {
    const { ann, list, task } = await sharedList();
    const t = token();
    await create(ann, list, t);
    const file = randomUUID();
    const bytes = Uint8Array.from({ length: 500 }, (_, i) => i % 256);
    await ann.request(`/api/spaces/${list}/files/${file}?item=${task}`, {
      method: 'PUT',
      body: bytes as Uint8Array<ArrayBuffer>,
      headers: { 'content-type': 'application/octet-stream' },
    });
    const res = await view(`/api/view/${t}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    const page = (await res.json()) as ViewPage;
    expect(page).toMatchObject({ space: list, sealed, more: false, purged: [] });
    expect(page.records.map((r) => r.id).sort()).toEqual([list, task].sort());
    expect(Buffer.from(page.records[0]!.ciphertext, 'base64')[0]).toBe(3);
    // Later updates, from where it was.
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, randomUUID(), 'new')] });
    const next = (await (
      await view(`/api/view/${t}?since=${page.cursor}&again`)
    ).json()) as ViewPage;
    expect(next.records).toHaveLength(1);
    const got = await view(`/api/view/${t}/files/${file}`);
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes);
    expect((await view(`/api/view/${t}/files/${randomUUID()}`)).status).toBe(404);
    const [row] = await sql<{ opens: number; last_opened_at: Date | null }[]>`
      select opens, last_opened_at from view_links where space_id = ${list}`;
    expect(row!.opens).toBe(1);
    expect(row!.last_opened_at).not.toBeNull();
  });

  it('a file of another list never comes through a link', async () => {
    const { ann, list } = await sharedList();
    const t = token();
    await create(ann, list, t);
    const other = randomUUID();
    const item = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(other, other), rec(other, item)] });
    const file = randomUUID();
    await ann.request(`/api/spaces/${other}/files/${file}?item=${item}`, {
      method: 'PUT',
      body: new Uint8Array(100),
      headers: { 'content-type': 'application/octet-stream' },
    });
    expect((await view(`/api/view/${t}/files/${file}`)).status).toBe(404);
  });

  it('answers the same for an expired, a deleted, an unknown and a malformed link', async () => {
    const { ann, list } = await sharedList();
    const expired = token();
    await create(ann, list, expired);
    await sql`update view_links set expires_at = now() - interval '1 minute'
      where space_id = ${list}`;
    const answers = [];
    const deleted = token();
    const { list: other, ann: owner } = await sharedList();
    await create(owner, other, deleted);
    await owner.request(`/api/spaces/${other}/link`, { method: 'DELETE' });
    for (const path of [
      `/api/view/${expired}`,
      `/api/view/${deleted}`,
      `/api/view/${token()}`,
      `/api/view/short`,
      `/api/view/${expired}/files/${randomUUID()}`,
      `/api/view/${expired}/events`,
    ]) {
      const res = await view(path);
      answers.push({ status: res.status, body: await res.text() });
    }
    expect(new Set(answers.map((a) => JSON.stringify(a)))).toEqual(
      new Set([JSON.stringify({ status: 404, body: '{"error":"not_found"}' })]),
    );
    // An expired link shows nowhere; the owner can make a new one.
    expect((await pull(ann)).spaces.find((s) => s.id === list)?.link).toBeUndefined();
    expect((await create(ann, list, token())).status).toBe(204);
  });

  it('writes nothing by the token', async () => {
    const { ann, list } = await sharedList();
    const t = token();
    await create(ann, list, t);
    for (const method of ['POST', 'PUT', 'DELETE'])
      expect((await view(`/api/view/${t}`, { method })).status).toBe(404);
    // Not a session either.
    const push = await view('/api/sync/push', {
      method: 'POST',
      headers: { authorization: `Bearer ${t}`, 'content-type': 'application/vnd.msgpack' },
      body: new Uint8Array([0x80]),
    });
    expect(push.status).toBe(401);
    const pulled = await view('/api/sync/pull', {
      method: 'POST',
      headers: { authorization: `Bearer ${t}` },
      body: JSON.stringify({ protocol: SYNC_PROTOCOL, cursors: {} }),
    });
    expect(pulled.status).toBe(401);
  });

  it('goes with its list, and when the list is handed on', async () => {
    const { ann, bob, list } = await sharedList();
    const t = token();
    await create(ann, list, t);
    // Handed to Bob: only Ann's devices have the secret, so the link ends.
    expect(
      (
        await ann.json(`/api/spaces/${list}/owner`, 'POST', {
          protocol: SYNC_PROTOCOL,
          to: bob.id,
        })
      ).status,
    ).toBe(204);
    expect((await view(`/api/view/${t}`)).status).toBe(404);
    expect((await sql`select 1 from view_links where space_id = ${list}`).count).toBe(0);

    // Bob's link goes with the list when he deletes it.
    const t2 = token();
    expect((await create(bob, list, t2)).status).toBe(204);
    expect((await view(`/api/view/${t2}`)).status).toBe(200);
    await bob.json('/api/sync/push', 'POST', { records: [], delete_spaces: [list] });
    expect((await view(`/api/view/${t2}`)).status).toBe(404);
    expect((await sql`select 1 from view_links where space_id = ${list}`).count).toBe(0);
  });
});
