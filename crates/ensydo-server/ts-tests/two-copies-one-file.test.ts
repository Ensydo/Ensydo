// Reproduction, red on purpose: two copies of a task share one file on the server.
import { randomUUID } from 'node:crypto';
import {
  addAttachment,
  createComment,
  createItem,
  createList,
  deleteItem,
  descendantIds,
  duplicateItem,
  fetchTransport,
  generateKey,
  MemoryStorage,
  moveItem,
  orderBetween,
  purgeItems,
  purgeList,
  readAttachment,
  restoreFiles,
  SyncEngine,
  takeBackCopy,
  updateItem,
  type CommentPayload,
  type ItemPayload,
  type Transport,
} from '@ensydo/kernel';
import { HttpError } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { restoreItem, trashTree, updateList } from '@ensydo/kernel';
import { Client, numericSql } from './client';
import { serverCli, setupServer } from './server';

const { app, runJobs } = setupServer();
const sql = numericSql();

interface Device {
  engine: SyncEngine;
  storage: MemoryStorage;
  setOnline(online: boolean): void;
}

async function device(
  client: Client,
  userId: string,
  masterKey: Uint8Array,
  clock?: () => number,
): Promise<Device> {
  let online = true;
  const http = fetchTransport('/api', async (url, init) => {
    if (!online) throw new Error('offline');
    return client.request(url, init);
  });
  const transport: Transport = {
    pull: (s, e) => http.pull(s, e),
    push: (r) => http.push(r),
    files: http.files,
  };
  const storage = new MemoryStorage();
  // Activity history goes out at once, so both devices hold the same records after a sync.
  const engine = await SyncEngine.create({
    storage,
    transport,
    userId,
    masterKey,
    clock,
    historyHoldMs: 0,
  });
  return { engine, storage, setOnline: (o) => (online = o) };
}

/** Two devices of the same new user, sharing the unlocked master key. */
async function twoDevices(clockA?: () => number, clockB?: () => number) {
  const name = `user-${randomUUID()}`;
  const ca = new Client(app);
  const cb = new Client(app);
  await ca.login(name);
  await cb.login(name);
  const { id: userId } = (await (await ca.request('/api/me')).json()) as { id: string };
  const mk = await generateKey();
  return {
    a: await device(ca, userId, mk, clockA),
    b: await device(cb, userId, mk, clockB),
    userId,
    /** One more device of the same user, starting empty */
    another: async () => {
      const c = new Client(app);
      await c.login(name);
      return device(c, userId, mk);
    },
  };
}

async function items(d: Device): Promise<Record<string, ItemPayload['fields']>> {
  const out: Record<string, ItemPayload['fields']> = {};
  for (const r of await d.storage.all())
    if (r.payload?.type === 'item') out[r.id] = r.payload.fields;
  return out;
}

async function snapshot(d: Device) {
  return Object.fromEntries((await d.storage.all()).map((r) => [r.id, r.payload]));
}

const GONE = '2026-12-15T09:00:00.000Z';
const settle = async (...ds: Device[]) => {
  for (let i = 0; i < 5; i++)
    for (const d of ds) {
      await d.engine.sync();
    }
};
const bytes = (s: string) => new TextEncoder().encode(s);

/** Everything of a copy on a device: fields of the task, its subtasks and comments, and each file as the server gives it */
async function wholeOf(d: Device, id: string) {
  const all = await d.storage.all();
  const kids = all.filter(
    (r) => r.payload?.type === 'item' && (r.payload as ItemPayload).fields.parent === id,
  );
  const ids = [id, ...kids.map((k) => k.id)];
  const comments = all.filter(
    (r) => r.payload?.type === 'comment' && ids.includes((r.payload as CommentPayload).fields.item),
  );
  const recs = [all.find((r) => r.id === id), ...kids, ...comments];
  const files: string[] = [];
  for (const r of recs)
    for (const [f, e] of Object.entries((r?.payload as any)?.fields.attachments ?? {}) as [
      string,
      any,
    ][]) {
      const got = await readAttachment(d.engine, r!.spaceId, f, e.fields.key).then(
        (x) => new TextDecoder().decode(x),
        (x) => `GONE (${x.status ?? x})`,
      );
      files.push(`${e.fields.name}: ${got}`);
    }
  const show = (r: any) =>
    r && {
      id: r.id,
      type: r.payload.type,
      title: r.payload.fields.title,
      body: r.payload.fields.body,
      description: r.payload.fields.description,
      checklist: r.payload.fields.checklist,
      trashed: !!r.payload.fields.deletedAt,
    };
  return {
    records: recs.map(show).sort((x: any, y: any) => ((x?.id ?? '') < (y?.id ?? '') ? -1 : 1)),
    files: files.sort(),
  };
}

const cleanup = async (a: Device, inbox: string) => {
  const other = await createItem(a.engine, inbox, { title: 'other', order: 'a1' });
  const gone = await addAttachment(a.engine, other, { name: 'x', type: '', data: bytes('x') });
  await a.engine.sync();
  await purgeItems(a.engine, [other]);
  await a.engine.sync();
  await sql`update files set created_at = now() - interval '25 hours' where space_id = ${inbox}`;
  await runJobs(
    async () =>
      (await sql`select 1 from files where space_id = ${inbox} and id = ${gone}`).length === 0,
  );
};

describe('moved or restored on two devices before they heard of each other', () => {
  for (const how of ['move', 'restore'])
    for (const which of ['counted', 'other'])
      it(`${how}, ${which} deleted for good`, async () => {
        const { a, b, another } = await twoDevices();
        const inbox = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
        const list = await createList(a.engine, { name: 'Trip', order: 'a1' });
        const task = await createItem(a.engine, list, {
          title: 'Pack',
          order: 'a0',
          description: 'two bags',
        });
        await a.engine.sync();
        await addAttachment(a.engine, task, { name: 't.txt', type: '', data: bytes('task file') });
        if (how === 'restore') {
          await updateItem(a.engine, task, { deletedAt: GONE });
          await updateList(a.engine, list, { deletedAt: GONE });
        }
        await settle(a, b);
        for (const d of [b, a])
          how === 'move'
            ? await moveItem(d.engine, task, inbox)
            : await restoreItem(d.engine, task);
        await settle(a, b);
        const packs = Object.entries(await items(a))
          .filter(([, f]) => f.title === 'Pack')
          .map(([id]) => id);
        const rows = await sql`select id, item_id from files where space_id = ${inbox}`;
        const owner = packs.find((p) => rows.some((r) => r.item_id === p))!;
        const gone = which === 'counted' ? owner : packs.find((p) => p !== owner)!;
        const stays = packs.find((p) => p !== gone)!;
        await purgeItems(a.engine, [gone]);
        await settle(a, b);
        const before = await wholeOf(b, stays);
        await cleanup(a, inbox);
        const c = await another();
        await settle(a, b, c);
        const now = await Promise.all([a, b, c].map((d) => wholeOf(d, stays)));
        console.log(
          'PAIR',
          how,
          which,
          'copies',
          packs.length,
          'rows',
          rows.length,
          'before',
          before.files,
          'after',
          now.map((n) => n.files.join()).join(' / '),
          'text same',
          now.every((n) => JSON.stringify(n.records) === JSON.stringify(before.records)),
        );
        expect(now[1]!.files).toEqual(before.files);
      });
});
