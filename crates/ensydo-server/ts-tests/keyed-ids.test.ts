import {
  createHabit,
  createItem,
  createList,
  encryptJson,
  fetchTransport,
  generateKey,
  habitOf,
  deriveOldIdKey,
  fromBase64,
  hashId,
  isLegacyDerivedId,
  isOldDerivedId,
  isOldKeyedId,
  markRead,
  markSeen,
  MemoryStorage,
  mergeBase,
  movedRecordId,
  setCheckin,
  setFields,
  setFollow,
  setListOwner,
  setNotifyLevel,
  setPlacement,
  settingsRecordId,
  storeSpaceKey,
  SyncEngine,
  SYNC_PROTOCOL,
  toBase64,
  trustContact,
  updateSettings,
  vouch,
  vouchForSelf,
  vouched,
  type FieldPayload,
  type LocalRecord,
  type Payload,
  type Transport,
  type UserInfo,
} from '@ensydo/kernel';
import { sodium } from '@ensydo/kernel/sodium';
import type { ForgetResponse, PullResponse, PushResponse } from '@ensydo/kernel/protocol';
import { decodeWire, encodeWire, WIRE_TYPE } from '@ensydo/kernel/wire';
import { describe, expect, it } from 'vitest';
import { Client, numericSql } from './client';
import { serverCli, setupServer } from './server';

const { app } = setupServer();
const sql = numericSql();

/**
 * What the admin's `ensydo-server legacy-ids` counts (sync.rs `legacy_ids`), on the whole
 * database: live records, tombstones and spaces per space kind.
 */
const legacyIds = () =>
  Object.fromEntries(
    serverCli(['legacy-ids'])
      .split('\n')
      .map((l) => /^(\w+)\t(\d+) records\t(\d+) tombstones\tin (\d+) spaces$/.exec(l))
      .filter((m) => m !== null)
      .map((m) => [m[1]!, { live: +m[2]!, tombstones: +m[3]!, spaces: +m[4]! }]),
  );

// Record IDs derived from public values (a list's key record, a contact, a read mark, ...) were
// unkeyed hashes until they were keyed with the user's ID key (core keys.ts, rekey.ts): the server
// could work them out, and a self-join on records.id matched people sharing a list, past ones
// too. Updated apps move their records to the keyed IDs and have the old rows deleted for good
// (POST /api/sync/forget). These tests build the data old builds left and update the devices.

interface Net {
  online: boolean;
  /** The forget request fails (the app killed, the connection lost) */
  failForget: boolean;
  /** Runs before each forget request reaches the server */
  beforeForget?: () => Promise<void>;
  /** A server from before forgetting: no such route (404) */
  noForgetRoute?: boolean;
}

interface Device {
  engine: SyncEngine;
  storage: MemoryStorage;
  net: Net;
  client: Client;
  mk: Uint8Array;
}

interface User {
  id: string;
  name: string;
  mk: Uint8Array;
  devices: Device[];
  info: () => Promise<UserInfo>;
}

async function device(
  client: Client,
  userId: string,
  mk: Uint8Array,
  storage = new MemoryStorage(),
  net: Net = { online: true, failForget: false },
): Promise<Device> {
  const http = fetchTransport('/api', async (url, init) => {
    if (!net.online) throw new TypeError('offline');
    if (net.noForgetRoute && url.endsWith('/sync/forget'))
      return new Response(null, { status: 404 });
    return client.request(url, init);
  });
  const transport: Transport = {
    pull: (c, e) => http.pull(c, e),
    push: (r) => http.push(r),
    forget: async (r) => {
      if (net.failForget) throw new TypeError('connection lost');
      await net.beforeForget?.();
      return http.forget!(r);
    },
  };
  const engine = await SyncEngine.create({
    storage,
    transport,
    userId,
    masterKey: mk,
    historyHoldMs: 0,
  });
  return { engine, storage, net, client, mk };
}

/** The app updated on a device: a new engine of this build on the same local data. */
const update = (d: Device) => device(d.client, d.engine.personalSpace, d.mk, d.storage, d.net);

async function user(name = `user-${crypto.randomUUID()}`): Promise<User> {
  const client = new Client(app);
  await client.login(name);
  const { id, email } = (await (await client.request('/api/me')).json()) as {
    id: string;
    email: string | null;
  };
  const mk = await generateKey();
  const d = await device(client, id, mk);
  return {
    id,
    name,
    mk,
    devices: [d],
    info: async () => ({ id, email, publicKey: (await d.engine.identity()).publicKey }),
  };
}

async function anotherDevice(u: User): Promise<Device> {
  const client = new Client(app);
  await client.login(u.name);
  const d = await device(client, u.id, u.mk);
  u.devices.push(d);
  return d;
}

const syncAll = async (...ds: Device[]) => {
  for (const d of ds) await d.engine.sync();
};

/**
 * Ann (two devices) shares a list with Bob (an editor, or a viewer): a task and a Together habit
 * both check in on, member records, contacts, an owner, read and seen marks, a follow, a notify
 * level, a placement and settings; and a personal habit of Ann's.
 */
async function shared({ bobRole = 'editor' as 'editor' | 'viewer' } = {}) {
  const ann = await user();
  const bob = await user();
  const a = ann.devices[0]!.engine;
  const inbox = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
  const list = await createList(a, { name: 'Shared', order: 'a1' });
  const task = await createItem(a, list, { title: 'Paint the shed', order: 'a0' });
  const habit = await createHabit(a, { name: 'Run', startDate: '2026-01-01', order: 'a0' }, list);
  const own = await createHabit(a, { name: 'Read', startDate: '2026-01-01', order: 'a1' });
  await setCheckin(a, habit, '2026-11-01', { count: 1 });
  await setCheckin(a, own, '2026-11-02', { count: 2 });
  await markRead(a, task, '2026-11-03T10:00:00.000Z');
  await setFollow(a, task, true);
  await setNotifyLevel(a, list, 'all');
  await setPlacement(a, list, inbox);
  await updateSettings(a, { accent: 'blue' });
  await a.sync();
  await markSeen(a, { [list]: (await a.cursors())[list]! });

  await sql`insert into space_members (space_id, user_id, role) values (${list}, ${bob.id}, ${bobRole})`;
  const b = bob.devices[0]!.engine;
  const key = await toBase64((await a.spaceKey(list, 1))!);
  await storeSpaceKey(b, { spaceId: list, version: 1, key });
  await setListOwner(b, list, ann.id);
  await trustContact(b, await ann.info(), false);
  await trustContact(a, await bob.info(), false);
  await vouchForSelf(a, list);
  await vouch(a, list, await bob.info());
  await a.sync();
  await b.sync();
  if (bobRole === 'editor') await setCheckin(b, habit, '2026-11-01', { count: 3 });
  await markRead(b, task, '2026-11-03T11:00:00.000Z');
  await syncAll(bob.devices[0]!, ann.devices[0]!);
  await anotherDevice(ann);
  await syncAll(...ann.devices, ...bob.devices);
  return { ann, bob, inbox, list, task, habit, own };
}

/** The next seq of a space, as a push takes it (migration 035). */
const nextSeq = async (space: string) =>
  (
    await sql<{ seq: number }[]>`update spaces set seq = seq + 1 where id = ${space} returning seq`
  )[0]!.seq;

/** How the old builds derived IDs (keys.ts before they were keyed): BLAKE2b, no key, UUIDv8. */
async function legacyId(label: string, input: string): Promise<string> {
  const s = await sodium();
  const b = s.crypto_generichash(16, new TextEncoder().encode(`${label}\0${input}`), null);
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = s.to_hex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The ID an old build gave a record, or null where it had a random one. */
async function legacyIdOf(me: string, r: LocalRecord, epoch: string): Promise<string | null> {
  const p = r.payload!;
  const f = (p as { fields?: Record<string, unknown> }).fields ?? {};
  const mine = (label: string, x: unknown) => legacyId(`todo ${label} record`, `${me}:${x}`);
  if (p.type === 'habitLog')
    return legacyId('todo habit log record', `${f.habit}:${f.user}:${f.year}`);
  if (p.type === 'member') return legacyId('todo member record', `${r.spaceId}:${f.user}`);
  if (r.spaceId !== me) return null;
  switch (p.type) {
    case 'key':
      return legacyId('todo key record', `${p.spaceId}:${p.version}`);
    case 'settings':
      return legacyId('todo settings record', me);
    case 'contact':
      return mine('contact', f.userId);
    case 'placement':
    case 'owner':
    case 'notify':
      return mine(p.type, f.list);
    case 'read':
    case 'follow':
      return mine(p.type, f.item);
    case 'habitPrefs':
      return mine('habit prefs', f.habit);
    case 'seen':
    case 'looked':
      return legacyId(`todo ${p.type} record`, `${me}:${f.space}:${epoch}`);
    default:
      return null;
  }
}

/**
 * The two generations of derived IDs before Ensydo's labels (d5xdrCQS): `legacy` unkeyed,
 * `todo` keyed with todo's labels and ID key.
 */
type Gen = 'legacy' | 'todo';
const GENS: Gen[] = ['legacy', 'todo'];

/** An ID keyed as builds up to 0.643 did (keys.ts then): todo's labels, variant bits 111. */
const todoKeyed = (key: Uint8Array, label: string, input: string) =>
  hashId(key, `todo ${label} record`, input, 0xe0, 0x1f);

/** The ID those builds gave a record, or null where it has a random one. */
async function todoIdOf(
  me: string,
  oldIdKey: Uint8Array,
  listKey: (list: string) => Promise<Uint8Array | null>,
  r: LocalRecord,
  epoch: string,
): Promise<string | null> {
  const p = r.payload!;
  const f = (p as { fields?: Record<string, unknown> }).fields ?? {};
  if (r.spaceId !== me) {
    if (p.type !== 'member' && p.type !== 'habitLog') return null;
    const key = await listKey(r.spaceId);
    if (!key) return null;
    return p.type === 'member'
      ? todoKeyed(key, 'member', String(f.user))
      : todoKeyed(key, 'habit log', `${f.habit}:${f.user}:${f.year}`);
  }
  const k = (label: string, input: unknown) => todoKeyed(oldIdKey, label, String(input));
  switch (p.type) {
    case 'key':
      return k('key', `${p.spaceId}:${p.version}`);
    case 'settings':
      return k('settings', '');
    case 'contact':
      return k('contact', f.userId);
    case 'placement':
    case 'owner':
    case 'notify':
      return k(p.type, f.list);
    case 'read':
    case 'follow':
      return k(p.type, f.item);
    case 'habitPrefs':
      return k('habit prefs', f.habit);
    case 'habitLog':
      return k('habit log', `${f.habit}:${f.user}:${f.year}`);
    case 'seen':
    case 'looked':
      return k(p.type, `${f.space}:${epoch}`);
    default:
      return null;
  }
}

/** A personal record's ID as `gen`'s builds made it (input '' for settings). */
async function oldPersonalId(gen: Gen, u: User, label: string, input: string) {
  return gen === 'legacy'
    ? legacyId(`todo ${label} record`, input ? `${u.id}:${input}` : u.id)
    : todoKeyed(await deriveOldIdKey(u.mk), label, input);
}

/** A list record as it was before lists had an ID key. */
function withoutIdKey(p: Payload): Payload {
  if (p.type !== 'list' || !p.fields.idKey) return p;
  const { ts: stamps, fields: all, ...rest } = p;
  const { idKey: _, ...fields } = all;
  const { idKey: __, ...ts } = stamps ?? {};
  return { ...rest, fields, ...(Object.keys(ts).length ? { ts } : {}) } as Payload;
}

/**
 * Puts the server and every device back to what builds of `gen` left: each record with a derived
 * ID under that generation's (on the server written then, with a seq; on the devices synced),
 * lists without an ID key (legacy; todo's builds had them), and the devices' cursors past all of
 * it, their meta as such a build had it. Returns the old IDs by the current ones.
 */
async function makeLegacy(users: User[], gen: Gen = 'legacy'): Promise<Map<string, string>> {
  const epoch = (await users[0]!.devices[0]!.engine.epoch())!;
  const first = users[0]!.devices[0]!;
  const listKey = async (list: string) => {
    const p = (await first.storage.get(list))?.payload;
    return p?.type === 'list' && p.fields.idKey ? fromBase64(p.fields.idKey) : null;
  };
  const changes = new Map<
    string,
    { spaceId: string; keyId: string; id: string; payload: Payload }
  >();
  for (const u of users)
    for (const r of await u.devices[0]!.storage.all()) {
      if (!r.payload || changes.has(r.id)) continue;
      const id =
        r.payload.type === 'list'
          ? r.id
          : gen === 'legacy'
            ? await legacyIdOf(u.id, r, epoch)
            : await todoIdOf(u.id, await deriveOldIdKey(u.mk), listKey, r, epoch);
      if (id)
        changes.set(r.id, {
          spaceId: r.spaceId,
          keyId: r.keyId,
          id,
          payload: gen === 'legacy' ? withoutIdKey(r.payload) : r.payload,
        });
    }
  const owner = new Map(users.map((u) => [u.id, u]));
  const seqs = new Map<string, number>();
  for (const [from, to] of changes) {
    const [spaceId, version] = to.keyId.split(':');
    const key =
      to.keyId === 'master'
        ? owner.get(to.spaceId)!.mk
        : (await users[0]!.devices[0]!.engine.spaceKey(spaceId!, Number(version)))!;
    const ciphertext = await encryptJson(
      { spaceId: to.spaceId, id: to.id, keyId: to.keyId },
      key,
      to.payload,
    );
    await sql`delete from records where space_id = ${to.spaceId} and id = ${from}`;
    const [row] = await sql<{ seq: number }[]>`
      insert into records (space_id, id, key_id, seq, ciphertext, fixed)
      values (${to.spaceId}, ${to.id}, ${to.keyId}, ${await nextSeq(to.spaceId)},
        ${Buffer.from(ciphertext)}, ${to.payload.type === 'key'})
      returning seq`;
    seqs.set(from, row!.seq);
  }
  for (const u of users)
    for (const d of u.devices) {
      for (const [from, to] of changes) {
        const cur = await d.storage.get(from);
        if (!cur) continue;
        await d.storage.remove([from]);
        await d.storage.modify([to.id], () => ({
          ...cur,
          id: to.id,
          payload: to.payload,
          seq: seqs.get(from)!,
          dirty: false,
          synced: mergeBase(to.payload),
          pending: null,
        }));
      }
      const cursors = JSON.parse((await d.storage.getMeta('cursors')) ?? '{}') as Record<
        string,
        number
      >;
      for (const space of Object.keys(cursors)) {
        const [top] = await sql<{ seq: number | null }[]>`
          select max(seq)::int as seq from records where space_id = ${space}`;
        cursors[space] = top?.seq ?? cursors[space]!;
      }
      await d.storage.setMeta('cursors', JSON.stringify(cursors));
      for (const meta of ['keyedIds', 'idKey', 'idKey2', 'forgetTombstones'])
        await d.storage.setMeta(meta, '');
      // Builds with todo's keyed IDs had moved off legacy ones (and kept todo's ID key).
      if (gen === 'todo') {
        await d.storage.setMeta('keyedIds', '1');
        await d.storage.setMeta('forgetTombstones', '1');
        await d.storage.setMeta('idKey', await toBase64(await deriveOldIdKey(u.mk)));
      }
      await d.storage.setMeta('forgets', '[]');
    }
  return new Map(
    [...changes].filter(([from, to]) => from !== to.id).map(([from, to]) => [from, to.id]),
  );
}

/** Rows under derived IDs of an earlier generation in these spaces, tombstones too. */
/**
 * Rows under old IDs in these spaces, but not a list's tombstones under unkeyed ones: those stay
 * (moved copies have IDs of that shape there, so the server purges them, sync.ts `forget`).
 */
const legacyRows = async (spaces: string[]) =>
  (
    await sql<{ space_id: string; id: string }[]>`
    select r.space_id, r.id::text from records r join spaces s on s.id = r.space_id
    where r.space_id in ${sql(spaces)}
      and (r.ciphertext is not null or s.kind = 'personal' or substr(r.id::text, 20, 1) in ('e', 'f'))`
  ).filter((r) => isOldDerivedId(r.id));

/** Record IDs that are in more than one of these personal spaces: what matched people. */
const sharedIds = async (users: string[]) =>
  sql`select id from records where space_id in ${sql(users)} group by id having count(*) > 1`;

/**
 * What a device holds, by what each record is about rather than its ID (keyed and legacy IDs
 * differ): its payloads, lists without their ID key, history left out.
 */
async function contents(d: Device): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const r of await d.storage.all()) {
    const p = r.payload;
    if (!p || p.type === 'log') continue;
    const f = (p as { fields?: Record<string, unknown> }).fields ?? {};
    const about =
      p.type === 'key'
        ? `key ${p.spaceId}:${p.version}`
        : p.type === 'habitLog'
          ? `habitLog ${f.habit}:${f.user}:${f.year}`
          : p.type === 'member'
            ? `member ${r.spaceId}:${f.user}`
            : [
                  'settings',
                  'contact',
                  'placement',
                  'owner',
                  'notify',
                  'read',
                  'follow',
                  'habitPrefs',
                  'seen',
                ].includes(p.type)
              ? `${p.type} ${JSON.stringify([f.userId, f.list, f.item, f.habit, f.space])}`
              : r.id;
    out[about] = withoutIdKey(p);
  }
  return out;
}

const localLegacy = async (d: Device) =>
  (await d.storage.all()).filter((r) => isOldDerivedId(r.id)).map((r) => r.payload?.type);

/** An app from before the keyed IDs, asking the server directly (no `protocol` in the body). */
async function oldBuild(d: Device, path: string, body: object) {
  const res = await d.client.request(path, {
    method: 'POST',
    body: encodeWire(body),
    headers: { 'content-type': WIRE_TYPE },
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as unknown };
}

/**
 * Dumps these users' spaces (records, members, seq counters) like pg_dump; the function it returns
 * puts them back like the server's own restore (no sync epoch: devices start over), dropping what
 * was written since (sync-engine.test.ts has the same for files and deletions).
 */
async function dump(userIds: string[]) {
  const spacesOf = async () =>
    (
      await sql<{ space_id: string }[]>`
        select space_id from space_members where user_id in ${sql(userIds)}`
    ).map((r) => r.space_id);
  const spaces = await spacesOf();
  const records = await sql`select * from records where space_id in ${sql(spaces)}`;
  const members = await sql`select * from space_members where space_id in ${sql(spaces)}`;
  const rows = await sql<{ id: string; seq: number }[]>`
    select id, seq from spaces where id in ${sql(spaces)}`;
  return async () => {
    const now = await spacesOf();
    await sql.begin(async (tx) => {
      await tx`delete from records where space_id in ${tx(now)}`;
      await tx`delete from space_members where space_id in ${tx(now)}`;
      for (const s of rows) await tx`update spaces set seq = ${s.seq} where id = ${s.id}`;
      await tx`insert into space_members ${tx(members)}`;
      await tx`insert into records ${tx(records)}`;
    });
    await sql`delete from sync_epoch`;
  };
}

/** `contents` without seen and looked marks, which a restore deletes for good (sync epochs). */
const lasting = (c: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(c).filter(([k, v]) => {
      const type = (v as { type?: string } | null)?.type;
      return !k.startsWith('seen ') && type !== 'seen' && type !== 'looked';
    }),
  );

describe.each(GENS)('derived record IDs of before (%s) move to the current ones', (gen) => {
  it('moves every one on the server and the devices, with offline edits, and loses nothing', async () => {
    const { ann, bob, list, habit } = await shared();
    const [annA, annB] = ann.devices as [Device, Device];
    const before = [await contents(annA), await contents(annB), await contents(bob.devices[0]!)];
    // A list Ann deleted long ago: its key record's tombstone named it under a legacy ID.
    const gone = crypto.randomUUID();
    const tomb =
      gen === 'legacy'
        ? await legacyId('todo key record', `${gone}:1`)
        : await todoKeyed(await deriveOldIdKey(ann.mk), 'key', `${gone}:1`);
    await sql`insert into records (space_id, id, key_id, seq, ciphertext)
      values (${ann.id}, ${tomb}, null, ${await nextSeq(ann.id)}, null)`;
    await makeLegacy([ann, bob], gen);
    const spaces = [ann.id, bob.id, list];
    // Made as that generation's builds did: personal records and the list's member records.
    const made = await legacyRows(spaces);
    expect(new Set(made.map((r) => r.space_id))).toEqual(new Set(spaces));
    for (const r of made)
      expect(gen === 'todo' ? isOldKeyedId(r.id) : isLegacyDerivedId(r.id), r.id).toBe(true);
    // What a dump showed: the shared list's key records have one ID in Ann's and Bob's spaces.
    if (gen === 'legacy') expect(await sharedIds([ann.id, bob.id])).not.toEqual([]);

    // Ann's second device changed the settings offline, on the old build: it's still waiting.
    const settings = (await annB.storage.all()).find((r) => r.payload?.type === 'settings')!;
    const clock = annB.engine.editClock();
    await annB.storage.modify([settings.id], (cur) => ({
      ...cur!,
      payload: setFields(cur!.payload as FieldPayload, { accent: 'rose' }, clock),
      dirty: true,
      rev: cur!.rev + 1,
    }));
    // Old builds don't sync with this server any more: they're told to update.
    for (const path of ['/api/sync/pull', '/api/sync/push', '/api/sync/forget'])
      expect(
        await oldBuild(annB, path, {
          cursors: {},
          records: [],
          ...(gen === 'todo' && { protocol: 3 }),
        }),
      ).toEqual({
        status: 426,
        body: { error: 'update' },
      });

    // The devices are updated one after the other, and sync a few times.
    const a = await update(annA);
    await a.engine.sync();
    const b2 = await update(bob.devices[0]!);
    await b2.engine.sync();
    const a2 = await update(annB);
    await a2.engine.sync();
    await syncAll(a, b2, a2, a, b2);

    expect(await legacyRows(spaces)).toEqual([]);
    expect(await sharedIds([ann.id, bob.id])).toEqual([]);
    for (const d of [a, a2, b2]) {
      expect(await localLegacy(d)).toEqual([]);
      expect(await d.storage.dirty()).toEqual([]);
      expect(await d.storage.pending()).toEqual([]);
    }
    // Everything as it was, and the offline edit on both of Ann's devices.
    const rose = (c: Record<string, unknown>) => {
      const key = Object.keys(c).find((k) => k.startsWith('settings'))!;
      const s = c[key] as { fields: Record<string, unknown> };
      return { ...c, [key]: { ...s, fields: { ...s.fields, accent: 'rose' } } };
    };
    const settled = (c: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(c).map(([k, p]) => [
          k,
          k.startsWith('settings') ? (p as { fields: unknown }).fields : p,
        ]),
      );
    expect(settled(await contents(a))).toEqual(settled(rose(before[0]!)));
    expect(settled(await contents(a2))).toEqual(settled(rose(before[1]!)));
    expect(await contents(b2)).toEqual(before[2]);
    // The shared habit's check-ins and who's vouched for, as the apps read them.
    expect((await habitOf(a.engine, habit))?.byPerson).toEqual({
      [ann.id]: { '2026-11-01': { count: 1, skipped: false } },
      [bob.id]: { '2026-11-01': { count: 3, skipped: false } },
    });
    expect(await vouched(a.engine, list, await bob.info())).toBe(true);
    // Each user's own ID key, and the list's for its records.
    const settingsOf = async (d: Device) => d.storage.get(await settingsRecordId(d.engine));
    expect((await settingsOf(a2))?.payload?.type).toBe('settings');
    expect(await settingsRecordId(a.engine)).not.toBe(await settingsRecordId(b2.engine));

    // Done: further syncs push and forget nothing.
    const calls: string[] = [];
    const watched = (c: Client) => {
      const request = c.request.bind(c);
      c.request = (path, init) => {
        calls.push(path);
        return request(path, init);
      };
    };
    for (const d of [a, a2, b2]) watched(d.client);
    await syncAll(a, a2, b2);
    expect(calls.filter((p) => p !== '/api/sync/pull')).toEqual([]);
  });

  it('a sync cut off between writing the new records and forgetting the old picks up later', async () => {
    const { ann, bob, list } = await shared();
    const before = await contents(ann.devices[0]!);
    await makeLegacy([ann, bob], gen);
    const a = await update(ann.devices[0]!);
    a.net.failForget = true;
    await expect(a.engine.sync()).rejects.toThrow('connection lost');
    // The new records are on the server, the old ones still too.
    expect((await legacyRows([ann.id])).length).toBeGreaterThan(0);
    expect(await a.storage.dirty()).toEqual([]);
    // The app was killed and starts again: what it had left to forget goes now.
    a.net.failForget = false;
    const again = await update(a);
    await again.engine.sync();
    expect(await legacyRows([ann.id, list])).toEqual([]);
    // Ann's other device updates after that: it moves its copies and finds nothing to forget.
    const other = await update(ann.devices[1]!);
    await other.engine.sync();
    await again.engine.sync();
    expect(await legacyRows([ann.id, list])).toEqual([]);
    expect(await contents(again)).toEqual(before);
    expect(await contents(other)).toEqual(before);
  });

  it('syncs with a server from before forgetting, and forgets once it can', async () => {
    // A release whose migrations wait for a dump puts out its Android app before the server.
    const { ann, bob, list } = await shared();
    const before = await contents(ann.devices[0]!);
    await makeLegacy([ann, bob], gen);
    const a = await update(ann.devices[0]!);
    a.net.noForgetRoute = true;
    await a.engine.sync();
    expect(await a.storage.dirty()).toEqual([]);
    expect((await legacyRows([ann.id])).length).toBeGreaterThan(0);
    expect(await contents(a)).toEqual(before);
    a.net.noForgetRoute = false;
    await a.engine.sync();
    expect(await legacyRows([ann.id, list])).toEqual([]);
    expect(await contents(a)).toEqual(before);
  });

  it('a dump from before the move, restored, is moved again: nothing written since is lost', async () => {
    // The dump taken before the release that moves the IDs (deploy rule), restored after it.
    const { ann, bob, list, task, habit } = await shared();
    await makeLegacy([ann, bob], gen);
    const restore = await dump([ann.id, bob.id]);
    const a = await update(ann.devices[0]!);
    const b = await update(bob.devices[0]!);
    await syncAll(a, b, a);
    expect(await legacyRows([ann.id, bob.id, list])).toEqual([]);
    // Written after the move, under keyed IDs only: the dump has none of it.
    await updateSettings(a.engine, { accent: 'green' });
    await markRead(a.engine, task, '2026-11-04T09:00:00.000Z');
    await setCheckin(b.engine, habit, '2026-11-02', { count: 4 });
    await syncAll(a, b, a);
    const expected = [lasting(await contents(a)), lasting(await contents(b))];

    await restore();
    expect((await legacyRows([ann.id, list])).length).toBeGreaterThan(0);
    for (let i = 0; i < 3; i++) await syncAll(a, b);
    expect(await legacyRows([ann.id, bob.id, list])).toEqual([]);
    expect(await sharedIds([ann.id, bob.id])).toEqual([]);
    expect(await localLegacy(a)).toEqual([]);
    expect(await localLegacy(b)).toEqual([]);
    expect([lasting(await contents(a)), lasting(await contents(b))]).toEqual(expected);
    // And a device that only now comes, from the server alone.
    const fresh = await anotherDevice(ann);
    await fresh.engine.sync();
    expect(lasting(await contents(fresh))).toEqual(expected[0]);
  });

  it('works offline: the device moves its IDs and keeps reading and writing, then syncs', async () => {
    const { ann, bob, list, habit } = await shared();
    await makeLegacy([ann, bob], gen);
    ann.devices[0]!.net.online = false;
    const a = await update(ann.devices[0]!);
    // Its keys and settings are found under the new IDs before it ever reached the server.
    expect(await a.engine.currentKeyId(list)).toBe(`${list}:1`);
    const settings = (await a.engine.personalRecord(await settingsRecordId(a.engine)))?.payload;
    expect(settings?.type === 'settings' && settings.fields.accent).toBe('blue');
    const task = await createItem(a.engine, list, { title: 'Written offline', order: 'a5' });
    await expect(a.engine.sync()).rejects.toThrow('offline');
    // The list's member and habit log records wait for a pull (another member may have given
    // the list its ID key already); until then they're read under their old IDs.
    expect((await localLegacy(a)).sort()).toEqual(['habitLog', 'habitLog', 'member', 'member']);
    expect(await vouched(a.engine, list, await bob.info())).toBe(true);
    expect((await habitOf(a.engine, habit))?.byPerson[bob.id]).toEqual({
      '2026-11-01': { count: 3, skipped: false },
    });
    a.net.online = true;
    await a.engine.sync();
    expect(await localLegacy(a)).toEqual([]);
    expect(await legacyRows([ann.id, list])).toEqual([]);
    const b = await update(bob.devices[0]!);
    await b.engine.sync();
    expect((await b.storage.get(task))?.payload?.type).toBe('item');
  });

  it('an old tab still open on the same storage writes under legacy IDs after the move: they move too, nothing stuck or lost', async () => {
    // DWeeKF6U: a browser with a tab of a build from before keyed IDs left open next to an
    // updated one. Both use one IndexedDB: the updated tab moved the records, then the old one
    // (told 426 by the server for hours, but still running) wrote its edits under the old IDs.
    // Every push of the updated tab then got 400 legacy_id, for good.
    const { ann, bob, list, task } = await shared();
    await makeLegacy([ann, bob], gen);
    const a = await update(ann.devices[0]!);
    await a.engine.sync();
    expect(await localLegacy(a)).toEqual([]);

    const keyed = (await a.storage.get(await settingsRecordId(a.engine)))!;
    const clock = a.engine.editClock();
    const oldTab = async (id: string, payload: Payload) =>
      a.storage.modify([id], (cur) => ({
        spaceId: ann.id,
        keyId: 'master',
        id,
        seq: 0,
        rev: (cur?.rev ?? 0) + 1,
        synced: null,
        pending: null,
        ...cur,
        payload,
        dirty: true,
      }));
    // An edit of the settings, and a read mark of a task (new under its old ID).
    await oldTab(
      await oldPersonalId(gen, ann, 'settings', ''),
      setFields(keyed.payload as FieldPayload, { accent: 'rose' }, clock),
    );
    const read = (await a.storage.all()).find(
      (r) => r.payload?.type === 'read' && r.payload.fields.item === task,
    )!;
    await oldTab(
      await oldPersonalId(gen, ann, 'read', task),
      setFields(read.payload as FieldPayload, { at: '2026-11-08T21:19:00.000Z' }, clock),
    );
    // Something written in the updated tab meanwhile goes out with them.
    const added = await createItem(a.engine, list, { title: 'Written meanwhile', order: 'a9' });

    await a.engine.sync();
    expect(await localLegacy(a)).toEqual([]);
    expect(await a.storage.dirty()).toEqual([]);
    expect(await legacyRows([ann.id])).toEqual([]);
    // The old tab's edits are on the server, under the keyed IDs: Ann's other device has them.
    const other = await update(ann.devices[1]!);
    await syncAll(other, other);
    const settings = (await other.storage.get(await settingsRecordId(other.engine)))?.payload;
    expect(settings?.type === 'settings' && settings.fields.accent).toBe('rose');
    const mark = (await other.storage.all()).find(
      (r) => r.payload?.type === 'read' && r.payload.fields.item === task,
    );
    expect(mark?.payload?.type === 'read' && mark.payload.fields.at).toBe(
      '2026-11-08T21:19:00.000Z',
    );
    expect(isOldDerivedId(mark!.id)).toBe(false);
    expect((await other.storage.get(added))?.payload?.type).toBe('item');
  });

  it("one under a legacy ID that can't be moved stays on the device and holds up nothing", async () => {
    const { ann, bob, list } = await shared();
    await makeLegacy([ann, bob], gen);
    const a = await update(ann.devices[0]!);
    await a.engine.sync();
    // A task under a derived-looking ID: nothing says where it belongs, so it can't move.
    const stray = await oldPersonalId(gen, ann, 'stray', '');
    const item = (await a.storage.all()).find((r) => r.payload?.type === 'item')!;
    await a.storage.modify([stray], () => ({
      ...item,
      id: stray,
      spaceId: ann.id,
      keyId: 'master',
      seq: 0,
      dirty: true,
    }));
    const added = await createItem(a.engine, list, { title: 'Still syncs', order: 'a9' });
    await a.engine.sync();
    expect((await a.storage.dirty()).map((r) => r.id)).toEqual([stray]);
    expect(await legacyRows([ann.id])).toEqual([]);
    const b = await update(bob.devices[0]!);
    await b.engine.sync();
    expect((await b.storage.get(added))?.payload?.type).toBe('item');
  });

  it("a row written after the device saw it isn't forgotten: its change moves along", async () => {
    const { ann, bob, task } = await shared();
    await makeLegacy([ann, bob], gen);
    const a = await update(ann.devices[0]!);
    // Between the device's look and its forget, the read mark changes on the server (as the
    // last push of an old build would have).
    const read = (await ann.devices[1]!.storage.all()).find((r) => r.payload?.type === 'read')!;
    const later = setFields(
      read.payload as FieldPayload,
      { at: '2026-11-04T09:00:00.000Z' },
      ann.devices[1]!.engine.editClock(),
    );
    a.net.beforeForget = async () => {
      a.net.beforeForget = undefined;
      const ciphertext = await encryptJson(
        { spaceId: ann.id, id: read.id, keyId: 'master' },
        ann.mk,
        later,
      );
      await sql`update records set seq = ${await nextSeq(ann.id)}, ciphertext = ${Buffer.from(ciphertext)}
        where space_id = ${ann.id} and id = ${read.id}`;
    };
    await a.engine.sync();
    await a.engine.sync();
    expect(await legacyRows([ann.id])).toEqual([]);
    const now = (await a.storage.all()).find(
      (r) => r.payload?.type === 'read' && r.payload.fields.item === task,
    );
    expect(now?.payload?.type === 'read' && now.payload.fields.at).toBe('2026-11-04T09:00:00.000Z');
    expect(isOldDerivedId(now!.id)).toBe(false);
  });

  it("a viewer keeps the list's old member records until someone who may write moves them", async () => {
    const { ann, bob, list } = await shared({ bobRole: 'viewer' });
    await makeLegacy([ann, bob], gen);
    const b = await update(bob.devices[0]!);
    await b.engine.sync();
    // Bob can't write the list: its member records stay under their old IDs, and still count.
    expect((await localLegacy(b)).sort()).toEqual(['habitLog', 'member', 'member']);
    expect(await vouched(b.engine, list, await ann.info())).toBe(true);
    const a = await update(ann.devices[0]!);
    await a.engine.sync();
    await b.engine.sync();
    expect(await localLegacy(b)).toEqual([]);
    expect(await vouched(b.engine, list, await ann.info())).toBe(true);
    expect(await legacyRows([ann.id, bob.id, list])).toEqual([]);
  });

  // Builds with todo's labels gave every list an ID key already.
  it.skipIf(gen === 'todo')(
    "two members setting the list's ID key at once end up with one, and every record under it",
    async () => {
      const { ann, bob, list, habit } = await shared();
      await makeLegacy([ann, bob], gen);
      for (const d of [ann.devices[0]!, bob.devices[0]!]) d.net.online = false;
      // Both update offline and check in on the habit, so each gives the list an ID key of its own.
      const a = await update(ann.devices[0]!);
      const b = await update(bob.devices[0]!);
      await setCheckin(a.engine, habit, '2026-11-04', { count: 1 });
      await setCheckin(b.engine, habit, '2026-11-04', { count: 2 });
      const idKey = async (d: Device) => {
        const p = (await d.storage.get(list))?.payload;
        return p?.type === 'list' ? p.fields.idKey : undefined;
      };
      expect(await idKey(a)).not.toBe(await idKey(b));
      for (const d of [a, b]) d.net.online = true;
      await syncAll(a, b, a, b, a);
      expect(await idKey(a)).toBe(await idKey(b));
      const of = async (d: Device) =>
        (await d.storage.bySpace(list))
          .filter((r) => r.payload?.type === 'member' || r.payload?.type === 'habitLog')
          .map((r) => r.id)
          .sort();
      expect(await of(a)).toEqual(await of(b));
      // Ann's and Bob's member records, and each one's log of the habit.
      expect(await of(a)).toHaveLength(4);
      const live = await sql<{ id: string }[]>`
      select id::text from records where space_id = ${list} and ciphertext is not null`;
      for (const id of await of(a)) expect(live.map((r) => r.id)).toContain(id);
      expect(await legacyRows([ann.id, bob.id, list])).toEqual([]);
      for (const d of [a, b])
        expect((await habitOf(d.engine, habit))?.byPerson).toEqual({
          [ann.id]: {
            '2026-11-01': { count: 1, skipped: false },
            '2026-11-04': { count: 1, skipped: false },
          },
          [bob.id]: {
            '2026-11-01': { count: 3, skipped: false },
            '2026-11-04': { count: 2, skipped: false },
          },
        });
    },
  );
});

describe('the server and legacy derived IDs', () => {
  it('refuses them in a personal space, and forgets only those, only where the user may write', async () => {
    const { ann, bob, list, task } = await shared();
    const d = ann.devices[0]!;
    const legacy = await legacyId('todo read record', `${ann.id}:${task}`);
    const push = (records: object[], purges: object[] = []) =>
      d.client.json('/api/sync/push', 'POST', { records, purges });
    const rec = (space: string, id: string) => ({
      space_id: space,
      id,
      key_id: 'master',
      base_seq: 0,
      ciphertext: Buffer.from([3, 1, 2, 3]).toString('base64'),
    });
    // None in Ann's spaces yet (the command counts the whole database: what it adds is below).
    expect(await legacyRows([ann.id, list])).toEqual([]);
    const counted = legacyIds();
    const res = await push([rec(ann.id, legacy)]);
    expect([res.status, await res.json()]).toEqual([400, { error: 'legacy_id' }]);
    // One an old build had queued for purging goes without a tombstone.
    await sql`insert into records (space_id, id, key_id, seq, ciphertext)
      values (${ann.id}, ${legacy}, 'master', ${await nextSeq(ann.id)}, '\\x0301')`;
    expect((await push([], [{ space_id: ann.id, id: legacy }])).status).toBe(200);
    expect(await legacyRows([ann.id])).toEqual([]);

    const forget = async (c: Client, records: object[]) =>
      (await (await c.json('/api/sync/forget', 'POST', { records })).json()) as {
        forgotten: unknown[];
        conflicts: unknown[];
      };
    const [row] = await sql<{ id: string; seq: number }[]>`
      select id::text, seq from records where space_id = ${list} and id = ${task}`;
    const member = await legacyId('todo member record', `${list}:${bob.id}`);
    const [m] = await sql<{ seq: number }[]>`
      insert into records (space_id, id, key_id, seq, ciphertext)
      values (${list}, ${member}, ${`${list}:1`}, ${await nextSeq(list)}, '\\x0301') returning seq`;
    // What the admin's `legacy-ids` counts: this record in one more list, nothing else.
    const lists = counted.list ?? { live: 0, tombstones: 0, spaces: 0 };
    expect(legacyIds()).toEqual({
      ...counted,
      list: { live: lists.live + 1, tombstones: lists.tombstones, spaces: lists.spaces + 1 },
    });
    // Not a legacy ID (a task): nothing happens. Not a list Ann's in: nothing either.
    const stranger = await user();
    const theirs = await forget(stranger.devices[0]!.client, [
      { space_id: list, id: member, seq: m!.seq },
    ]);
    expect(theirs).toEqual({ forgotten: [], conflicts: [] });
    const mine = await forget(d.client, [
      { space_id: list, id: task, seq: row!.seq },
      { space_id: list, id: member, seq: m!.seq + 1 },
    ]);
    expect(mine.forgotten).toEqual([]);
    expect(mine.conflicts).toHaveLength(1);
    expect(await forget(d.client, [{ space_id: list, id: member, seq: m!.seq }])).toEqual({
      forgotten: [{ space_id: list, id: member }],
      conflicts: [],
    });
    expect(await sql`select 1 from records where space_id = ${list} and id = ${task}`).toHaveLength(
      1,
    );
    expect(await legacyRows([list])).toEqual([]);
  });

  it("can't delete a list's moved copy unseen: an unkeyed ID there is purged, with a tombstone everyone pulls", async () => {
    const { ann, bob, list, task } = await shared();
    const b = bob.devices[0]!;
    // A comment Ann's device moved under the task: its copy's ID has the unkeyed shape.
    const copy = await movedRecordId(crypto.randomUUID(), task);
    expect(isLegacyDerivedId(copy)).toBe(true);
    const pushed = await ann.devices[0]!.client.json('/api/sync/push', 'POST', {
      records: [
        {
          space_id: list,
          id: copy,
          key_id: `${list}:1`,
          base_seq: 0,
          ciphertext: Buffer.from([3, 1, 2, 3]).toString('base64'),
        },
      ],
    });
    const seq = ((await pushed.json()) as PushResponse).accepted[0]!.seq;
    const cursor = (await ann.devices[0]!.engine.cursors())[list]!;
    // Bob, an editor, asks the server to forget it at its seq.
    const res = (await (
      await b.client.json('/api/sync/forget', 'POST', {
        records: [{ space_id: list, id: copy, seq }],
      })
    ).json()) as ForgetResponse;
    expect(res).toEqual({ forgotten: [{ space_id: list, id: copy }], conflicts: [] });
    // Gone, but as a purge: Ann's devices pull its tombstone and know.
    expect(
      await sql`select ciphertext from records where space_id = ${list} and id = ${copy}`,
    ).toEqual([{ ciphertext: null }]);
    const page = (await (
      await ann.devices[0]!.client.json('/api/sync/pull', 'POST', { cursors: { [list]: cursor } })
    ).json()) as PullResponse;
    expect(page.purged.map((p) => p.id)).toContain(copy);

    // An ID keyed with todo's labels (a member record of before) is still deleted for good.
    const old = await todoKeyed(await generateKey(), 'member', bob.id);
    const [m] = await sql<{ seq: number }[]>`
      insert into records (space_id, id, key_id, seq, ciphertext)
      values (${list}, ${old}, ${`${list}:1`}, ${await nextSeq(list)}, '\\x0301') returning seq`;
    const gone = (await (
      await b.client.json('/api/sync/forget', 'POST', {
        records: [{ space_id: list, id: old, seq: m!.seq }],
      })
    ).json()) as ForgetResponse;
    expect(gone.forgotten).toEqual([{ space_id: list, id: old }]);
    expect(await sql`select 1 from records where space_id = ${list} and id = ${old}`).toEqual([]);
  });

  it('answers old builds with 426 update, and this one as before', async () => {
    const u = await user();
    const d = u.devices[0]!;
    // 1: before keyed IDs; 2: before the identity reset (M51bVT2d).
    for (const protocol of [1, 2]) {
      const res = await d.client.request('/api/sync/pull', {
        method: 'POST',
        body: encodeWire({ cursors: {}, protocol }),
        headers: { 'content-type': WIRE_TYPE },
      });
      expect(res.status).toBe(426);
    }
    const ok = await d.client.request('/api/sync/pull', {
      method: 'POST',
      body: encodeWire({ cursors: {}, protocol: SYNC_PROTOCOL }),
      headers: { 'content-type': WIRE_TYPE },
    });
    expect(ok.status).toBe(200);
    expect(
      (decodeWire(new Uint8Array(await ok.arrayBuffer())) as { spaces: unknown[] }).spaces,
    ).toHaveLength(1);
  });
});
