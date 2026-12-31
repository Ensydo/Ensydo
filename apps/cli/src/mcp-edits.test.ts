import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  createComment,
  createItem,
  createList,
  editComment,
  generateKey,
  MemoryStorage,
  shortId as base62,
  SyncEngine,
  updateItem,
  type ItemFields,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '@ensydo/test-support/fake-server';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Opened } from './session';

// The AI app's edits against a real engine, with the user's phone changing the same task.
let cli: SyncEngine;
let phone: SyncEngine;
let task: string;
let comment: string;

vi.mock('./session', async (original) => ({
  ...(await original<typeof import('./session')>()),
  withEngine: async (_: unknown, fn: (o: Opened) => Promise<unknown>) => {
    await cli.sync();
    const session = { server: 'https://example.com', userId: FAKE_USER_ID, email: 'a@example.com' };
    await fn({ engine: cli, session, storage: cli.storage } as unknown as Opened);
    await cli.sync();
  },
}));

beforeEach(async () => {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const device = () =>
    SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId: FAKE_USER_ID,
      masterKey,
    });
  cli = await device();
  phone = await device();
  const list = await createList(phone, { name: 'Home', order: 'a' });
  task = await createItem(phone, list, {
    title: 'Trip',
    order: 'a',
    body: 'Tent\nStove\nMap',
    tags: ['Summer', 'family'],
  });
  comment = await createComment(phone, task, { body: 'Bus\nTrain\nBoat', author: FAKE_USER_ID });
  await phone.sync();
});

async function app() {
  const { createMcpServer } = await import('./mcp');
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcpServer({ home: '/nowhere', fetch }).connect(a);
  const c = new Client({ name: 'test', version: '1.0.0' });
  await c.connect(b);
  return async (name: string, args: Record<string, unknown>) => {
    const r = await c.callTool({ name, arguments: { id: base62(task), ...args } });
    const text = (r.content as { text: string }[]).map((x) => x.text).join('\n');
    expect(r.isError, text).toBeFalsy();
    return text;
  };
}

/** The task's (or comment's) fields as the phone has them after a sync */
async function onPhone(id = task) {
  await phone.sync();
  return ((await phone.storage.get(id))!.payload as { fields: ItemFields }).fields;
}

test('a description edited by the AI app keeps what came into it since it was read', async () => {
  const call = await app();
  await call('show_task', {});
  await updateItem(phone, task, { body: 'Tent\nStove\nMap\nLamp' });
  await phone.sync();
  const text = await call('edit_task', { body: 'Big tent\nStove\nMap', priority: 'high' });
  expect(text).toContain('Lamp');
  expect(await onPhone()).toMatchObject({ body: 'Big tent\nStove\nMap\nLamp', priority: 3 });
  // Read again with the answer: now a line it leaves out goes.
  await call('edit_task', { body: 'Big tent\nStove' });
  expect((await onPhone()).body).toBe('Big tent\nStove');
});

test('what the AI app appended is its own text: its next edit can change it or take it out', async () => {
  const call = await app();
  await call('show_task', {});
  await updateItem(phone, task, { body: 'Tent\nStove\nMap\nLamp' });
  await phone.sync();
  // (The answer shows the line that came in meanwhile, too.)
  expect(await call('edit_task', { append: 'Step 1 running' })).toContain('Lamp');
  await updateItem(phone, task, {
    title: 'Big trip',
    body: 'Rope\nTent\nStove\nMap\nLamp\n\nStep 1 running',
  });
  await phone.sync();
  await call('edit_task', { body: 'Tent\nStove\nMap\nLamp\n\nStep 1 done' });
  expect((await onPhone()).body).toBe('Rope\nTent\nStove\nMap\nLamp\n\nStep 1 done');
  await call('edit_task', { append: 'Step 2 running' });
  await call('edit_task', { body: 'Tent' });
  expect((await onPhone()).body).toBe('Tent');
});

test('a task the AI app moved to another list is still the one it read', async () => {
  const other = await createList(phone, { name: 'Travel', order: 'b' });
  await phone.sync();
  const call = await app();
  await call('show_task', {});
  const moved = await call('move_task', { list: 'Travel' });
  const now = (await cli.storage.all()).find(
    (r) => r.payload?.type === 'item' && !r.payload.fields.deletedAt && r.spaceId === other,
  )!;
  expect(moved).toContain(base62(now.id).slice(-8));
  await phone.sync();
  await updateItem(phone, now.id, { body: 'Tent\nStove\nMap\nLamp' });
  await phone.sync();
  await call('edit_task', { id: base62(now.id), body: 'Big tent\nStove\nMap' });
  expect((await onPhone(now.id)).body).toBe('Big tent\nStove\nMap\nLamp');
});

test('a description the AI app has not read is replaced', async () => {
  const call = await app();
  await call('edit_task', { body: 'Boots' });
  expect((await onPhone()).body).toBe('Boots');
});

test('a comment edited by the AI app keeps what came into it since it was read', async () => {
  const call = await app();
  await call('show_task', { json: true });
  await editComment(phone, comment, 'Bus\nTrain\nBoat\nBike');
  await phone.sync();
  const edit = (body: string) => call('comment_task', { comment_id: base62(comment), body });
  await edit('Night bus\nTrain\nBoat');
  expect((await onPhone(comment)).body).toBe('Night bus\nTrain\nBoat\nBike');
  // Its next edit starts from the text it wrote.
  await edit('Night bus\nTrain');
  expect((await onPhone(comment)).body).toBe('Night bus\nTrain\nBike');
});

test('a comment edited twice by the AI app says the second text only, spaces around the first or not', async () => {
  const call = await app();
  await call('show_task', { json: true });
  const edit = (body: string) => call('comment_task', { comment_id: base62(comment), body });
  await edit('  Ferry ');
  expect((await onPhone(comment)).body).toBe('Ferry');
  await edit('Plane');
  expect((await onPhone(comment)).body).toBe('Plane');
});

test('a comment is not edited to nothing', async () => {
  const call = await app();
  await expect(call('comment_task', { comment_id: base62(comment), body: '  ' })).rejects.toThrow(
    'A comment needs some text',
  );
  expect((await onPhone(comment)).body).toBe('Bus\nTrain\nBoat');
});

test('add_tags and remove_tags leave the tags they do not name', async () => {
  const call = await app();
  await call('show_task', {});
  await updateItem(phone, task, { tags: ['Summer', 'family', 'booked'] });
  await phone.sync();
  await call('edit_task', { add_tags: ['#lake', 'FAMILY'], remove_tags: ['summer'] });
  expect((await onPhone()).tags).toEqual(['family', 'booked', 'lake']);
  // Already so: nothing to do, and no error.
  await call('edit_task', { add_tags: ['Lake'], remove_tags: ['summer'] });
  expect((await onPhone()).tags).toEqual(['family', 'booked', 'lake']);
  await call('edit_task', { tags: ['new'] });
  expect((await onPhone()).tags).toEqual(['new']);
});

test('only the latest texts are remembered', async () => {
  const { Seen, SEEN_MAX } = await import('./session');
  const seen = new Seen();
  for (let i = 0; i < SEEN_MAX; i++) seen.set(`${i}`, 'text');
  seen.set('0', 'again');
  seen.set('more', 'text');
  expect(seen.get('0')).toBe('again');
  expect(seen.get('1')).toBeUndefined();
  expect(seen.get('2')).toBe('text');
});
