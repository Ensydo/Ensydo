/**
 * What the tests of random accounts through a backup share (zrVb0iBW: backup-roundtrip and
 * backup-devices.property.test.ts): the accounts, a backup and its restore with the app's own
 * code, and what has to be true after one. A test file using this mocks `native/platform` itself.
 */
import {
  canonicalJson,
  generateRecoveryKey,
  inviteToList,
  occurrenceRecordId,
  parsePayload,
  readAttachment,
  wrapWithRecoveryKey,
  type LocalRecord,
  type SyncEngine,
} from '@ensydo/kernel';
import { fuzz } from '@ensydo/test-support/fuzz';
import { bytesOf, random, RandomUser, seededHost } from '@ensydo/test-support/random-account';
import { World, type Person } from '@ensydo/test-support/test-world';
import fc from 'fast-check';
import { expect, vi } from 'vitest';
import { backupKey, makeBackup, readHead, restoreFrom } from '../backup';
import type { EnsydoDb } from '../storage';

vi.stubGlobal('navigator', { storage: { estimate: async () => ({ quota: 1e9, usage: 0 }) } });

export type Fields = Record<string, unknown>;
export const typeOf = (r: LocalRecord) => (r.payload as { type?: string } | null)?.type ?? '';
export const fieldsOf = (r: LocalRecord) => (r.payload as { fields?: Fields } | null)?.fields ?? {};
export const all = async (e: SyncEngine) => (await e.storage.all()).filter((r) => r.payload);

/** Me with a random account, and a friend: a list of mine shared, two of theirs, one to read only */
export async function account(seed: number, steps = 60) {
  const rand = random(seed);
  const host = seededHost(rand);
  const world = new World();
  const me = await world.user('me');
  const friend = await world.user('friend');
  const mayWrite = (user: Person) => (space: string) => world.roleOf(space, user.id) !== 'viewer';
  const owns = (user: Person) => (space: string) => {
    const role = world.roleOf(space, user.id);
    // Not on the server yet: made here.
    return !role || role === 'owner';
  };
  const player = (user: Person, name: string) =>
    new RandomUser(user.engine, rand, host.clock, name, mayWrite(user), true, owns(user));
  const mine = player(me, 'm');
  const theirs = player(friend, 'f');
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
export type Account = Awaited<ReturnType<typeof account>>;

/** Someone without a server: everything waits on the device, deletions too */
export async function alone(seed: number) {
  const rand = random(seed);
  const host = seededHost(rand);
  const world = new World();
  const me = await world.user('me');
  const mine = new RandomUser(me.engine, rand, host.clock, 'm', undefined, false);
  await mine.start(50);
  return { rand, host, world, me, mine };
}
export type Alone = Pick<Account, keyof Awaited<ReturnType<typeof alone>>>;

/** What `from` (a device of `a.me`) holds now, as its backup */
export async function backup(a: Alone, from: Person = a.me) {
  // (The last change's history is written right behind it, and the file would have it.)
  await from.engine.historyWritten();
  const here = await all(from.engine);
  // Another device may have deleted a file for good, or its list, which this one hasn't heard of
  // yet: the server gives out no files of a list one isn't in.
  const reads = (space: string) => space === a.me.id || !!a.world.roleOf(space, a.me.id);
  const gone = here
    .filter((r) => !(typeOf(r) === 'comment' && fieldsOf(r).deletedAt))
    .flatMap((r) =>
      Object.entries((fieldsOf(r).attachments ?? {}) as Record<string, { fields?: Fields }>)
        .filter(([, f]) => f.fields && !f.fields.deletedAt)
        .map(([id]) => ({ id, space: r.spaceId, at: `${r.spaceId}/${id}` })),
    )
    .filter((f) => !reads(f.space) || !a.world.files.has(f.at));
  const keys = new Set(here.map(keyOf));
  // The last lines of the history of a list deleted for good: its key went with it.
  const lost = (r: LocalRecord) =>
    typeOf(r) === 'log' && r.spaceId !== a.me.id && !keys.has(r.spaceId);
  const recoveryKey = await generateRecoveryKey();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const made = await makeBackup(
    {
      engine: from.engine,
      db: null,
      userId: a.me.id,
      recovery: await wrapWithRecoveryKey(a.me.masterKey, recoveryKey),
      files: true,
    },
    (c) => void parts.push(c.slice()),
  );
  expect(made).toMatchObject({ missing: gone.length, skipped: here.filter(lost).length });
  const file = new Blob(parts, { type: 'application/zip' });
  const { manifest } = await readHead(file);
  return {
    from: a.me.id,
    owns: (s: string) => (a.world.roleOf(s, a.me.id) ?? 'owner') === 'owner',
    file,
    recoveryKey,
    masterKey: await backupKey(manifest, recoveryKey),
    records: here.filter((r) => !lost(r)),
    /**
     * The files it said it couldn't get, gone from the server when it was made: with the list that
     * still has it, if that's one its maker isn't in
     */
    lacks: new Map(gone.map((f) => [f.id, a.world.files.has(f.at) ? f.space : null])),
  };
}

export type Backup = Awaited<ReturnType<typeof backup>>;

/** What a restore came to: where the backup's lists and records went, and whose it is now */
export interface Restored {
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
  /**
   * Deleted for good here before, which the server hadn't heard yet: when each was last put in the
   * trash or taken out of it (`QueuedPurge.trashed`)
   */
  deleted: Map<string, string>;
  /** …and all of those, with the comments that went with their task (never in the trash themselves) */
  queued: Set<string>;
}

/**
 * What a restore leaves out or changes on purpose, and why. Whatever isn't in here has to come
 * back exactly as it was.
 */
export const INTENDED: {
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
export const keyOf = (r: LocalRecord) =>
  typeOf(r) === 'key' ? (r.payload as unknown as { spaceId: string }).spaceId : '';

/** Every string naming an old ID names the new one, in `joined` (who takes part) the keys too. */
export function swap(x: unknown, ids: Record<string, string>): unknown {
  if (typeof x === 'string') return ids[x] ?? x;
  if (Array.isArray(x)) return x.map((v) => swap(v, ids));
  if (x && typeof x === 'object')
    return Object.fromEntries(
      Object.entries(x).map(([k, v]) => {
        const now = swap(v, ids);
        return [k, k === 'joined' ? renamedKeys(now, ids) : now];
      }),
    );
  return x;
}
const renamedKeys = (x: unknown, ids: Record<string, string>) =>
  x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.entries(x).map(([k, v]) => [ids[k] ?? k, v]))
    : x;

/** These have an ID worked out from the user's keys and what they're about: another account's differ. */
export const DERIVED = new Set([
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

/** A record of the backup under the IDs it came back with */
function asRestored(r: LocalRecord, c: Restored) {
  const ids = { ...c.spaces, ...c.items, ...(c.from === c.to ? {} : { [c.from]: c.to }) };
  return {
    id: ids[r.id] ?? r.id,
    spaceId: ids[r.spaceId] ?? r.spaceId,
    payload: swap(r.payload, ids),
  };
}

/** A record as one line to compare: where it is, its ID, all it holds */
export function line(r: LocalRecord, c?: Restored): string {
  const { id, spaceId, payload: renamed } = c ? asRestored(r, c) : r;
  let payload: unknown = renamed;
  const p = payload as { type: string; fields?: Fields };
  // A copy's own ID key: the old one is the other members' too.
  if (p.type === 'list') payload = { ...p, fields: { ...p.fields, idKey: undefined } };
  return `${spaceId} ${DERIVED.has(p.type) ? '' : id} ${canonicalJson(JSON.parse(JSON.stringify(payload)))}`;
}

/** What of `want` isn't in `have` */
export function missing(want: string[], have: string[]) {
  const left = new Map<string, number>();
  for (const l of have) left.set(l, (left.get(l) ?? 0) + 1);
  return want.filter((l) => {
    const n = left.get(l) ?? 0;
    left.set(l, n - 1);
    return n < 1;
  });
}

/** All of a record, as it is */
export const whole = (r: LocalRecord) =>
  `${r.id} ${r.spaceId} ${r.keyId} ${canonicalJson(r.payload)}`;

/** A record's values, those of its entries too, each with its time */
export function values(payload: unknown, at = ''): Map<string, { value: string; time: string }> {
  const p = payload as { t?: string; ts?: Record<string, string>; fields?: Fields };
  const out = new Map<string, { value: string; time: string }>();
  for (const [name, v] of Object.entries(p.fields ?? {})) {
    const entries =
      v &&
      typeof v === 'object' &&
      Object.values(v).every((e) => (e as { fields?: object }).fields);
    if (entries && !Array.isArray(v) && Object.keys(v).length)
      for (const [id, e] of Object.entries(v))
        for (const [k, x] of values(e, `${at}${name}/${id}/`)) out.set(k, x);
    else out.set(at + name, { value: JSON.stringify(v), time: p.ts?.[name] ?? p.t ?? '' });
  }
  return out;
}

/** What says of a value in a file or line of a task whether that was taken out of it */
export const entryEnd = (k: string) =>
  k.includes('/') ? `${k.slice(0, k.lastIndexOf('/') + 1)}deletedAt` : undefined;

/** The files and lines taken out of a record, each with when, as one name for it */
export const takenOutOf = (r: LocalRecord) =>
  new Map(
    [...values(r.payload)]
      .filter(([k, v]) => entryEnd(k) === k && v.value !== 'null')
      .map(([k, v]) => [k, `${r.id} ${k} ${v.time}`]),
  );

/** …everything that's taken out on any of these devices */
export async function allTakenOut(engines: SyncEngine[]) {
  const out = new Set<string>();
  for (const e of engines)
    for (const r of await all(e)) for (const o of takenOutOf(r).values()) out.add(o);
  return out;
}

/** A task's name or a comment's text, under this ID of it */
export const titled = (id: string, r: LocalRecord) => {
  const title = values(r.payload).get(typeOf(r) === 'comment' ? 'body' : 'title');
  return title ? `${id} ${title.value}` : '';
};

/** The same records; a failure shows only those that differ. */
export const expectEqual = (now: string[], want: string[]) =>
  expect({ gone: missing(want, now), added: missing(now, want) }).toEqual({ gone: [], added: [] });

/**
 * Whether a record that was deleted for good here is back over that deletion: as in the backup, only
 * that it isn't in the trash has a time after the one it was put there (`merge::out_of_trash`).
 */
function isBackOver(r: LocalRecord, now: Map<string, LocalRecord>, c: Restored) {
  const { id, spaceId, payload } = asRestored(r, c);
  const since = c.deleted.get(id);
  const here = now.get(id);
  if (!since || !here || here.spaceId !== spaceId || typeOf(here) !== typeOf(r)) return false;
  const [want, is] = [values(payload), values(here.payload)];
  const [was, at] = [want.get('deletedAt'), is.get('deletedAt')];
  for (const v of [want, is]) v.delete('deletedAt');
  /** The type, the schema and the like */
  const rest = (p: unknown) => canonicalJson({ ...(p as object), fields: null, t: null, ts: null });
  return (
    (!was || was.value === 'null') &&
    at?.value === 'null' &&
    at.time > since &&
    rest(payload) === rest(here.payload) &&
    is.size === want.size &&
    [...want].every(([k, v]) => is.get(k)?.value === v.value && is.get(k)?.time === v.time)
  );
}

/** Everything of the backup that should be here is, exactly as it was. */
export function expectBack(records: LocalRecord[], now: LocalRecord[], c: Restored) {
  const byId = new Map(now.map((r) => [r.id, r]));
  const want = records.filter((r) => !INTENDED.some((i) => i.out(r, c)) && !isBackOver(r, byId, c));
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

/**
 * Every attachment here opens on another device and is, byte for byte, the file it was.
 * `mayLack`: records whose files the server may never have got.
 */
export async function expectFiles(
  user: Person,
  records: LocalRecord[],
  mayLack: (r: LocalRecord, file: string) => Promise<boolean> = async () => false,
) {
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
      const data = await readAttachment(device, r.spaceId, id, f.key).catch(
        async (err: unknown) => {
          if (await mayLack(r, id)) return null;
          throw new Error(`${f.name} of ${typeOf(r)} ${r.id} can't be read`, { cause: err });
        },
      );
      if (!data) continue;
      expect(Buffer.from(data).equals(Buffer.from(bytesOf(f.name))), f.name).toBe(true);
      n++;
    }
  }
  return n;
}

/** The texts in a value's JSON, whole: `text-m1` isn't in `text-m12`. */
// (Its line breaks as spaces: `\\ntext-m1` is no word of its own.)
const tokens = (json: string) => json.replaceAll('\\n', ' ').match(/\b[a-z]+-[a-z]\d+\b/g) ?? [];

/**
 * Every text somebody wrote (random-account.ts gives each its own token), but the history's and
 * those of files and checklist lines taken out of a task: a move leaves them behind.
 */
export const texts = (records: LocalRecord[]) => {
  const live = (key: string, v: unknown) =>
    key && (v as { fields?: Fields } | null)?.fields?.deletedAt ? undefined : v;
  return new Set(
    records
      .filter((r) => typeOf(r) !== 'log')
      .flatMap((r) => tokens(JSON.stringify(r.payload, live))),
  );
};

/** The texts of tasks and comments that more than one of them has */
export const doubles = (records: LocalRecord[]) => {
  const seen = new Set<string>();
  const out = new Set<string>();
  for (const r of records.filter((r) => ['item', 'comment'].includes(typeOf(r))))
    for (const t of texts([r])) (seen.has(t) ? out : seen).add(t);
  return out;
};

/** A record's ID, and those it had before it was moved */
const idsOf = (r: LocalRecord) => [r.id, ...((fieldsOf(r).formerIds as string[]) ?? [])];

/** The ID of the done copy that ticking a repeating task as it is now leaves; null: none would */
export const copyOfDay = async (r: LocalRecord) => {
  const { start, repeat } = fieldsOf(r) as { start?: { date?: string }; repeat?: unknown };
  if (typeOf(r) !== 'item' || !repeat || !start?.date) return null;
  return occurrenceRecordId(r.id, start.date, values(r.payload).get('start')!.time);
};

/** Lines of notes by their word: the task, and the day it was on (`copyOfDay`) where they were written */
export type WrittenOn = Map<string, { task: string; day: string }>;

/**
 * The words of `records` that are twice as they're meant to be: a line of a note written on a device
 * that hadn't heard the repeating task was ticked elsewhere. It's for the day that was finished, so it
 * goes into that day's done copy, and it's in the task that goes on (`with_texts_of`, receive.rs).
 * Only a line, in those two and nowhere else.
 */
export const linesOfDay = (records: LocalRecord[], written: WrittenOn) => {
  const out = new Set<string>();
  for (const t of doubles(records)) {
    const on = written.get(t);
    const having = records.filter(
      (r) => ['item', 'comment'].includes(typeOf(r)) && texts([r]).has(t),
    );
    if (!on || having.length !== 2) continue;
    const task = having.find((r) => fieldsOf(r).repeat && !fieldsOf(r).completedAt);
    const copy = having.find((r) => r !== task && !fieldsOf(r).repeat && fieldsOf(r).completedAt);
    const inNote = (r: LocalRecord) => {
      const { body, ...rest } = fieldsOf(r);
      const but = { ...r, payload: { ...r.payload, fields: rest } } as LocalRecord;
      return String(body ?? '').includes(t) && !texts([but]).has(t);
    };
    if (!task || !copy || !having.every(inNote)) continue;
    if (idsOf(task).includes(on.task) && idsOf(copy).includes(on.day)) out.add(t);
  }
  return out;
};

/** In the trash, itself or with its task */
export const trashed = (records: LocalRecord[]) => {
  const gone = new Set(records.filter((r) => fieldsOf(r).deletedAt).map((r) => r.id));
  return records.filter(
    (r) => gone.has(r.id) || (typeOf(r) === 'comment' && gone.has(fieldsOf(r).item as string)),
  );
};

/**
 * After syncing, nothing waits, a new device has the same, and no text (of what was `restored`)
 * went on the way, but those that `may`.
 */
export async function expectSynced(
  user: Person,
  restored?: LocalRecord[],
  may = new Set<string>(),
  /** Which of those that went may, too */
  replaced?: () => Promise<Set<string>>,
) {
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
  const gone = [...before].filter((t) => !now.has(t) && !may.has(t));
  const newer = gone.length ? await replaced?.() : undefined;
  expect(gone.filter((t) => !newer?.has(t))).toEqual([]);
}

/** Where a restore for `to` that gave these IDs put the backup's lists */
export function restoredTo(
  b: Backup,
  to: string,
  ids: Pick<Restored, 'spaces' | 'items'>,
): Restored {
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
    deleted: new Map(),
    queued: new Set(),
  };
}

/** Someone on a device that keeps files, as the app does (`cache`) */
export type Keeper = Person & { files?: EnsydoDb };

/** What a device keeps of files: the part of the app's database that a restore writes to */
export function fileCache() {
  const kept = new Map<string, { id: string; data: Uint8Array }>();
  const files = {
    get: async (id: string) => kept.get(id),
    put: async (f: { id: string; data: Uint8Array }) => void kept.set(f.id, f),
  };
  return { files } as unknown as EnsydoDb;
}

export async function restore(
  b: Backup,
  a: Alone,
  into: Keeper,
  o: { join?: boolean; synced?: () => Promise<void> } = {},
) {
  const { engine } = into;
  const were = new Set((await all(engine)).map((r) => r.spaceId));
  const queued = ((await engine.storage.getMeta('purges')) as string | undefined) ?? '[]';
  const purges = JSON.parse(queued) as { id: string; trashed?: string }[];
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
  const out = await restoreFrom(
    b.file,
    engine,
    into.files ?? null,
    o.synced ?? (() => engine.sync()),
    {
      ...(into.masterKey === a.me.masterKey ? {} : { masterKey: b.masterKey }),
      ...(o.join ? { join: true } : {}),
    },
  );
  engine.restoreBackup = real;
  engine.files.put = put;
  expect(out.failedFiles).toBe(viewed);
  const c = restoredTo(b, into.id, ids);
  expect([...c.left].filter((l) => !stayOut.includes(l))).toEqual([]);
  c.join = !!o.join;
  for (const { id, trashed } of purges) {
    c.queued.add(id);
    if (trashed) c.deleted.set(id, trashed);
  }
  c.joined = new Set(
    Object.keys(ids.spaces).filter(
      (s) => s !== b.from && o.join && were.has(ids.spaces[s]!) && !again.has(ids.spaces[s]!),
    ),
  );
  return { out, c };
}

/** Restored once more, nothing changes. */
export async function expectSame(
  b: Backup,
  a: Alone,
  into: Person,
  o?: { join?: boolean; played?: boolean },
) {
  await into.engine.historyWritten();
  const here = await all(into.engine);
  const before = here.map(whole);
  const { out } = await restore(b, a, into, o);
  const after = (await all(into.engine)).map(whole);
  expectEqual(after, before);
  // (Three count that change nothing: a routine's log comes in under its old ID and joins the one
  // here; what was in the trash and is gone since comes back only until the next sync; and a
  // subtask left behind that moved over to its parent's list comes in under its old ID, with its
  // comments, and joins what it became. After more changes that goes for more than those.)
  if (o?.played) return;
  const ids = new Set(here.map((r) => r.id));
  const former = here.flatMap((r) => (fieldsOf(r).formerIds as string[] | undefined) ?? []);
  const moved = new Set(former.filter((id) => !ids.has(id)));
  const counted = new Set(trashed(b.records));
  for (const r of b.records)
    if (
      typeOf(r) === 'habitLog' ||
      moved.has(r.id) ||
      (typeOf(r) === 'comment' && moved.has(fieldsOf(r).item as string))
    )
      counted.add(r);
  expect(out.restored).toBeLessThanOrEqual(counted.size);
}

/** `ACCOUNT=<seed>` (a failure's counterexample) plays that one instead, and no other. */
export const only = process.env.ACCOUNT ? [Number(process.env.ACCOUNT)] : null;

/** Plays `check` on an account of each seed. */
export const eachAccount = (runs: number, seeds: number[], check: (a: Account) => Promise<void>) =>
  each(runs, seeds, account, check);

export const each = <A extends Alone>(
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
export async function expectNewer(
  b: Backup,
  a: Alone,
  synced: () => Promise<void>,
  into: Person = a.me,
  first?: Restored,
  /**
   * What it hears of only now: texts others have taken out or written over since, those they put
   * somewhere a second time themselves, and records whose files they never got to send
   */
  others?: {
    gone: Set<string>;
    twice: Set<string>;
    /** Lines that may be in a task and in a day of it that was done (`linesOfDay`) */
    written?: WrittenOn;
    mayLack?: (r: LocalRecord, file: string) => Promise<boolean>;
    /** Whether someone gave the task or comment the name or text it has here, under this ID of it */
    called?: (id: string, r: LocalRecord) => boolean;
    /** Lists that may be there twice */
    lists?: (r: LocalRecord) => boolean;
    /** Records someone had deleted for good, or whose month in the trash was over */
    purged?: (r: LocalRecord) => boolean;
  },
  /** Who made changes since the backup */
  players: RandomUser[] = [],
  /** Files and lines someone else had taken out before this restore (`allTakenOut`) */
  out = new Set<string>(),
) {
  // (An edit's history is written right behind it: the last one's isn't the restore's.)
  await into.engine.historyWritten();
  const before = await all(into.engine);
  // Comments this device edited and never sent before they were deleted for good elsewhere
  const edits = new Map(
    (await into.engine.rescued())
      .filter((k) => k.payload.type === 'comment' && !k.context && !k.partial)
      .map((k) => [k.id, k.payload]),
  );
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
  // (Where another device wrote the backup, it may have later changes this one hasn't heard of.)
  const later = new Map(b.records.map((r) => [as(r.id), r]));
  // (The history of a move names a list: where that came back twice, it may name the other copy.)
  const keptLog = (r: LocalRecord, i: LocalRecord, from: LocalRecord) => {
    type Entry = { at: number; item: string; k: string; to?: string; from?: string };
    const [was, is, saved] = [r, i, from].map(
      (x) => (x.payload as unknown as { entries: Entry[] }).entries,
    );
    const named = (e: Entry) => {
      const there = saved!.find((s) => s.at === e.at && s.item === e.item && s.k === e.k);
      const copy = { ...e };
      for (const k of ['to', 'from'] as const)
        if (there?.[k] && c.copies.has(there[k])) copy[k] = c.spaces[there[k]];
      return canonicalJson(copy);
    };
    const all = new Set(is!.map((e) => canonicalJson(e)));
    const same = was!.every((e) => all.has(canonicalJson(e)) || all.has(named(e)));
    return same && was!.length === is!.length ? whole(i) : whole(r);
  };
  const kept = (r: LocalRecord, i: LocalRecord | undefined) => {
    const from = later.get(r.id);
    if (others && from && i && typeOf(r) === 'log') return keptLog(r, i, from);
    if (!others || !from || !i || !('fields' in r.payload!)) return whole(r);
    const [was, is, had] = [r, i, from].map((x) => values(x.payload));
    const odd: string[] = [];
    if (i.spaceId !== r.spaceId || i.keyId !== r.keyId) odd.push('its list or key');
    for (const k of new Set([...was!.keys(), ...is!.keys()])) {
      const [v, saved, got] = [was!.get(k), had!.get(k), is!.get(k)];
      // (Which list it's about is in its ID; this may name any of the list's copies.)
      if (typeOf(r) === 'inviteTimes' && k === 'list') continue;
      // The later one, as it was
      const want = !v || (saved && saved.time > v.time) ? saved : v;
      if (got && want && got.value === want.value && got.time === want.time) continue;
      // Two changes made at once: with what's in either.
      const words = (x = '') => x.replaceAll('\\n', ' ').match(/[\w-]+/g) ?? [];
      const both = new Set(words(got?.value));
      if (saved && v && saved.value !== v.value && words(v.value).every((w) => both.has(w)))
        if (k === 'body' || saved.time === v.time) continue;
      odd.push(`${k}: ${JSON.stringify({ was: v, backup: saved, is: got })}`);
    }
    return odd.length ? `${whole(r)} ${odd.join(', ')}` : whole(i);
  };
  const byId = new Map(now.map((r) => [r.id, about(r)]));
  expect(
    missing(
      before.map((r) => kept(about(r), byId.get(r.id))),
      now.map(about).map(whole),
    ),
  ).toEqual([]);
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
    // (A list that came back as a copy before)
    if (c.copies.has(r.id)) return here.has(c.spaces[r.id]!);
    if (!first || !DERIVED.has(typeOf(r))) return here.has(as(r.id));
    const { habit } = fieldsOf(r) as { habit?: string };
    return !habit || here.has(as(habit));
  };
  // (In a list that came back as a copy before, a routine's log has the copy's ID for it, and may
  // have later check-ins.)
  const logged = (r: LocalRecord) => {
    if (typeOf(r) !== 'habitLog' || !c.copies.has(r.spaceId)) return false;
    const { habit, user, year } = fieldsOf(r);
    const log = now.find((n) => {
      const f = fieldsOf(n);
      return typeOf(n) === 'habitLog' && f.habit === habit && f.user === user && f.year === year;
    });
    const is = log && values(log.payload);
    return !!is && [...values(r.payload)].every(([k, v]) => (is.get(k)?.time ?? '') >= v.time);
  };
  // (One's own reminders for a routine that was deleted for good stay here, for when it's back: those
  // changed since the backup are newer than its.)
  const newerPrefs = (r: LocalRecord) => {
    if (typeOf(r) !== 'habitPrefs') return false;
    const want = values(asRestored(r, c).payload);
    return before.some((n) => {
      const is = values(n.payload);
      const same = ['habit', 'user'].every((k) => is.get(k)?.value === want.get(k)?.value);
      const times = [...want].map(([k, v]) => [is.get(k)?.time ?? '', v.time] as const);
      return (
        typeOf(n) === 'habitPrefs' &&
        same &&
        times.every(([t, was]) => t >= was) &&
        times.some(([t, was]) => t > was)
      );
    });
  };
  // A subtask that's back without its task, which was moved since: top-level. (In a list that's
  // still there only while the move hasn't been sent; after that it's as in the backup and follows
  // its task with the next sync. The records don't show which.)
  const top = (r: LocalRecord) => {
    const { parent } = fieldsOf(r) as { parent?: string };
    if (typeOf(r) !== 'item' || !parent || !(former.has(parent) || former.has(as(parent))))
      return r;
    if (now.some((n) => n.id === as(parent) || n.id === (c.items[parent] ?? parent))) return r;
    const is = now.find((n) => n.id === (c.items[r.id] ?? r.id));
    if (!c.copies.has(r.spaceId) && is && fieldsOf(is).parent !== null) return r;
    return {
      ...r,
      payload: { ...r.payload!, fields: { ...fieldsOf(r), parent: null } },
    } as LocalRecord;
  };
  expectBack(
    b.records.filter((r) => !isHere(r) && !moved(r) && !logged(r) && !newerPrefs(r)).map(top),
    now,
    c,
  );
  // Two things of the backup don't stay: what was in the trash in it already and has been
  // deleted for good since; and of a task moved since (it's here, in another list under
  // another ID) what has been changed, or a comment of it deleted (`copies_of_revived`).
  // (Unless it's here from a restore cut off before the server said so.)
  const heard = before.filter((r) => !others || !r.dirty || r.seq);
  const bin = new Set(trashed(before));
  const stays = texts([...heard, ...before.filter((r) => !bin.has(r))]);
  const known = new Set(heard.map((r) => r.id));
  const goes = texts([
    ...trashed(now).filter((r) => !known.has(r.id)),
    ...now.filter((r) => moved(r) && !here.has(r.id)),
  ]);
  // What came back over a deletion that hadn't gone out is then as the server has it, where that's
  // newer than the backup: a text written over since goes.
  await expectSynced(
    into,
    now,
    goes.difference(stays).union(others?.gone ?? new Set()),
    async () => {
      const over = new Set<string>();
      for (const r of now.filter((n) => c.queued.has(n.id) && !here.has(n.id))) {
        const last = await into.engine.storage.get(r.id);
        if (!last) continue;
        const is = values(last.payload);
        const without = takenOutOf(last);
        for (const [k, was] of values(r.payload)) {
          // (…or a file or line that someone else had taken out of it since)
          const end = entryEnd(k);
          const at = end && out.has(without.get(end) ?? '') ? is.get(end)!.time : '';
          if ((is.get(k)?.time ?? '') > was.time || at > was.time)
            for (const t of tokens(was.value)) over.add(t);
        }
      }
      // …or, deleted for good after it was renamed, comes back under a new ID with that name (one
      // that someone gave it, not just any newer one); the same for a comment that was edited.
      const last = await all(into.engine);
      const again = last.flatMap((r) =>
        ((fieldsOf(r).formerIds as string[]) ?? []).map((id) => [id, r] as const),
      );
      const by = new Map(again);
      // (A comment doesn't say which one it was: it's on its task, with the text it had.)
      const nowOf = (r: LocalRecord) => {
        if (typeOf(r) !== 'comment') return by.get(r.id);
        const item = fieldsOf(r).item as string;
        const task = by.get(item)?.id ?? item;
        return last.find(
          (n) => typeOf(n) === 'comment' && fieldsOf(n).item === task && others?.called?.(r.id, n),
        );
      };
      for (const r of now.filter((n) => !here.has(n.id))) {
        const to = nowOf(r);
        if (!to) continue;
        const were = [r.id, ...((fieldsOf(to).formerIds as string[]) ?? [])];
        if (!were.some((id) => others?.called?.(id, to))) continue;
        const text = typeOf(r) === 'comment' ? 'body' : 'title';
        const [was, is] = [r, to].map((x) => values(x.payload).get(text));
        if (was && is && is.time > was.time) for (const t of tokens(was.value)) over.add(t);
      }
      // …or, a comment back from a restore that was cut off before this device's own edit of it was,
      // gets that edit now: only what it then says, and later than it was written.
      const current = new Map(last.map((r) => [r.id, r]));
      for (const r of now.filter((n) => here.has(n.id))) {
        const [edit, was, is] = [edits.get(r.id), r.payload, current.get(r.id)?.payload].map((x) =>
          x ? values(x).get('body') : undefined,
        );
        if (edit && was && edit.time > was.time && is?.value === edit.value)
          for (const t of tokens(was.value)) over.add(t);
      }
      return over;
    },
  );
  // What came back over a deletion that hadn't gone out isn't in the trash by an earlier one.
  const end = await all(into.engine);
  const inBackup = new Map(b.records.map((r) => [asRestored(r, c).id, r]));
  const wentBack = end.filter((r) => {
    const since = c.deleted.get(r.id);
    const from = inBackup.get(r.id);
    if (!since || !from || fieldsOf(from).deletedAt || !fieldsOf(r).deletedAt) return false;
    return values(r.payload).get('deletedAt')!.time <= since;
  });
  expect(wentBack.map(whole)).toEqual([]);
  // Nothing is there twice that wasn't.
  // (A task they duplicated, wherever the duplicate is now: the first comes back beside it.)
  const duplicate = (id: string) => players.some((p) => p.duplicates.has(id));
  const duplicates = before.filter((r) =>
    [r.id, ...((fieldsOf(r).formerIds as string[]) ?? [])].some(duplicate),
  );
  const twice = doubles(b.records)
    .union(doubles(before))
    .union(others?.twice ?? new Set());
  const having = (rs: LocalRecord[], t: string) =>
    rs.filter((r) => ['item', 'comment'].includes(typeOf(r)) && texts([r]).has(t));
  // (One moved to a list that was deleted for good went with it, and comes back.)
  const stayed = new Set(end.map((r) => r.id));
  const still = new Set(
    before
      .filter((r) => stayed.has(r.id))
      .flatMap((r) => (fieldsOf(r).formerIds as string[]) ?? []),
  );
  const went = (id: string) => !former.has(id) || !still.has(id);
  // (It's really there then: its text alone may be the duplicate's.)
  const ids = new Set(end.flatMap((r) => [r.id, ...((fieldsOf(r).formerIds as string[]) ?? [])]));
  // (Put in the trash where it was moved to, and gone from there since: that's newer than the backup.)
  const emptied = new Set(
    trashed(before)
      .filter((r) => others?.purged?.(r))
      .flatMap((r) => (fieldsOf(r).formerIds as string[]) ?? []),
  );
  const lost = b.records.filter(
    (r) =>
      typeOf(r) === 'item' &&
      !fieldsOf(r).deletedAt &&
      former.has(r.id) &&
      !ids.has(r.id) &&
      !emptied.has(r.id),
  );
  expect(lost.map(whole)).toEqual([]);
  for (const t of texts(duplicates)) {
    // Those here, and those only the backup has
    const were = new Set(having(before, t).map((r) => r.id));
    for (const r of having(b.records, t)) if (went(r.id)) were.add(as(r.id));
    if (having(end, t).length <= were.size) twice.add(t);
  }
  // (Only as it is here: not in what's returned, where a third copy a later sync brings would pass.)
  const may = twice.union(linesOfDay(end, others?.written ?? new Map()));
  expect([...doubles(end)].filter((t) => !may.has(t))).toEqual([]);
  const listsTwice = (rs: LocalRecord[]) => {
    const all = rs.filter((r) => typeOf(r) === 'list').map((r) => fieldsOf(r).name as string);
    return all.filter((n, i) => all.indexOf(n) !== i);
  };
  // (Another device's copy is known by what the backup has in it: an empty one is made again.)
  const empty = [b.records, before].flatMap((rs) => {
    const own = rs.filter((r) => r.id !== r.spaceId && typeOf(r) !== 'log');
    const full = new Set(own.map((r) => r.spaceId));
    return rs.filter((r) => typeOf(r) === 'list' && !full.has(r.spaceId));
  });
  const already = [
    ...[...listsTwice(b.records), ...listsTwice(before)],
    ...empty.map((r) => fieldsOf(r).name as string),
  ];
  const again = listsTwice((await all(into.engine)).filter((r) => !others?.lists?.(r)));
  expect(again.filter((n) => !already.includes(n))).toEqual([]);
  await expectFiles(into, await all(into.engine), others?.mayLack);
  return { twice };
}
