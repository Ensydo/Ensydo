/**
 * Attachments (black box): storing, serving, copying and deleting encrypted files, the size limit
 * and the quota. From the in-process files.test.ts. The quota tests want a server whose quota is
 * three times its file limit (the stack's MAX_FILE_MB=1, QUOTA_MB=3).
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Client } from './client';
import { rec as record, user } from './spaces';

const rec = (space: string, id: string) => record(space, id);

/** The server's attachment limits, as the apps read them */
async function limits(c: Client) {
  const { files } = await c.get<{
    files: { maxFileBytes: number; quotaBytes: number; usedBytes: number };
  }>('/api/me');
  expect(files.quotaBytes).toBe(3 * files.maxFileBytes);
  return files;
}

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
    // Never opened as a page of ours, whatever is in it.
    expect(got.headers.get('content-type')).toBe('application/octet-stream');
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
    const big = new Uint8Array((await limits(ann)).maxFileBytes + 1024);
    const res = await ann.upload(
      `/api/spaces/${list}/files/${randomUUID()}?item=${list}`,
      'PUT',
      big,
    );
    expect(res).toEqual({ status: 413, json: { error: 'too_large' } });
    const mb = new Uint8Array((await limits(ann)).maxFileBytes);
    for (let i = 0; i < 3; i++)
      expect((await put(ann, list, randomUUID(), list, mb)).status).toBe(204);
    const over = await ann.upload(
      `/api/spaces/${list}/files/${randomUUID()}?item=${list}`,
      'PUT',
      mb,
    );
    expect(over).toEqual({ status: 413, json: { error: 'quota' } });
  });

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
  });

  it('checks the quota of copies under the user lock', async () => {
    const ann = await user();
    const [from, to] = [randomUUID(), randomUUID()];
    await ann.json('/api/sync/push', 'POST', { records: [rec(from, from), rec(to, to)] });
    const mb = new Uint8Array((await limits(ann)).maxFileBytes);
    // Two thirds of the quota are used: each copy alone fits, both together don't.
    const [f1, f2] = [randomUUID(), randomUUID()];
    expect((await put(ann, from, f1, from, mb)).status).toBe(204);
    expect((await put(ann, from, f2, from, mb)).status).toBe(204);
    const copy = (id: string) =>
      ann.json(`/api/spaces/${to}/files/${id}/copy`, 'POST', { from, item: to });
    const codes = (await Promise.all([copy(f1), copy(f2)])).map((r) => r.status).sort();
    expect(codes).toEqual([204, 413]);
    // The one copied: copying it again is a no-op, even over the quota.
    const asked = { files: [f1, f2].map((id) => ({ space: to, id })) };
    const { missing } = (await (await ann.json('/api/files/missing', 'POST', asked)).json()) as {
      missing: { id: string }[];
    };
    expect(missing).toHaveLength(1);
    const done = [f1, f2].find((f) => f !== missing[0]!.id)!;
    expect((await copy(done)).status).toBe(204);
  });
});
