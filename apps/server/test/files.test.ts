import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { cleanUpFiles } from '../src/files';
import { testConfig } from './env';
import { Client, setupApp, type TestApp } from './helpers';

const { app, sql } = setupApp();
const files = testConfig.files!;

async function user(on: TestApp = app) {
  const c = new Client(on);
  await c.login(`user-${randomUUID()}`);
  const me = (await (await c.request('/api/me')).json()) as { id: string };
  return Object.assign(c, { id: me.id });
}

const rec = (space: string, id: string) => ({
  space_id: space,
  id,
  key_id: `${space}:1`,
  base_seq: 0,
  ciphertext: Buffer.from([3, ...Buffer.from('opaque')]).toString('base64'),
});

const put = (c: Client, space: string, id: string, item: string, body: Uint8Array) =>
  c.request(`/api/spaces/${space}/files/${id}?item=${item}`, {
    method: 'PUT',
    body: body as Uint8Array<ArrayBuffer>,
    headers: { 'content-type': 'application/octet-stream' },
  });

describe('attachments', () => {
  it('stores, serves, copies and deletes encrypted files for members only', async () => {
    const [ann, bob] = [await user(), await user()];
    const list = randomUUID();
    const item = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list), rec(list, item)] });
    const file = randomUUID();
    const bytes = Uint8Array.from({ length: 1000 }, (_, i) => i % 256);

    expect((await put(ann, list, file, item, bytes)).status).toBe(204);
    expect((await put(ann, list, file, item, bytes)).status).toBe(409);
    const got = await ann.request(`/api/spaces/${list}/files/${file}`);
    expect(got.status).toBe(200);
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes);
    // Its own cache rule, not the API's no-store: an encrypted file never changes.
    expect(got.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    // Not Bob's list: he can neither read nor add.
    expect((await bob.request(`/api/spaces/${list}/files/${file}`)).status).toBe(404);
    expect((await put(bob, list, randomUUID(), item, bytes)).status).toBe(403);
    // Paths are IDs only.
    expect((await ann.request(`/api/spaces/${list}/files/..%2F..%2Fetc`)).status).toBe(400);

    // Me shows the limits and what's used.
    const me = (await (await ann.request('/api/me')).json()) as { files: { usedBytes: number } };
    expect(me.files.usedBytes).toBe(1000);

    // Moving the task to another list copies the file there.
    const other = randomUUID();
    const moved = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(other, other), rec(other, moved)] });
    const copy = await ann.json(`/api/spaces/${other}/files/${file}/copy`, 'POST', {
      from: list,
      item: moved,
    });
    expect(copy.status).toBe(204);
    const copied = await ann.request(`/api/spaces/${other}/files/${file}`);
    expect(new Uint8Array(await copied.arrayBuffer())).toEqual(bytes);

    expect(
      (await ann.request(`/api/spaces/${list}/files/${file}`, { method: 'DELETE' })).status,
    ).toBe(204);
    expect((await ann.request(`/api/spaces/${list}/files/${file}`)).status).toBe(404);
  });

  it('tells which files it has no record of, in lists the user may add files to', async () => {
    const [ann, bob] = [await user(), await user()];
    const list = randomUUID();
    const item = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list), rec(list, item)] });
    const [stored, lost] = [randomUUID(), randomUUID()];
    expect((await put(ann, list, stored, item, new Uint8Array(10))).status).toBe(204);
    const asked = {
      files: [
        { space: list, id: stored },
        { space: list, id: lost },
      ],
    };

    const res = await ann.json('/api/files/missing', 'POST', asked);
    expect(await res.json()).toEqual({ missing: [{ space: list, id: lost }] });
    // Not Bob's list: he learns nothing about it.
    expect(await (await bob.json('/api/files/missing', 'POST', asked)).json()).toEqual({
      missing: [],
    });
    const many = { files: Array.from({ length: 501 }, () => ({ space: list, id: lost })) };
    expect((await ann.json('/api/files/missing', 'POST', many)).status).toBe(400);
  });

  it('refuses files over the size limit and the quota', async () => {
    const ann = await user();
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    const big = new Uint8Array(files.maxFileBytes + 1024);
    const res = await put(ann, list, randomUUID(), list, big);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'too_large' });
    const mb = new Uint8Array(files.maxFileBytes);
    for (let i = 0; i < 3; i++)
      expect((await put(ann, list, randomUUID(), list, mb)).status).toBe(204);
    const over = await put(ann, list, randomUUID(), list, mb);
    expect(over.status).toBe(413);
    expect(await over.json()).toEqual({ error: 'quota' });
  });

  it('cleans up files whose task was purged or never arrived', async () => {
    const ann = await user();
    const list = randomUUID();
    const kept = randomUUID();
    const purged = randomUUID();
    await ann.json('/api/sync/push', 'POST', {
      records: [rec(list, list), rec(list, kept), rec(list, purged)],
    });
    const ids = { kept: randomUUID(), purged: randomUUID(), never: randomUUID() };
    const one = new Uint8Array(10);
    await put(ann, list, ids.kept, kept, one);
    await put(ann, list, ids.purged, purged, one);
    await put(ann, list, ids.never, randomUUID(), one);
    await ann.json('/api/sync/push', 'POST', {
      records: [],
      purges: [{ space_id: list, id: purged }],
    });
    // Within the grace period nothing goes; afterwards only the files without a task.
    await cleanUpFiles(sql, files);
    expect((await ann.request(`/api/spaces/${list}/files/${ids.purged}`)).status).toBe(200);
    await cleanUpFiles(sql, files, 0);
    expect((await ann.request(`/api/spaces/${list}/files/${ids.kept}`)).status).toBe(200);
    expect((await ann.request(`/api/spaces/${list}/files/${ids.purged}`)).status).toBe(404);
    expect((await ann.request(`/api/spaces/${list}/files/${ids.never}`)).status).toBe(404);
  });

  // Audit 06-01: a duplicate's files are copies under their own IDs, so deleting the original
  // (or its attachment) leaves the duplicate's.
  it('copies a file under a new ID for a duplicate in the same list', async () => {
    const ann = await user();
    const list = randomUUID();
    const [original, duplicate] = [randomUUID(), randomUUID()];
    await ann.json('/api/sync/push', 'POST', {
      records: [rec(list, list), rec(list, original), rec(list, duplicate)],
    });
    const [file, copied] = [randomUUID(), randomUUID()];
    const bytes = Uint8Array.from({ length: 100 }, (_, i) => i);
    expect((await put(ann, list, file, original, bytes)).status).toBe(204);
    const copy = await ann.json(`/api/spaces/${list}/files/${copied}/copy`, 'POST', {
      from: list,
      item: duplicate,
      source: file,
    });
    expect(copy.status).toBe(204);
    // Its own row, for its own item, counted in the quota.
    const me = (await (await ann.request('/api/me')).json()) as { files: { usedBytes: number } };
    expect(me.files.usedBytes).toBe(200);

    // The original is purged: the duplicate's file stays.
    await ann.json('/api/sync/push', 'POST', {
      records: [],
      purges: [{ space_id: list, id: original }],
    });
    await cleanUpFiles(sql, files, 0);
    expect((await ann.request(`/api/spaces/${list}/files/${file}`)).status).toBe(404);
    const got = await ann.request(`/api/spaces/${list}/files/${copied}`);
    expect(got.status).toBe(200);
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes);

    // A source that isn't there is a 404, as an older server answers any new ID (core falls back).
    const lost = await ann.json(`/api/spaces/${list}/files/${randomUUID()}/copy`, 'POST', {
      from: list,
      item: duplicate,
      source: randomUUID(),
    });
    expect(lost.status).toBe(404);
  });

  // Audit 06-02: a task moved to another list and back (Undo) is copied back onto its old row,
  // whose item the first move purged. The row must follow the copy, or the cleanup deletes it.
  it('keeps the file of a task moved to another list and back', async () => {
    const ann = await user();
    const [a, b] = [randomUUID(), randomUUID()];
    const [first, there, back] = [randomUUID(), randomUUID(), randomUUID()];
    await ann.json('/api/sync/push', 'POST', {
      records: [rec(a, a), rec(a, first), rec(b, b), rec(b, there)],
    });
    const file = randomUUID();
    expect((await put(ann, a, file, first, new Uint8Array(10))).status).toBe(204);
    // Attached more than a day ago.
    await sql`update files set created_at = now() - interval '48 hours'
      where space_id = ${a} and id = ${file}`;
    const copy = (to: string, from: string, item: string) =>
      ann.json(`/api/spaces/${to}/files/${file}/copy`, 'POST', { from, item });
    expect((await copy(b, a, there)).status).toBe(204);
    await ann.json('/api/sync/push', 'POST', { records: [], purges: [{ space_id: a, id: first }] });
    // Moved back: the copy's record isn't pushed yet when the cleanup runs.
    expect((await copy(a, b, back)).status).toBe(204);
    await ann.json('/api/sync/push', 'POST', { records: [], purges: [{ space_id: b, id: there }] });
    await cleanUpFiles(sql, files);
    expect((await ann.request(`/api/spaces/${a}/files/${file}`)).status).toBe(200);
    await ann.json('/api/sync/push', 'POST', { records: [rec(a, back)] });
    await cleanUpFiles(sql, files, 0);
    expect((await ann.request(`/api/spaces/${a}/files/${file}`)).status).toBe(200);

    // A row whose item is still there stays with it (an older app's duplicate changes nothing).
    const other = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(a, other)] });
    expect((await copy(a, a, other)).status).toBe(204);
    const [row] = await sql<{ item_id: string }[]>`
      select item_id from files where space_id = ${a} and id = ${file}`;
    expect(row!.item_id).toBe(back);
  });

  // Review of 06-02: an Undo within a second of the move copies the file back before the
  // first record's purge reaches the server, so that record is still live then.
  it('keeps the file of a task moved back before the first move was purged', async () => {
    const ann = await user();
    const [a, b] = [randomUUID(), randomUUID()];
    const [first, there, back] = [randomUUID(), randomUUID(), randomUUID()];
    await ann.json('/api/sync/push', 'POST', {
      records: [rec(a, a), rec(a, first), rec(b, b), rec(b, there)],
    });
    const file = randomUUID();
    expect((await put(ann, a, file, first, new Uint8Array(10))).status).toBe(204);
    await sql`update files set created_at = now() - interval '48 hours'
      where space_id = ${a} and id = ${file}`;
    const copy = (to: string, from: string, item: string) =>
      ann.json(`/api/spaces/${to}/files/${file}/copy`, 'POST', { from, item });
    expect((await copy(b, a, there)).status).toBe(204);
    expect((await copy(a, b, back)).status).toBe(204);
    await ann.json('/api/sync/push', 'POST', {
      records: [rec(a, back)],
      purges: [
        { space_id: a, id: first },
        { space_id: b, id: there },
      ],
    });
    await cleanUpFiles(sql, files, 0);
    expect((await ann.request(`/api/spaces/${a}/files/${file}`)).status).toBe(200);

    // A copy from another list under another file's ID doesn't take a live task's row.
    const [c, cItem, cFile] = [randomUUID(), randomUUID(), randomUUID()];
    await ann.json('/api/sync/push', 'POST', { records: [rec(c, c), rec(c, cItem)] });
    expect((await put(ann, c, cFile, cItem, new Uint8Array(10))).status).toBe(204);
    const stranger = randomUUID();
    const res = await ann.json(`/api/spaces/${a}/files/${file}/copy`, 'POST', {
      from: c,
      item: stranger,
      source: cFile,
    });
    expect(res.status).toBe(204);
    const [row] = await sql<{ item_id: string }[]>`
      select item_id from files where space_id = ${a} and id = ${file}`;
    expect(row!.item_id).toBe(back);
  });

  it('keeps the winner of two uploads of one file', async () => {
    const ann = await user();
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    const file = randomUUID();
    const [a, b] = [new Uint8Array(500).fill(1), new Uint8Array(500).fill(2)];
    const codes = (
      await Promise.all([put(ann, list, file, list, a), put(ann, list, file, list, b)])
    )
      .map((r) => r.status)
      .sort();
    expect(codes).toEqual([204, 409]);
    const stored = new Uint8Array(
      await (await ann.request(`/api/spaces/${list}/files/${file}`)).arrayBuffer(),
    );
    expect(stored.length).toBe(500);
    expect(new Set(stored).size).toBe(1);
    // No temporary files are left behind.
    expect(await readdir(join(files.dir, list))).toEqual([file]);
  });

  it('checks the quota of copies under the user lock', async () => {
    const ann = await user();
    const [from, to] = [randomUUID(), randomUUID()];
    await ann.json('/api/sync/push', 'POST', { records: [rec(from, from), rec(to, to)] });
    const mb = new Uint8Array(files.maxFileBytes);
    // Two of the three megabytes are used: each copy alone fits, both together don't.
    const [f1, f2] = [randomUUID(), randomUUID()];
    expect((await put(ann, from, f1, from, mb)).status).toBe(204);
    expect((await put(ann, from, f2, from, mb)).status).toBe(204);
    const copy = (id: string) =>
      ann.json(`/api/spaces/${to}/files/${id}/copy`, 'POST', { from, item: to });
    const codes = (await Promise.all([copy(f1), copy(f2)])).map((r) => r.status).sort();
    expect(codes).toEqual([204, 413]);
    const left = await readdir(join(files.dir, to));
    expect(left).toHaveLength(1);
    expect(left[0]).not.toMatch(/partial/);
    // Copying again is a no-op, even over the quota.
    const done = left[0]!;
    expect((await copy(done)).status).toBe(204);
  });

  // 02#2 of the deep review: the row came first, so a failed write left a row without a
  // file (404 for everyone, 409 for every retry, not missing for a restore).
  it.skipIf(files.s3)(
    'records a file only once it is stored, so a failed write can be tried again',
    async () => {
      const ann = await user();
      const list = randomUUID();
      await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
      const file = randomUUID();
      // The store fails (a full disk, the bucket down): here a directory where the file goes.
      const target = join(files.dir, list, file);
      await mkdir(join(target, 'in-the-way'), { recursive: true });
      expect((await put(ann, list, file, list, new Uint8Array(10))).status).toBe(500);
      const asked = { files: [{ space: list, id: file }] };
      expect(await (await ann.json('/api/files/missing', 'POST', asked)).json()).toEqual({
        missing: [{ space: list, id: file }],
      });
      const me = (await (await ann.request('/api/me')).json()) as { files: { usedBytes: number } };
      expect(me.files.usedBytes).toBe(0);
      await rm(target, { recursive: true });
      expect((await put(ann, list, file, list, new Uint8Array(10))).status).toBe(204);
      expect((await ann.request(`/api/spaces/${list}/files/${file}`)).status).toBe(200);
    },
  );

  // 02#3 and 01#8 of the deep review: an upload made its list before any check, so refused
  // uploads made lists too, and uploads made lists past the limit.
  it('makes a list for a file only with its row, and within the lists limit', async () => {
    const strict = createApp({
      config: { ...testConfig, files: { ...files, quotaBytes: 100 }, limits: { lists: 2 } },
      sql,
    });
    const ann = await user(strict);
    const owned = async () =>
      (
        await sql<{ n: number }[]>`
          select count(*)::int as n from space_members m join spaces s on s.id = m.space_id
          where m.user_id = ${ann.id} and m.role = 'owner' and s.kind = 'list'`
      )[0]!.n;
    const upload = async (size: number) => {
      const [space, id] = [randomUUID(), randomUUID()];
      return { space, id, res: await put(ann, space, id, randomUUID(), new Uint8Array(size)) };
    };
    const stored = (space: string) => readdir(join(files.dir, space)).catch(() => []);
    // Over the quota: refused, and no list is made for it.
    for (let i = 0; i < 3; i++) expect((await upload(1000)).res.status).toBe(413);
    expect(await owned()).toBe(0);
    // Files that fit make their lists, as many as one may own.
    const first = await upload(10);
    expect(first.res.status).toBe(204);
    expect((await upload(10)).res.status).toBe(204);
    const third = await upload(10);
    expect(third.res.status).toBe(413);
    expect(await third.res.json()).toEqual({ error: 'too_many_lists' });
    expect(await stored(third.space)).toEqual([]);
    // So does a copy into a list the server doesn't know yet.
    const to = randomUUID();
    const copy = await ann.json(`/api/spaces/${to}/files/${first.id}/copy`, 'POST', {
      from: first.space,
      item: randomUUID(),
    });
    expect(copy.status).toBe(413);
    expect(await copy.json()).toEqual({ error: 'too_many_lists' });
    expect(await stored(to)).toEqual([]);
    expect(await owned()).toBe(2);
  });
});
