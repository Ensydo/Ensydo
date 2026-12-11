import { randomUUID } from 'node:crypto';
import type { PullResponse, PushResponse } from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { cleanUpFiles } from '../src/files';
import { purgeTrash, SERVER_TRASH_DAYS } from '../src/trash';
import { testConfig } from './env';
import { Client, setupApp } from './helpers';

const { app, sql } = setupApp();
const files = testConfig.files!;

async function user() {
  const c = new Client(app);
  await c.login(`user-${randomUUID()}`);
  const me = (await (await c.request('/api/me')).json()) as { id: string };
  return Object.assign(c, { id: me.id });
}

const rec = (space: string, id: string, opts: { trashed?: boolean; base_seq?: number } = {}) => ({
  space_id: space,
  id,
  key_id: `${space}:1`,
  base_seq: opts.base_seq ?? 0,
  ciphertext: Buffer.from([3, ...Buffer.from(randomUUID())]).toString('base64'),
  ...(opts.trashed === undefined ? {} : { trashed: opts.trashed }),
});

async function push(c: Client, records: unknown[], extra: object = {}) {
  const res = await c.json('/api/sync/push', 'POST', { records, ...extra });
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as PushResponse;
}
const pull = async (c: Client, cursors: Record<string, number> = {}) =>
  (await (await c.json('/api/sync/pull', 'POST', { cursors })).json()) as PullResponse;

const trashedAt = async (space: string, id: string) =>
  (
    await sql<{ trashed_at: Date | null }[]>`
      select trashed_at from records where space_id = ${space} and id = ${id}`
  )[0]?.trashed_at;

/** Moves a record's trash mark `days` back, as time passing would. */
const age = (space: string, id: string, days = SERVER_TRASH_DAYS + 1) => sql`
  update records set trashed_at = trashed_at - ${days} * interval '1 day'
  where space_id = ${space} and id = ${id}`;

/** A list of `c`'s with tasks in it, pushed; returns their seqs too. */
async function listWith(c: Client, n: number, trashed = false) {
  const list = randomUUID();
  const tasks = Array.from({ length: n }, () => randomUUID());
  const res = await push(c, [rec(list, list), ...tasks.map((t) => rec(list, t, { trashed }))]);
  const seqs = new Map(res.accepted.map((a) => [a.id, a.seq]));
  return { list, tasks, seqs };
}

describe('the trash mark', () => {
  it('is set by the first trashed push, kept by later ones and cleared by a restore', async () => {
    const ann = await user();
    const { list, tasks, seqs } = await listWith(ann, 1);
    const [task] = tasks as [string];
    expect(await trashedAt(list, task)).toBeNull();

    let res = await push(ann, [rec(list, task, { trashed: true, base_seq: seqs.get(task)! })]);
    const first = await trashedAt(list, task);
    expect(first).toBeInstanceOf(Date);
    // An edit while it's in the trash keeps the time it went there.
    await sql`update records set trashed_at = trashed_at - interval '5 days'
      where space_id = ${list} and id = ${task}`;
    const earlier = await trashedAt(list, task);
    res = await push(ann, [rec(list, task, { trashed: true, base_seq: res.accepted[0]!.seq })]);
    expect(await trashedAt(list, task)).toEqual(earlier);
    // Restored: gone.
    res = await push(ann, [rec(list, task, { trashed: false, base_seq: res.accepted[0]!.seq })]);
    expect(await trashedAt(list, task)).toBeNull();
    // An app from before (no field) clears it too: its record waits for a client's purge.
    res = await push(ann, [rec(list, task, { trashed: true, base_seq: res.accepted[0]!.seq })]);
    expect(await trashedAt(list, task)).toBeInstanceOf(Date);
    await push(ann, [rec(list, task, { base_seq: res.accepted[0]!.seq })]);
    expect(await trashedAt(list, task)).toBeNull();
  });

  it('is set on a record that comes to the server already trashed, and goes with a purge', async () => {
    const ann = await user();
    const { list, tasks } = await listWith(ann, 1, true);
    const [task] = tasks as [string];
    expect(await trashedAt(list, task)).toBeInstanceOf(Date);
    await push(ann, [], { purges: [{ space_id: list, id: task }] });
    expect(await trashedAt(list, task)).toBeNull();
  });
});

describe('the trash mark on the way back', () => {
  it('comes with pulled records and conflicts, and the pull says the server keeps marks', async () => {
    const ann = await user();
    const { list, tasks, seqs } = await listWith(ann, 1, true);
    const [task] = tasks as [string];
    const page = await pull(ann);
    expect(page.trash).toBe(true);
    expect(page.records.find((r) => r.id === task)?.trashed).toBe(true);
    expect(page.records.find((r) => r.id === list)?.trashed).toBeUndefined();
    // A stale write comes back as a conflict, with the mark.
    const stale = await push(ann, [rec(list, task, { base_seq: seqs.get(task)! - 1 })]);
    expect(stale.conflicts.map((c) => [c.id, c.trashed])).toEqual([[task, true]]);
  });

  it("an editor can't mark a list's own record: deleting a list is its owner's", async () => {
    const [ann, bob] = [await user(), await user()];
    const { list } = await listWith(ann, 0);
    await sql`insert into space_members (space_id, user_id, role) values (${list}, ${bob.id}, 'editor')`;
    const seq = (await pull(bob)).records.find((r) => r.id === list)!.seq;
    let res = await push(bob, [rec(list, list, { trashed: true, base_seq: seq })]);
    expect(await trashedAt(list, list)).toBeNull();
    // The owner's mark stays when the editor writes the record, trashed or not; a restore clears it.
    res = await push(ann, [rec(list, list, { trashed: true, base_seq: res.accepted[0]!.seq })]);
    const owners = await trashedAt(list, list);
    expect(owners).toBeInstanceOf(Date);
    res = await push(bob, [rec(list, list, { trashed: true, base_seq: res.accepted[0]!.seq })]);
    expect(await trashedAt(list, list)).toEqual(owners);
    await push(bob, [rec(list, list, { trashed: false, base_seq: res.accepted[0]!.seq })]);
    expect(await trashedAt(list, list)).toBeNull();
  });
});

describe('the trash purge', () => {
  it('tombstones records trashed past the days, with new seqs other devices pull', async () => {
    const ann = await user();
    const { list, tasks } = await listWith(ann, 3, true);
    const [old, recent, restored] = tasks as [string, string, string];
    await age(list, old);
    await age(list, restored);
    // Restored meanwhile: not trashed any more, whatever its mark said before.
    const before = await pull(ann);
    const restoredSeq = before.records.find((r) => r.id === restored)!.seq;
    await push(ann, [rec(list, restored, { trashed: false, base_seq: restoredSeq })]);
    // Within the days (one short of them): stays.
    await age(list, recent, SERVER_TRASH_DAYS - 1);
    const cursors = (await pull(ann)).cursors;

    await purgeTrash(sql);
    const after = await pull(ann, cursors);
    expect(after.purged.map((p) => p.id)).toEqual([old]);
    expect(after.purged[0]!.seq).toBeGreaterThan(cursors[list]!);
    const all = await pull(ann);
    expect(all.records.map((r) => r.id).sort()).toEqual([list, recent, restored].sort());
    // A second run finds nothing left.
    await purgeTrash(sql);
    expect((await pull(ann, after.cursors)).purged).toEqual([]);
  });

  it('deletes a list whose own record is trashed, with its records and members', async () => {
    const ann = await user();
    const { list } = await listWith(ann, 2);
    const listSeq = (await pull(ann)).records.find((r) => r.id === list)!.seq;
    await push(ann, [rec(list, list, { trashed: true, base_seq: listSeq })]);
    await age(list, list);

    await purgeTrash(sql);
    const [row] = await sql<{ deleted: boolean; members: number; records: number }[]>`
      select s.deleted_at is not null as deleted,
        (select count(*)::int from space_members where space_id = s.id) as members,
        (select count(*)::int from records where space_id = s.id) as records
      from spaces s where s.id = ${list}`;
    expect(row).toEqual({ deleted: true, members: 0, records: 0 });
    expect((await pull(ann)).spaces.map((s) => s.id)).not.toContain(list);
  });

  it("leaves a list whose restore came first, and a trashed task's list stays", async () => {
    const ann = await user();
    const { list, tasks } = await listWith(ann, 1);
    const seqs = new Map((await pull(ann)).records.map((r) => [r.id, r.seq]));
    // The list went into the trash and came back out: its mark is gone.
    const res = await push(ann, [rec(list, list, { trashed: true, base_seq: seqs.get(list)! })]);
    await age(list, list);
    await push(ann, [rec(list, list, { trashed: false, base_seq: res.accepted[0]!.seq })]);
    // One task trashed long ago: only that one goes.
    await push(ann, [rec(list, tasks[0]!, { trashed: true, base_seq: seqs.get(tasks[0]!)! })]);
    await age(list, tasks[0]!);
    await purgeTrash(sql);
    const now = await pull(ann);
    expect(now.spaces.map((s) => s.id)).toContain(list);
    expect(now.records.map((r) => r.id)).toEqual([list]);
  });

  it('an offline restore of something purged meanwhile gets `purged` back, as after an app purge', async () => {
    const ann = await user();
    const { list, tasks, seqs } = await listWith(ann, 1, true);
    const [task] = tasks as [string];
    await age(list, task);
    await purgeTrash(sql);
    // The device that restored it offline pushes its restore on top of the version it had.
    const res = await push(ann, [rec(list, task, { trashed: false, base_seq: seqs.get(task)! })]);
    expect(res.accepted).toEqual([]);
    expect(res.purged.map((p) => p.id)).toEqual([task]);
    // A whole list purged: its records' pushes come back in deleted_spaces.
    const other = await listWith(ann, 1);
    const listSeq = (await pull(ann)).records.find((r) => r.id === other.list)!.seq;
    await push(ann, [rec(other.list, other.list, { trashed: true, base_seq: listSeq })]);
    await age(other.list, other.list);
    await purgeTrash(sql);
    const back = await push(ann, [
      rec(other.list, other.tasks[0]!, { base_seq: other.seqs.get(other.tasks[0]!)! }),
    ]);
    expect(back.deleted_spaces).toEqual([other.list]);
  });

  it('works in batches, each seq once, and the space counts on from the last', async () => {
    const ann = await user();
    const { list, tasks } = await listWith(ann, 5, true);
    for (const t of tasks) await age(list, t);
    const cursors = (await pull(ann)).cursors;
    expect(await purgeTrash(sql, new Date(), 2)).toMatchObject({ records: 5 });
    const after = await pull(ann, cursors);
    const seqs = after.purged.map((p) => p.seq);
    expect(after.purged.map((p) => p.id).sort()).toEqual([...tasks].sort());
    expect(new Set(seqs).size).toBe(5);
    expect(Math.min(...seqs)).toBe(cursors[list]! + 1);
    // The next write in the space comes after them.
    const next = await push(ann, [rec(list, randomUUID())]);
    expect(next.accepted[0]!.seq).toBe(Math.max(...seqs) + 1);
  });

  it("deletes a purged task's files with the next file cleanup", async () => {
    const ann = await user();
    const { list, tasks } = await listWith(ann, 1, true);
    const [task] = tasks as [string];
    const file = randomUUID();
    const put = await ann.request(`/api/spaces/${list}/files/${file}?item=${task}`, {
      method: 'PUT',
      body: new Uint8Array([1, 2, 3]),
      headers: { 'content-type': 'application/octet-stream' },
    });
    expect(put.status).toBe(204);
    await age(list, task);
    await purgeTrash(sql);
    await cleanUpFiles(sql, files, 0);
    expect((await ann.request(`/api/spaces/${list}/files/${file}`)).status).toBe(404);
  });
});
