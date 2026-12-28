/**
 * Whatever is in an account comes back from its backup (zrVb0iBW): random accounts
 * (test-support's random-account.ts: tasks, notes, comments, routines, files, shared lists, things
 * archived, trashed and deleted for good) are backed up with the app's own code, restored, and
 * compared record by record, each attachment byte by byte. What a restore leaves out or changes
 * on purpose is in `INTENDED`; anything else fails.
 *
 * A failure prints the account's seed (its counterexample): `ACCOUNT=…` plays it again, and it goes
 * into `SEEDS` with the fix.
 */
import {
  canonicalJson,
  generateRecoveryKey,
  inviteToList,
  parsePayload,
  readAttachment,
  wrapWithRecoveryKey,
  type LocalRecord,
  type SyncEngine,
} from '@ensydo/kernel';
import { fuzz } from '@ensydo/test-support/fuzz';
import { bytesOf, random, RandomUser, seededHost } from '@ensydo/test-support/random-account';
import { World, type Person } from '@ensydo/test-support/test-world';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import fc from 'fast-check';
import { unzipSync, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

// (Nightly plays hundreds of accounts.)
vi.setConfig({ testTimeout: 20 * 60_000 });
vi.mock('./native/platform', () => ({ isNative: false, isBackground: false }));
vi.stubGlobal('navigator', { storage: { estimate: async () => ({ quota: 1e9, usage: 0 }) } });

const { backupKey, makeBackup, readHead, restoreFrom } = await import('./backup');

type Fields = Record<string, unknown>;
const typeOf = (r: LocalRecord) => (r.payload as { type?: string } | null)?.type ?? '';
const fieldsOf = (r: LocalRecord) => (r.payload as { fields?: Fields } | null)?.fields ?? {};
const all = async (e: SyncEngine) => (await e.storage.all()).filter((r) => r.payload);

/** Me with a random account, and a friend: a list of mine shared, two of theirs, one to read only */
async function account(seed: number, steps = 60) {
  const rand = random(seed);
  const host = seededHost(rand);
  const world = new World();
  const me = await world.user('me');
  const friend = await world.user('friend');
  const mayWrite = (user: Person) => (space: string) => world.roleOf(space, user.id) !== 'viewer';
  const mine = new RandomUser(me.engine, rand, host.clock, 'm', mayWrite(me));
  const theirs = new RandomUser(friend.engine, rand, host.clock, 'f', mayWrite(friend));
  const sync = async (rounds = 2) => {
    for (let i = 0; i < rounds; i++) for (const p of [me, friend]) await p.housekeeping();
  };
  await mine.start(steps / 2);
  await theirs.start(steps / 4);
  await sync();
  const shareable = async (p: Person) =>
    (await p.lists()).filter(
      (l) => !l.inbox && !l.deletedAt && l.kind !== 'area' && world.roleOf(l.id, p.id) === 'owner',
    );
  for (const [from, to, n] of [
    [me, friend, 1],
    [friend, me, 2],
  ] as const) {
    const lists = await shareable(from);
    for (const [i, l] of lists.slice(0, n).entries())
      await inviteToList(from.s, await from.lists(), l, to.info, i ? 'viewer' : 'editor');
    await to.accept();
  }
  await sync();
  await mine.play(steps / 4);
  await theirs.play(steps / 4);
  await sync();
  await mine.play(steps / 4);
  // Only what the apps could have written: a made-up record they can't read proves nothing.
  for (const r of await all(me.engine)) parsePayload(r.payload);
  return { rand, host, world, me, friend, mine, theirs, sync };
}
type Account = Awaited<ReturnType<typeof account>>;

/** Someone without a server: everything waits on the device, deletions too */
async function alone(seed: number) {
  const rand = random(seed);
  const host = seededHost(rand);
  const world = new World();
  const me = await world.user('me');
  const mine = new RandomUser(me.engine, rand, host.clock, 'm', undefined, false);
  await mine.start(50);
  return { rand, host, world, me, mine };
}
type Alone = Pick<Account, keyof Awaited<ReturnType<typeof alone>>>;

async function backup(a: Alone) {
  const here = await all(a.me.engine);
  const keys = new Set(here.map(keyOf));
  // The last lines of the history of a list deleted for good: its key went with it.
  const lost = (r: LocalRecord) =>
    typeOf(r) === 'log' && r.spaceId !== a.me.id && !keys.has(r.spaceId);
  const recoveryKey = await generateRecoveryKey();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const made = await makeBackup(
    {
      engine: a.me.engine,
      db: null,
      userId: a.me.id,
      recovery: await wrapWithRecoveryKey(a.me.masterKey, recoveryKey),
      files: true,
    },
    (c) => void parts.push(c.slice()),
  );
  expect(made).toMatchObject({ missing: 0, skipped: here.filter(lost).length });
  const file = new Blob(parts, { type: 'application/zip' });
  const { manifest } = await readHead(file);
  return {
    from: a.me.id,
    owns: (s: string) => (a.world.roleOf(s, a.me.id) ?? 'owner') === 'owner',
    file,
    recoveryKey,
    masterKey: await backupKey(manifest, recoveryKey),
    records: here.filter((r) => !lost(r)),
  };
}

type Backup = Awaited<ReturnType<typeof backup>>;

/** What a restore came to: where the backup's lists and records went, and whose it is now */
interface Restored {
  /** The backup's user, and the one it was restored for */
  from: string;
  to: string;
  spaces: Record<string, string>;
  items: Record<string, string>;
  /** The backup's lists that came back as copies of the user's own */
  copies: Set<string>;
  /** …and those left out */
  left: Set<string>;
  /** Lists it has only the key of */
  empty: Set<string>;
  join: boolean;
  /** Joining: the backup's Inbox and Personal area, which went into the account's own */
  joined: Set<string>;
}

/**
 * What a restore leaves out or changes on purpose, and why. Whatever isn't in here has to come
 * back exactly as it was.
 */
const INTENDED: {
  what: string;
  why: string;
  out: (r: LocalRecord, c: Restored) => boolean;
}[] = [
  {
    what: 'lists only viewed',
    why: 'they are someone else’s and still on the server; nothing may be written into them',
    out: (r, c) => c.left.has(r.spaceId) || c.left.has(keyOf(r)),
  },
  {
    what: 'who other people are, sync positions, devices',
    why: 'in another account they are about the old server’s users and devices',
    out: (r, c) =>
      c.from !== c.to &&
      [
        'contact',
        'agent',
        'seen',
        'looked',
        'device',
        'invited',
        'expected',
        'inviteTimes',
        'member',
      ].includes(typeOf(r)),
  },
  {
    what: 'who owns someone else’s list',
    why: 'the list is the user’s own copy now, with the user as its owner',
    out: (r, c) =>
      typeOf(r) === 'owner' &&
      (c.copies.has(fieldsOf(r).list as string) ||
        (c.from !== c.to && fieldsOf(r).user !== c.from)),
  },
  {
    what: 'the keys and members of a list that comes back as a copy',
    why: 'others know the old key; the copy gets its own, and nobody else is in it',
    out: (r, c) => c.copies.has(keyOf(r)) || (typeOf(r) === 'member' && c.copies.has(r.spaceId)),
  },
  {
    what: 'the key of a list with nothing in it (deleted for good)',
    why: 'there is nothing to open with it',
    out: (r, c) => c.empty.has(keyOf(r)),
  },
  {
    what: 'the Inbox and the Personal area themselves, when joining an account',
    why: 'their tasks and lists go into the account’s own ones, which stay as they are',
    out: (r, c) =>
      (r.id === r.spaceId && c.joined.has(r.id)) ||
      c.joined.has(keyOf(r)) ||
      (['owner', 'placement', 'notify', 'listLayout'].includes(typeOf(r)) &&
        c.joined.has(fieldsOf(r).list as string)),
  },
  {
    what: 'the settings, when joining an account',
    why: 'the account keeps its own',
    out: (r, c) => c.join && typeOf(r) === 'settings',
  },
];
/** The list a key record is for */
const keyOf = (r: LocalRecord) =>
  typeOf(r) === 'key' ? (r.payload as unknown as { spaceId: string }).spaceId : '';

/** Every string naming an old ID names the new one. */
function swap(x: unknown, ids: Record<string, string>): unknown {
  if (typeof x === 'string') return ids[x] ?? x;
  if (Array.isArray(x)) return x.map((v) => swap(v, ids));
  if (x && typeof x === 'object')
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, swap(v, ids)]));
  return x;
}

/** These have an ID worked out from the user's keys and what they're about: another account's differ. */
const DERIVED = new Set([
  'key',
  'settings',
  'placement',
  'owner',
  'listLayout',
  'notify',
  'habitPrefs',
  'habitLog',
  'read',
  'follow',
  'reminderSeen',
]);

/** A record as one line to compare: where it is, its ID, all it holds */
function line(r: LocalRecord, c?: Restored): string {
  let { id, spaceId } = r;
  let payload: unknown = r.payload;
  if (c) {
    const ids = { ...c.spaces, ...c.items, ...(c.from === c.to ? {} : { [c.from]: c.to }) };
    payload = swap(payload, ids);
    spaceId = ids[spaceId] ?? spaceId;
    id = ids[id] ?? id;
  }
  const p = payload as { type: string; fields?: Fields };
  // A copy's own ID key: the old one is the other members' too.
  if (p.type === 'list') payload = { ...p, fields: { ...p.fields, idKey: undefined } };
  return `${spaceId} ${DERIVED.has(p.type) ? '' : id} ${canonicalJson(JSON.parse(JSON.stringify(payload)))}`;
}

/** What of `want` isn't in `have` */
function missing(want: string[], have: string[]) {
  const left = new Map<string, number>();
  for (const l of have) left.set(l, (left.get(l) ?? 0) + 1);
  return want.filter((l) => {
    const n = left.get(l) ?? 0;
    left.set(l, n - 1);
    return n < 1;
  });
}

/** All of a record, as it is */
const whole = (r: LocalRecord) => `${r.id} ${r.spaceId} ${r.keyId} ${canonicalJson(r.payload)}`;

/** The same records; a failure shows only those that differ. */
const expectEqual = (now: string[], want: string[]) =>
  expect({ gone: missing(want, now), added: missing(now, want) }).toEqual({ gone: [], added: [] });

/** Everything of the backup that should be here is, exactly as it was. */
function expectBack(records: LocalRecord[], now: LocalRecord[], c: Restored) {
  const want = records.filter((r) => !INTENDED.some((i) => i.out(r, c)));
  const have = now.map((r) => line(r));
  const gone = missing(
    want.map((r) => line(r, c)),
    have,
  );
  // With what's here instead: another version of the record, or another record's place taken.
  const extra = missing(
    have,
    want.map((r) => line(r, c)),
  );
  const near = gone.map((l) => extra.filter((e) => e.includes(l.split(' ')[1] || 'nothing')));
  expect({ gone, near }).toEqual({ gone: [], near: [] });
}

/** Every attachment here opens on another device and is, byte for byte, the file it was. */
async function expectFiles(user: Person, records: LocalRecord[]) {
  const device = await user.device();
  await device.sync();
  let n = 0;
  for (const r of records) {
    const entries = (fieldsOf(r).attachments ?? {}) as Record<
      string,
      { fields?: { name: string; key: string; deletedAt?: string | null } }
    >;
    if (fieldsOf(r).deletedAt && typeOf(r) === 'comment') continue;
    for (const [id, { fields: f }] of Object.entries(entries)) {
      if (!f || f.deletedAt) continue;
      const data = await readAttachment(device, r.spaceId, id, f.key).catch((err: unknown) => {
        throw new Error(`${f.name} of ${typeOf(r)} ${r.id} can't be read`, { cause: err });
      });
      expect(Buffer.from(data).equals(Buffer.from(bytesOf(f.name))), f.name).toBe(true);
      n++;
    }
  }
  return n;
}

/**
 * Every text somebody wrote (random-account.ts gives each its own token), but the history's and
 * those of files and checklist lines taken out of a task: a move leaves them behind.
 */
const texts = (records: LocalRecord[]) => {
  const live = (key: string, v: unknown) =>
    key && (v as { fields?: Fields } | null)?.fields?.deletedAt ? undefined : v;
  return new Set(
    records
      .filter((r) => typeOf(r) !== 'log')
      // (Its line breaks as spaces: `\\ntext-m1` is no word of its own.)
      .map((r) => JSON.stringify(r.payload, live).replaceAll('\\n', ' '))
      .flatMap((l) => l.match(/\b[a-z]+-[mfo]\d+\b/g) ?? []),
  );
};

/** The texts of tasks and comments that more than one of them has */
const doubles = (records: LocalRecord[]) => {
  const seen = new Set<string>();
  const out = new Set<string>();
  for (const r of records.filter((r) => ['item', 'comment'].includes(typeOf(r))))
    for (const t of texts([r])) (seen.has(t) ? out : seen).add(t);
  return out;
};

/** In the trash, itself or with its task */
const trashed = (records: LocalRecord[]) => {
  const gone = new Set(records.filter((r) => fieldsOf(r).deletedAt).map((r) => r.id));
  return records.filter(
    (r) => gone.has(r.id) || (typeOf(r) === 'comment' && gone.has(fieldsOf(r).item as string)),
  );
};

/**
 * After syncing, nothing waits, a new device has the same, and no text (of what was `restored`)
 * went on the way, but those that `may`.
 */
async function expectSynced(user: Person, restored?: LocalRecord[], may = new Set<string>()) {
  const before = texts(restored ?? (await all(user.engine)));
  const device = await user.device();
  // A new device brings a subtask left behind over to its parent's list: this one hears of it.
  for (let i = 0; i < 3; i++) {
    await user.housekeeping();
    await device.sync();
  }
  const here = await all(user.engine);
  expect(here.filter((r) => r.dirty).map(whole)).toEqual([]);
  expectEqual((await all(device)).map(whole), here.map(whole));
  const now = texts(here);
  expect([...before].filter((t) => !now.has(t) && !may.has(t))).toEqual([]);
}

/** Where a restore for `to` that gave these IDs put the backup's lists */
function restoredTo(b: Backup, to: string, ids: Pick<Restored, 'spaces' | 'items'>): Restored {
  const { from } = b;
  const lists = [...new Set(b.records.map((r) => r.spaceId))].filter((s) => s !== from);
  const copied = (s: string) =>
    from === to ? (ids.spaces[s] ?? s) !== s : s in ids.spaces && !b.owns(s);
  return {
    from,
    to,
    ...ids,
    copies: new Set(lists.filter(copied)),
    left: new Set(lists.filter((s) => !(s in ids.spaces))),
    empty: new Set(b.records.map(keyOf).filter((s) => s && !lists.includes(s))),
    join: false,
    joined: new Set(),
  };
}

async function restore(
  b: Backup,
  a: Alone,
  into: Person,
  o: { join?: boolean; synced?: () => Promise<void> } = {},
) {
  const { engine } = into;
  const were = new Set((await all(engine)).map((r) => r.spaceId));
  // Which lists may stay out, by what the account says before the restore: only those the user is
  // still in and may just view, or before the first sync those that weren't theirs.
  const pulled = (await engine.storage.getMeta('spaces')) !== undefined;
  const roles = new Map((await engine.spaces()).map((l) => [l.id, l.role]));
  const stayOut = [...new Set(b.records.map((r) => r.spaceId))].filter(
    (l) => into.id === b.from && l !== b.from && (pulled ? roles.get(l) === 'viewer' : !b.owns(l)),
  );
  const again = new Set(Object.values((await engine.movedIds(b.from)) ?? {}));
  const real = engine.restoreBackup.bind(engine);
  // The server takes no file into a list the user only views, not even one it has (403, no 409).
  // The app counts it as failed; the file is there (`expectFiles`).
  const { put } = engine.files;
  let viewed = 0;
  engine.files.put = async (...args) => {
    await put(...args).catch((err: unknown) => {
      if (a.world.roleOf(args[0], into.id) === 'viewer') viewed++;
      throw err;
    });
  };
  let ids: Pick<Restored, 'spaces' | 'items'> = { spaces: {}, items: {} };
  engine.restoreBackup = async (...args) => (ids = await real(...args)) as never;
  const out = await restoreFrom(b.file, engine, null, o.synced ?? (() => engine.sync()), {
    ...(into.masterKey === a.me.masterKey ? {} : { masterKey: b.masterKey }),
    ...(o.join ? { join: true } : {}),
  });
  engine.restoreBackup = real;
  engine.files.put = put;
  expect(out.failedFiles).toBe(viewed);
  const c = restoredTo(b, into.id, ids);
  expect([...c.left].filter((l) => !stayOut.includes(l))).toEqual([]);
  c.join = !!o.join;
  c.joined = new Set(
    Object.keys(ids.spaces).filter(
      (s) => s !== b.from && o.join && were.has(ids.spaces[s]!) && !again.has(ids.spaces[s]!),
    ),
  );
  return { out, c };
}

/** Restored once more, nothing changes. */
async function expectSame(
  b: Backup,
  a: Alone,
  into: Person,
  o?: { join?: boolean; played?: boolean },
) {
  const before = (await all(into.engine)).map(whole);
  const { out } = await restore(b, a, into, o);
  const after = (await all(into.engine)).map(whole);
  expectEqual(after, before);
  // (Two count that change nothing: a routine's log comes in under its old ID and joins the one
  // here; and what was in the trash and is gone since comes back only until the next sync.
  // After more changes also what was moved: it comes in under its old ID and joins what it became.)
  if (o?.played) return;
  const counted = b.records.filter((r) => typeOf(r) === 'habitLog').length;
  expect(out.restored).toBeLessThanOrEqual(counted + trashed(b.records).length);
}

/**
 * Accounts that failed once, played every time beside the random ones: what each was about goes
 * next to it.
 */
const SEEDS: number[] = [
  2018544691, // Without a server: moved to another list, then deleted for good: it stayed away
  18, // Trashed in the backup and deleted for good since; a comment deleted, then its note moved
  30, // Someone invited to a list that was deleted for good since, and came back as a copy
  21, // A task moved since: it isn't made a second time
  1452512361, // …and a file taken out of it before stays behind
  260771540, // A list trashed in the backup, deleted for good since
  1334121280, // A friend's list they deleted since: a copy, with its files
  704783652, // A subtask in the trash whose task is in another list
  24, // A file in a friend's list that's only viewed by now
  692690240, // A list deleted for good whose deletion hadn't gone out: it stayed away
  600242597, // A list deleted for good in the account it's restored into
  1539858410, // A note moved and then renamed: the new name stays
];

/** …those of them about a backup that nothing was changed after */
const UNCHANGED = [18, 1334121280, 704783652, 24];

/** `ACCOUNT=<seed>` (a failure's counterexample) plays that one instead, and no other. */
const only = process.env.ACCOUNT ? [Number(process.env.ACCOUNT)] : null;

/** Plays `check` on an account of each seed. */
const eachAccount = (runs: number, seeds: number[], check: (a: Account) => Promise<void>) =>
  each(runs, seeds, account, check);

const each = <A extends Alone>(
  runs: number,
  seeds: number[],
  make: (seed: number) => Promise<A>,
  check: (a: A) => Promise<void>,
) => {
  const random = fuzz<[number]>(runs);
  const played = only ?? seeds;
  return fc.assert(
    fc.asyncProperty(fc.nat(2 ** 31 - 1), async (seed) => {
      const a = await make(seed);
      try {
        await check(a);
      } finally {
        a.host.end();
      }
    }),
    // A smaller seed isn't a smaller account.
    {
      ...random,
      endOnFailure: true,
      examples: played.map((s) => [s] as [number]),
      // (fast-check counts the examples among the runs.)
      numRuns: played.length + (only ? 0 : random.numRuns!),
    },
  );
};

/**
 * Restored after more changes: everything newer stays, what's gone comes back, and all of it syncs
 * (without a server: to the one it gets later). `first`: what it came to when the backup joined
 * this other account.
 */
async function expectNewer(
  b: Backup,
  a: Alone,
  synced: () => Promise<void>,
  into: Person = a.me,
  first?: Restored,
) {
  const before = await all(into.engine);
  let now: LocalRecord[] = [];
  const { c } = await restore(b, a, into, {
    ...(first ? { join: true } : {}),
    synced: async () => {
      now = await all(into.engine);
      await synced();
    },
  });
  if (first) c.joined = first.joined;
  /** What a record of the backup is called here before this restore */
  const as = (id: string) => first?.spaces[id] ?? first?.items[id] ?? id;
  // Everything here came after the backup: a restore never takes a newer value back.
  // (What was left about a list deleted for good is about its copy, now that it's back.)
  const here = new Set(before.map((r) => r.id));
  const back = Object.fromEntries(
    Object.entries(c.spaces)
      .map(([s, to]) => [as(s), to] as const)
      .filter(([s]) => !here.has(s)),
  );
  const about = (r: LocalRecord) => ({ ...r, payload: swap(r.payload, back) }) as LocalRecord;
  expect(missing(before.map(about).map(whole), now.map(about).map(whole))).toEqual([]);
  // Moved since: here in another list under another ID, with its comments.
  const former = new Set(before.flatMap((r) => (fieldsOf(r).formerIds as string[]) ?? []));
  // (A routine keeps no old ID: it's known by its name.)
  const routines = (rs: LocalRecord[]) => rs.filter((r) => typeOf(r) === 'habit');
  const names = new Set(routines(before).map((r) => fieldsOf(r).name));
  for (const r of routines(b.records))
    if (!here.has(as(r.id)) && names.has(fieldsOf(r).name)) former.add(as(r.id));
  const moved = (r: LocalRecord) => {
    const { item, habit } = fieldsOf(r) as { item?: string; habit?: string };
    return [r.id, item, habit].some((id) => id && (former.has(id) || former.has(as(id))));
  };
  // (Those with an ID made from another account's keys: a routine's log and own parts go with it.)
  const isHere = (r: LocalRecord) => {
    if (!first || !DERIVED.has(typeOf(r))) return here.has(as(r.id));
    const { habit } = fieldsOf(r) as { habit?: string };
    return !habit || here.has(as(habit));
  };
  expectBack(
    b.records.filter((r) => !isHere(r) && !moved(r)),
    now,
    c,
  );
  // Two things of the backup don't stay: what was in the trash in it already and has been
  // deleted for good since; and of a task moved since (it's here, in another list under
  // another ID) what has been changed, or a comment of it deleted (`copies_of_revived`).
  const stays = texts(before);
  const goes = texts([...trashed(now), ...now.filter(moved)].filter((r) => !here.has(r.id)));
  await expectSynced(into, now, goes.difference(stays));
  // Nothing is there twice that wasn't.
  const twice = new Set([...doubles(b.records), ...doubles(before)]);
  expect([...doubles(await all(into.engine))].filter((t) => !twice.has(t))).toEqual([]);
  await expectFiles(into, await all(into.engine));
}

describe('a backup restored', () => {
  it('into the same account on an empty server: before its first sync', () =>
    eachAccount(1, UNCHANGED, async (a) => {
      const b = await backup(a);
      const me = await new World().user('me', { as: a.me });
      const { c } = await restore(b, a, me);
      expect(c.copies.size).toBe(0);
      expectBack(b.records, await all(me.engine), c);
      await expectSynced(me);
      await expectFiles(me, await all(me.engine));
      // Now the server says which lists the user is in: other people's come as copies.
      const second = await restore(b, a, me);
      expectBack(
        b.records.filter((r) => second.c.copies.has(r.spaceId)),
        await all(me.engine),
        second.c,
      );
      await expectSame(b, a, me);
    }));

  it('into the same account on an empty server: after a sync', () =>
    eachAccount(1, UNCHANGED, async (a) => {
      const b = await backup(a);
      const me = await new World().user('me', { as: a.me });
      await me.engine.sync();
      const { c } = await restore(b, a, me);
      expect(c.left.size).toBe(0);
      expectBack(b.records, await all(me.engine), c);
      await expectSynced(me);
      await expectFiles(me, await all(me.engine));
      await expectSame(b, a, me);
    }));

  it('into another account that’s empty', () =>
    eachAccount(1, UNCHANGED, async (a) => {
      const b = await backup(a);
      const other = await new World().user('other');
      const { c } = await restore(b, a, other);
      expectBack(b.records, await all(other.engine), c);
      await expectSynced(other);
      await expectFiles(other, await all(other.engine));
      await expectSame(b, a, other);
    }));

  it('into another account with data of its own, which it changes nothing of', () =>
    eachAccount(1, UNCHANGED, async (a) => {
      const b = await backup(a);
      const other = await new World().user('other');
      const player = new RandomUser(other.engine, a.rand, a.host.clock, 'o');
      await player.start(25);
      await other.housekeeping();
      await player.play(8);
      const had = await all(other.engine);
      // (The key and owner of a list deleted for good there go with the next sync.)
      const lists = new Set(had.map((r) => r.spaceId));
      const of = (r: LocalRecord) =>
        keyOf(r) || (typeOf(r) === 'owner' && (fieldsOf(r).list as string)) || r.spaceId;
      const before = had.filter((r) => lists.has(of(r)));
      const { c } = await restore(b, a, other, { join: true });
      expect(c.joined.size).toBe(2);
      const now = await all(other.engine);
      expect(missing(before.map(whole), now.map(whole))).toEqual([]);
      expectBack(b.records, now, c);
      await expectSynced(other);
      await expectFiles(other, await all(other.engine));
      await expectSame(b, a, other, { join: true });
    }));

  it('into another account a second time, after more changes there', () =>
    eachAccount(4, SEEDS, async (a) => {
      const b = await backup(a);
      const other = await new World().user('other');
      const player = new RandomUser(other.engine, a.rand, a.host.clock, 'o');
      await player.start(10);
      const { c } = await restore(b, a, other, { join: true });
      await player.play(30);
      await expectNewer(b, a, () => other.engine.sync(), other, c);
      await expectSame(b, a, other, { join: true, played: true });
    }));

  it('into the same account after more changes: what’s newer stays, what’s gone comes back', () =>
    eachAccount(4, SEEDS, async (a) => {
      const b = await backup(a);
      // Another device of theirs, which last synced before all of it.
      const old = await a.me.device();
      await old.sync();
      await a.mine.play(12);
      await a.sync(1);
      await a.theirs.play(8);
      await a.sync(1);
      await a.mine.play(12);
      // (It hears of the backup's lists while it still has what they stand for.)
      await expectNewer(b, a, async () => {
        await a.me.engine.sync();
        await old.sync();
      });
      await old.sync();
      expectEqual((await all(old)).map(whole), (await all(a.me.engine)).map(whole));
    }));

  it('into the same profile without a server, after more changes', () =>
    each(4, SEEDS, alone, async (a) => {
      const b = await backup(a);
      await a.mine.play(35);
      await expectNewer(b, a, async () => {
        throw new Error('no server');
      });
    }));
});

/**
 * The native apps' core as a program (crates/ensydo-core-uniffi/examples/backup_device.rs):
 * `BACKUP_DEVICE` is where it was built, else this is skipped.
 */
const DEVICE = process.env.BACKUP_DEVICE;

/** A phone without a server that starts from the backup: what it holds then, and its own backup */
async function phone(b: Backup, a: Alone) {
  const dir = await mkdtemp(join(tmpdir(), 'ensydo-backup-'));
  const userId = crypto.randomUUID();
  const json = async (name: string) =>
    JSON.parse(await readFile(join(dir, name), 'utf8')) as unknown;
  // `files/<list>/<file>/<task>` of the zip is `<list>.<file>.<task>` on the disk.
  const flat = (name: string) => name.replace(/^files\//, '').replaceAll('/', '.');
  const entries = unzipSync(new Uint8Array(await b.file.arrayBuffer()));
  try {
    await mkdir(join(dir, 'in'));
    for (const [name, data] of Object.entries(entries)) {
      const as = { 'backup.json': 'm.json', 'records.msgpack': 'r.msgpack' }[name];
      await writeFile(join(dir, 'in', as ?? flat(name)), data);
    }
    const start = {
      recoveryKey: b.recoveryKey,
      storageKey: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'),
      userId,
      now: a.host.clock.now,
      seed: [...crypto.getRandomValues(new Uint8Array(32))],
    };
    await writeFile(join(dir, 'start.json'), JSON.stringify(start));
    await promisify(execFile)(DEVICE!, [dir]);
    const ids = (await json('restored.json')) as Pick<Restored, 'spaces' | 'items'>;
    const records = ((await json('records.json')) as LocalRecord[]).filter((r) => r.payload);
    const files: Record<string, Uint8Array> = {};
    const read = async (name: string) => new Uint8Array(await readFile(join(dir, 'out', name)));
    for (const name of await readdir(join(dir, 'out')))
      if (name.split('.').length === 3)
        files[`files/${name.replaceAll('.', '/')}`] = await read(name);
    const zip = zipSync(
      {
        'backup.json': await read('m.json'),
        'records.msgpack': await read('r.msgpack'),
        ...files,
      },
      { level: 0 },
    );
    const file = new Blob([zip], { type: 'application/zip' });
    const { manifest } = await readHead(file);
    const own: Backup = {
      from: userId,
      owns: () => true,
      file,
      recoveryKey: b.recoveryKey,
      masterKey: await backupKey(manifest, b.recoveryKey),
      records,
    };
    return { c: restoredTo(b, userId, ids), own };
  } finally {
    await rm(dir, { recursive: true });
  }
}

describe.skipIf(!DEVICE)('a web backup', () => {
  it('opened on a phone, and the phone’s own backup back on the web', () =>
    eachAccount(1, UNCHANGED, async (a) => {
      const b = await backup(a);
      const { c, own } = await phone(b, a);
      expectBack(b.records, own.records, c);
      const web = await new World().user('web');
      const back = await restore(own, a, web);
      expectBack(own.records, await all(web.engine), back.c);
      await expectSynced(web);
      // (Every file of a task there opens: the phone left none out.)
      await expectFiles(web, await all(web.engine));
      await expectSame(own, a, web);
    }));
});
