/**
 * Backups in the middle of things (zrVb0iBW): three devices of one user and a friend who shares
 * lists with them do things at random, sync when they like, and the owner of a list takes the
 * friend out of it and back in. One device writes a backup at some point, any of them restores it
 * later, on the way maybe cut off, and maybe a second time. Then everyone syncs, and:
 * - what the backup has and the device didn't is back exactly as it was, and nothing newer is
 *   changed (`expectNewer`);
 * - what was there after the restore goes only where someone removed it themselves;
 * - nothing is there twice, on every device is the same, each file opens;
 * - nothing in a list the friend isn't in is under a key they have.
 *
 * A failure prints its seed: `ACCOUNT=…` plays it again, `TRACE=1` says what was done.
 */
import {
  changeChecklist,
  completeItem,
  createItem,
  inviteToList,
  MemoryStorage,
  moveTree,
  project,
  purgeItems,
  purgeList,
  removeFromList,
  restoreFiles,
  updateItem,
  type LocalRecord,
  type StorageAdapter,
  type SyncEngine,
} from '@ensydo/kernel';
import { RandomUser } from '@ensydo/test-support/random-account';
import { describe, expect, it, vi } from 'vitest';
import { restoreFrom } from './backup';
import {
  account,
  all,
  allTakenOut,
  backup,
  copyOfDay,
  doubles,
  each,
  expectEqual,
  expectFiles,
  expectNewer,
  fieldsOf,
  fileCache,
  keyOf,
  expectSame,
  linesOfDay,
  missing,
  restore,
  swap,
  texts,
  titled,
  trashed,
  typeOf,
  values,
  whole,
  type Backup,
  type Fields,
  type Keeper,
  type WrittenOn,
} from './test-fixtures/backup-checks';

vi.setConfig({ testTimeout: 20 * 60_000 });
vi.mock('./native/platform', () => ({ isNative: false, isBackground: false }));

/** Sequences that failed once, with what each was about */
const SEEDS: number[] = [
  724, // Two wrote in the same note at once: restoring the one's took out the other's lines
  592861755, // A task duplicated, then moved to a list deleted for good: it's back beside its copy
  1147467746, // A task renamed, then deleted for good: it's back with its newer name
  2147483622, // A subtask went to its parent's list in the restore's sync: its file goes along
  373357663, // A file taken out of a task offline that another deleted for good: it stays out
  1285077342, // A file taken out of a task on one device, and out of its duplicate on another
  704711416, // …a file taken out offline, and the task with it moved to a list I'm not in: it stays out
  1078127392, // A task moved, then a month in the trash there: that's newer than the backup
  299105151, // A comment edited offline, its task deleted for good: it's back with its newer text
  1122283884, // A task renamed offline by one while another deleted it for good: it's back with the newer name
  328763636, // A line taken out of a task, done and moved twice since: it stays out
];

/** …those about one that was cut off */
const CUT: number[] = [
  1726424509, // The app ended between a list's copy and its key: it never synced
  822554115, // Another device had deleted a list for good when the backup was made: no files of it
  1922748061, // Done again on another device: the first one's files go up with its next sync
  375070389, // A list back twice: the history of a move names the other copy
  553632902, // In the trash in the backup and deleted for good since: back only until the next sync
  214794297, // A copy of a list the device hadn't heard of yet: the list is there twice
  1009728291, // The app ended before a comment's own unsent edit was back: the next restore brings it
  1246069116, // Deleted for good from the trash, and back only on the device whose restore was cut off
  635081497, // A line added to a repeating task ticked offline elsewhere: also in that day's done copy
  951960365, // A line taken out of a task that was moved: restored twice, it stays out
];

interface Device {
  name: string;
  person: Keeper;
  player: RandomUser;
  /** Every text it ever had */
  had: Set<string>;
  /** Every record it ever had */
  ids: Set<string>;
  /** Every list key it ever had */
  keys: Set<string>;
  /** Every name a task and text a comment ever had there (`titled`) */
  titles: Set<string>;
}

/** What a device's app opens with */
interface Held {
  storage: MemoryStorage;
  files?: Keeper['files'];
}

/** How many more writes or calls go through; unset: all */
interface Cut {
  /** The app ends: nothing is written any more */
  ended?: number;
  /** The connection goes: the server hears nothing any more */
  unsent?: number;
  /** …it hears one more and does it, and the answer is lost */
  unanswered?: number;
}

const goes = (cut: Cut, kind: keyof Cut) => {
  const left = cut[kind];
  if (left === undefined) return true;
  cut[kind] = Math.max(0, left - 1);
  return left > 0;
};

function cutStorage(storage: MemoryStorage, cut: Cut): StorageAdapter {
  const writes = ['modify', 'remove', 'removeUnchanged', 'setMeta', 'updateMeta'];
  return new Proxy(storage, {
    get(on, name) {
      const f = Reflect.get(on, name) as unknown;
      if (typeof f !== 'function') return f;
      return async (...args: unknown[]) => {
        if (writes.includes(name as string) && !goes(cut, 'ended')) throw new Error('ended');
        return (f as (...a: unknown[]) => unknown).apply(on, args);
      };
    },
  });
}

function cutTransport<T extends object>(to: T, cut: Cut): T {
  return new Proxy(to, {
    get(on, name) {
      const f = Reflect.get(on, name) as unknown;
      if (f && typeof f === 'object') return cutTransport(f, cut);
      if (typeof f !== 'function') return f;
      return async (...args: unknown[]) => {
        if (!goes(cut, 'unsent')) throw new TypeError('Failed to fetch');
        const answers = goes(cut, 'unanswered');
        if (!answers) cut.unsent = 0;
        const out = await (f as (...a: unknown[]) => unknown).apply(on, args);
        if (!answers) throw new TypeError('Failed to fetch');
        return out;
      };
    },
  });
}

async function household(seed: number) {
  const a = await account(seed, 24);
  const { rand, host, world, me, friend } = a;
  await a.sync();
  const log: string[] = [];
  const say = (s: string) => {
    log.push(s);
    if (process.env.TRACE) process.stderr.write(`${s}\n`);
  };
  const device = (name: string, person: Keeper): Device => ({
    name,
    person,
    player: new RandomUser(
      person.engine,
      rand,
      host.clock,
      name,
      (space) => world.roleOf(space, person.id) !== 'viewer',
      true,
      (space) => [undefined, 'owner'].includes(world.roleOf(space, person.id)),
    ),
    had: new Set(),
    ids: new Set(),
    keys: new Set(),
    titles: new Set(),
  });
  /** What a restore left on the device goes up after a sync, as in the app (`uploadAfterRestart`). */
  const keeps = (engine: SyncEngine, files = fileCache()) => ({
    files,
    housekeeping: async (e = engine) => {
      const got = await me.housekeeping(e);
      await restoreFiles(e, async (id) => (await files.files.get(id))?.data);
      return got;
    },
  });
  const as = (engine: SyncEngine, files?: Keeper['files']): Keeper => ({
    ...me,
    engine,
    s: { ...me.s, engine },
    lists: async () => project(await all(engine)).lists,
    ...keeps(engine, files),
  });
  /** What the devices opened with it hold, and what's cut now */
  const held = new Map<SyncEngine, Held>();
  const cut: Cut = {};
  const open = async ({ storage, files } = { storage: new MemoryStorage() } as Held) => {
    const plain = world.transport.bind(world);
    world.transport = (id) => cutTransport(plain(id), cut);
    const engine = await me.device(cutStorage(storage, cut));
    world.transport = plain;
    const person = as(engine, files);
    held.set(engine, { storage, files: person.files });
    return person;
  };
  // (`a.mine` and `a.theirs` were m and f: these start their own count of texts.)
  const devices = [
    device('p', { ...me, ...keeps(me.engine) }),
    device('q', await open()),
    device('r', await open()),
  ];
  const everyone = [...devices, device('g', friend)];
  for (const d of everyone) await d.person.housekeeping();

  /** Every text anyone had, and of the lines since the start what they were written on */
  const known = new Set<string>();
  const written: WrittenOn = new Map();
  let started = false;
  const see = async (d: Device) => {
    const now = await all(d.person.engine);
    // (A device sees its own writing first: nothing has gone out yet.)
    for (const r of started ? now : []) {
      const lines = [...texts([r])].filter((t) => !known.has(t));
      const day = lines.length ? await copyOfDay(r) : null;
      // (With that day's copy there, it has heard of the tick.)
      if (!day || now.some((o) => o.id === day)) continue;
      for (const t of lines) written.set(t, { task: r.id, day });
    }
    for (const t of texts(now)) known.add(t);
    for (const t of texts(now)) d.had.add(t);
    for (const r of now) {
      d.ids.add(r.id);
      d.titles.add(titled(r.id, r));
      if (keyOf(r)) d.keys.add((r.payload as unknown as { key: string }).key);
    }
  };
  const watch = async (d: Device) => {
    // Also what a step's own sync brings and the step then writes over.
    const { engine } = d.person;
    const sync = engine.sync.bind(engine);
    engine.sync = async (...args) => {
      const out = await sync(...args);
      await see(d);
      return out;
    };
    await see(d);
  };
  for (const d of everyone) await watch(d);
  started = true;
  /** Everything on any device, and the IDs that moves left behind */
  const everything = async () => {
    const records: LocalRecord[] = [];
    for (const d of everyone) records.push(...(await all(d.person.engine)));
    const former = new Set(records.flatMap((r) => (fieldsOf(r).formerIds as string[]) ?? []));
    return { records, former };
  };
  /** What was in the trash in the backup already: a restore brings it back only until the next sync */
  const binned = new Set<string>();
  /** What someone had and deleted for good */
  const goneIds = async () => {
    const { former } = await everything();
    const gone = new Set<unknown>();
    for (const d of everyone) {
      const now = new Set((await all(d.person.engine)).map((r) => r.id));
      for (const id of d.ids) if (!now.has(id) && !former.has(id)) gone.add(id);
    }
    // (One that a restore put back in the trash for that long is here, and yet gone.)
    for (const r of world.records.values()) if (!r.ciphertext && binned.has(r.id)) gone.add(r.id);
    return gone;
  };
  /**
   * What someone had and took out themselves, or wrote over; and what's in a task or list that
   * someone deleted for good, also what they hadn't heard of
   */
  const takenOut = async () => {
    const out = new Set<string>();
    const { records } = await everything();
    const gone = await goneIds();
    const inGone = (r: LocalRecord) =>
      [r.id, r.spaceId, fieldsOf(r).item, fieldsOf(r).habit, fieldsOf(r).parent].some((id) =>
        gone.has(id),
      );
    for (const t of texts(records.filter(inGone))) out.add(t);
    // What the friend moved to a list I'm not in is gone for me, with what I did to it meanwhile.
    const away = new Set(
      (await all(friend.engine))
        .filter((r) => !world.roleOf(r.spaceId, me.id))
        .flatMap((r) => (fieldsOf(r).formerIds as string[]) ?? []),
    );
    // (Also a subtask they hadn't heard of: it follows once they do.)
    for (let n = -1; n !== away.size;) {
      n = away.size;
      for (const r of records) if (away.has(fieldsOf(r).parent as string)) away.add(r.id);
    }
    const wentAlong = records.filter((r) => away.has(r.id) || away.has(fieldsOf(r).item as string));
    for (const t of texts(wentAlong)) out.add(t);
    // Two edited the same value without hearing of each other: the later one stays (notes merge).
    const last = new Map<string, { value: string; time: string }>();
    const at = (r: LocalRecord) =>
      [...values(r.payload)].filter(([k]) => typeOf(r) === 'comment' || k !== 'body');
    for (const r of records)
      for (const [k, v] of at(r)) {
        const now = last.get(`${r.id} ${k}`);
        if (!now || now.time < v.time) last.set(`${r.id} ${k}`, v);
      }
    for (const r of records)
      for (const [k, v] of at(r))
        if (v.time < last.get(`${r.id} ${k}`)!.time)
          for (const t of v.value.match(/\b[a-z]+-[a-z]\d+\b/g) ?? []) out.add(t);
    // One took a file or line out of a task and another out of its duplicate: each of them still
    // has it in one of the two, and it's in neither once they hear of each other.
    const [taken, left] = [new Set<string>(), new Set<string>()];
    const words = (x: string) => x.replaceAll('\\n', ' ').match(/\b[a-z]+-[a-z]\d+\b/g) ?? [];
    for (const [k, v] of last) {
      const end = last.get(`${k.slice(0, k.lastIndexOf('/') + 1)}deletedAt`);
      const where = k.includes('/') && end && end.value !== 'null' ? taken : left;
      for (const t of words(v.value)) where.add(t);
    }
    for (const r of records)
      for (const t of words(JSON.stringify(fieldsOf(r).body ?? ''))) left.add(t);
    for (const t of taken) if (!left.has(t)) out.add(t);
    for (const d of everyone) {
      // (What the friend moved to a list I'm not in is gone for me.)
      const mine = (r: LocalRecord) => d.person.id === me.id || !!world.roleOf(r.spaceId, me.id);
      const now = texts((await all(d.person.engine)).filter(mine));
      for (const t of d.had) if (!now.has(t)) out.add(t);
    }
    return out;
  };

  /**
   * What someone changed in a task of `b` after the backup, and hadn't sent when the task was
   * deleted for good: their device keeps that change, and the task that comes back gets it. `gone`:
   * what they took out (a file, a line); `newer`: what they wrote over (a name), with what has to be
   * there instead on that same task or comment. Not what's anywhere else, and only what was put in
   * before they did. (Two notes merge: of one, only the lines go that the other took out.)
   */
  const takenOutSince = async (b: Backup) => {
    const words = (x: string): string[] =>
      x.replaceAll('\\n', ' ').match(/\b[a-z]+-[a-z]\d+\b/g) ?? [];
    const [out, left] = [new Set<string>(), new Set<string>()];
    const removed = new Map<string, string>();
    const over = new Map<string, (Since & { time: string })[]>();
    const newer: Newer = new Map();
    /** The words of notes that someone took out of them */
    const cutOut = new Set<string>();
    const note = (p: unknown) =>
      words(JSON.stringify((p as { fields?: Fields })?.fields?.body ?? ''));
    for (const d of everyone)
      for (const k of await d.person.engine.rescued()) {
        // (Its last synced version had them. A comment's text is one value, below.)
        const has = new Set(note(k.payload));
        if ((k.payload as { type?: string }).type !== 'comment')
          for (const t of note(k.synced)) if (!has.has(t)) cutOut.add(`${k.id} ${t}`);
        for (const [at, v] of values(k.payload)) {
          if (at.endsWith('/deletedAt') && v.value !== 'null') {
            const entry = `${k.id} ${at.slice(0, at.lastIndexOf('/') + 1)}`;
            if (v.time > (removed.get(entry) ?? '')) removed.set(entry, v.time);
          }
          const merges = at === 'body' && (k.payload as { type?: string }).type !== 'comment';
          // (One without a word to look for proves nothing.)
          const said = words(v.value);
          if (!merges && said.length)
            over.set(`${k.id} ${at}`, [
              ...(over.get(`${k.id} ${at}`) ?? []),
              { by: d.person.id, words: said, time: v.time },
            ]);
        }
      }
    const live = (r: LocalRecord) => {
      const has = values(r.payload);
      return [...has].filter(([k]) => {
        const end = has.get(`${k.slice(0, k.lastIndexOf('/') + 1)}deletedAt`);
        return !k.includes('/') || !end || end.value === 'null';
      });
    };
    for (const r of b.records)
      for (const [k, v] of live(r)) {
        const at = k.includes('/') && removed.get(`${r.id} ${k.slice(0, k.lastIndexOf('/') + 1)}`);
        const since = (over.get(`${r.id} ${k}`) ?? [])
          .filter((x) => x.time > v.time)
          .sort((x, y) => (x.time < y.time ? 1 : -1));
        for (const t of words(v.value))
          if ((at && at > v.time) || (k === 'body' && cutOut.has(`${r.id} ${t}`))) out.add(t);
          else if (since.length) newer.set(t, [...(newer.get(t) ?? []), { on: r, since }]);
          else left.add(t);
      }
    // (What the friend moved to a list I'm not in is no longer anywhere for me.)
    for (const d of everyone)
      for (const r of await all(d.person.engine))
        if (d.person.id === me.id || world.roleOf(r.spaceId, me.id))
          for (const [, v] of live(r)) for (const t of words(v.value)) left.add(t);
    for (const t of left) newer.delete(t);
    return { gone: out.difference(left), newer };
  };

  /**
   * What may be there twice after `b` is restored on `to`: what two of them made two of (a copy,
   * the same task moved to two lists); what someone moved that `to` can't know of yet, or to a list
   * I may only view (a restore leaves out only what's where I may write); and what was
   * moved before the server ever had it, which only the device that did it knows
   */
  const twice = async (b: Backup, to: Device) => {
    const { records, former } = await everything();
    const one = new Map([...b.records, ...records].map((r) => [r.id, r]));
    const out = doubles([...one.values()].filter((r) => !former.has(r.id)));
    for (const t of doubles(b.records)) out.add(t);
    const heard = new Set((await all(to.person.engine)).map((r) => r.id));
    for (const d of everyone) {
      const now = await all(d.person.engine);
      for (const t of doubles(now)) out.add(t);
      if (d === to) continue;
      const elsewhere = now.filter(
        (r) =>
          fieldsOf(r).formerIds &&
          (!heard.has(r.id) || !['owner', 'editor'].includes(world.roleOf(r.spaceId, me.id) ?? '')),
      );
      for (const t of texts(elsewhere)) out.add(t);
    }
    for (const t of texts(b.records.filter((r) => !r.seq && former.has(r.id)))) out.add(t);
    return out;
  };

  /** Lists a device hadn't heard of when its restore made a copy of them and was cut off */
  const unheard = new Set<string>();
  /** …of which someone has the first one: they're there twice once the device hears of it */
  const twoLists = async () => (await everything()).records.some((r) => unheard.has(r.spaceId));

  /** Devices with a restore that was cut off and not done again */
  const cuts = new Set<Device>();
  /**
   * The files of a restore that was cut off are sent when it's done again. But not once its copy of
   * a list has been shared: another device then makes a copy of its own, and the task stays in the
   * first (`copied_elsewhere`). Nor what the backup said it lacks (`Backup.lacks`).
   */
  const lacks = new Map<string, string | null>();
  const mayLack = async (r: LocalRecord, file: string) => {
    // (The list that still had it is to keep it.)
    if (lacks.has(file) && lacks.get(file) !== r.spaceId) return true;
    if (cuts.size > 0 && world.roleOf(r.spaceId, friend.id)) return true;
    // Deleted on another device, which has told the server about the file but not yet the task.
    return (await everything()).records.some((o) => {
      const files = fieldsOf(o).attachments as Record<string, { fields?: Fields }> | undefined;
      return !!files?.[file]?.fields?.deletedAt;
    });
  };

  /**
   * `b` restored on `d` as far as it gets: the app ends at some write to its storage and is opened
   * again, or the connection goes at some call, before the server heard it or before its answer
   */
  const cutOff = async (b: Backup, d: Device) => {
    const lists = b.records.filter((r) => typeOf(r) === 'list' && !d.ids.has(r.spaceId));
    const kind = rand.pick(['ended', 'unsent', 'unanswered'] as const)!;
    const after = rand.int(kind === 'ended' ? 40 : 14);
    Object.assign(cut, { [kind]: after });
    cuts.add(d);
    const { engine, files = null } = d.person;
    const done = await restoreFrom(b.file, engine, files, () => engine.sync()).then(
      (r) => `${r.restored} restored, ${r.failedFiles} files failed${r.synced ? '' : ', no sync'}`,
      (err: unknown) => String(err),
    );
    say(`CUT OFF on ${d.name}, ${kind} after ${after}: ${done}`);
    for (const k of ['ended', 'unsent', 'unanswered'] as const) delete cut[k];
    const copies = (await engine.movedIds(b.from)) ?? {};
    for (const { spaceId: l } of lists) if (copies[l] && copies[l] !== l) unheard.add(l);
    if (kind !== 'ended') return;
    d.person = await open(held.get(engine));
    (d.player as { engine: SyncEngine }).engine = d.person.engine;
    await watch(d);
  };

  /** The friend goes out of a list of mine, or into one */
  const members = async () => {
    const { person } = rand.pick(devices)!;
    await person.housekeeping();
    const lists = await person.lists();
    const list = rand.pick(
      lists.filter(
        (l) =>
          !l.inbox && !l.deletedAt && l.kind !== 'area' && world.roleOf(l.id, me.id) === 'owner',
      ),
    );
    if (!list) return;
    if (world.roleOf(list.id, friend.id)) {
      say(`friend out of ${list.name}`);
      await removeFromList(person.s, lists, list, friend.id);
    } else {
      say(`friend into ${list.name}`);
      await inviteToList(person.s, lists, list, friend.info, 'editor');
      await friend.accept();
    }
    await person.housekeeping();
  };

  /** A list of mine goes for good, maybe after one of its tasks went to another */
  const purge = async () => {
    const { person, name } = rand.pick(devices)!;
    const { engine } = person;
    // (As the apps do: the server takes a file only into a list it knows.)
    await engine.sync();
    const lists = (await person.lists()).filter(
      (l) =>
        !l.inbox && l.kind !== 'area' && [undefined, 'owner'].includes(world.roleOf(l.id, me.id)),
    );
    const list = rand.pick(lists);
    const to = rand.pick(lists.filter((l) => l !== list && !l.deletedAt));
    if (!list) return;
    const tasks = (await all(engine)).filter(
      (r) => r.spaceId === list.id && typeOf(r) === 'item' && !fieldsOf(r).deletedAt,
    );
    const task = rand.pick(tasks);
    if (task && to && rand.chance(0.6)) {
      say(`${name}: ${task.id} out of ${list.name} to ${to.name}`);
      await moveTree(engine, task.id, to.id);
    }
    say(`${name}: ${list.name} deleted for good`);
    await purgeList(engine, list.id);
  };

  const mix = async (steps: number) => {
    for (let i = 0; i < steps; i++) {
      const d = rand.pick(everyone)!;
      if (rand.chance(0.08)) await members();
      else if (rand.chance(0.25)) {
        say(`${d.name} syncs`);
        await d.person.housekeeping();
      } else {
        const from = d.player.trace.length;
        for (let n = 1 + rand.int(3); n > 0; n--) {
          await d.player.play(1);
          await see(d);
        }
        say(`${d.name}: ${d.player.trace.slice(from).join('; ')}`);
      }
    }
  };
  return {
    ...a,
    devices,
    everyone,
    cutOff,
    mix,
    purge,
    say,
    see,
    takenOut,
    takenOutSince,
    goneIds,
    binned,
    twoLists,
    twice,
    written,
    mayLack,
    lacks,
    cuts,
  };
}
type Household = Awaited<ReturnType<typeof household>>;

/** Everyone syncs until nothing is left to do. */
async function settle(h: Household) {
  for (let i = 0; i < 5; i++) for (const d of h.everyone) await d.person.housekeeping();
}

/** Nothing in a list the friend isn't in is under a key they ever had. */
async function expectPrivate(h: Household) {
  const { world, friend } = h;
  // (Their app forgets the keys of a list they're out of; they may not have.)
  const theirs = h.everyone.find((d) => d.person === friend)!.keys;
  const open: string[] = [];
  for (const r of await all(h.devices[0]!.person.engine)) {
    const space = keyOf(r);
    if (!space || world.roleOf(space, friend.id) || !world.spaces.has(space)) continue;
    const { key, version } = r.payload as unknown as { key: string; version: number };
    if (!theirs.has(key)) continue;
    // An old key of a list they were in: nothing may still be under it.
    for (const s of world.records.values())
      if (s.space_id === space && s.ciphertext && s.key_id === `${space}:${version}`)
        open.push(`${space} v${version} ${s.id}`);
  }
  expect(open).toEqual([]);
}

/** Someone's own words for a field, written over what a backup has there */
type Since = { by: string; words: string[] };
/** What was written over since a backup, by its words: the record, and what it may say instead, newest first */
type Newer = Map<string, { on: LocalRecord; since: Since[] }[]>;

/** `r` is `was`, or what it came back as (a comment doesn't say which one it was) */
const isIt = (r: LocalRecord, was: LocalRecord) =>
  r.id === was.id ||
  ((fieldsOf(r).formerIds as string[] | undefined)?.includes(was.id) ?? false) ||
  (typeOf(r) === 'comment' && typeOf(was) === 'comment');

/**
 * After a restore: everyone syncs, and nothing is lost, twice or different anywhere. `apart`: two
 * devices may have brought the same list back before they heard of each other, as two lists: each
 * shows a task in the one it got first (docs/decisions/the-server-keeps-record-ids-unique-…), but
 * all of them on every device.
 */
async function expectSettled(
  h: Household,
  restored: LocalRecord[],
  apart = false,
  /** What may go; unset: what anyone took out themselves */
  may?: { gone: Set<string>; newer: Newer },
) {
  const { gone, newer } = may ?? { gone: await h.takenOut(), newer: new Map() as Newer };
  await settle(h);
  const [first, ...rest] = h.devices.map((d) => d.person);
  const end = await all(first!.engine);
  for (const { person, name } of h.everyone) {
    const waits = (await all(person.engine)).filter((r) => r.dirty);
    expect(waits.map(whole), `waits on ${name}`).toEqual([]);
  }
  for (const p of rest) if (!apart) expectEqual((await all(p.engine)).map(whole), end.map(whole));
  for (const p of [first!, ...rest]) {
    const has = await all(p.engine);
    const now = texts(has);
    // (A friend's words reach only a list they're in, and one brought back is mine alone.)
    const reaches = (by: string, r: LocalRecord) =>
      by === h.me.id || !!h.world.roleOf(r.spaceId, by);
    const instead = ({ on, since }: { on: LocalRecord; since: Since[] }) =>
      has.some((r) => {
        const its = isIt(r, on) && texts([r]);
        return its && since.find((x) => reaches(x.by, r))?.words.every((w) => its.has(w));
      });
    // (Taken out in one place, written over in another: the other still has to say so.)
    const allowed = (t: string) => newer.get(t)?.every(instead) ?? gone.has(t);
    expect([...texts(restored)].filter((t) => !now.has(t) && !allowed(t))).toEqual([]);
  }
  await expectFiles(first!, end, h.mayLack);
  await expectPrivate(h);
  return end;
}

/** Someone's backup of a moment, more things done, and a device to restore it on */
async function later(h: Household) {
  const { rand, mix, purge, say } = h;
  await mix(10);
  const from = rand.pick(h.devices)!;
  say(`BACKUP on ${from.name}`);
  const b = await backup(h, from.person);
  for (const [file, list] of b.lacks) h.lacks.set(file, list);
  for (const r of trashed(b.records)) h.binned.add(r.id);
  await mix(12);
  if (rand.chance(0.5)) await purge();
  await mix(12);
  return b;
}

/**
 * Restored on `to`: what it says there right away, and what it comes to everywhere. `heard`:
 * everyone has everything, so nothing that comes back may go again but what someone took out since
 * (`takenOutSince`).
 */
async function expectRestored(
  h: Household,
  b: Backup,
  to: Device,
  { apart = false, heard = false } = {},
) {
  const { rand, say } = h;
  say(`RESTORE on ${to.name}`);
  const twice = await h.twice(b, to);
  const here = new Set((await all(to.person.engine)).map((r) => r.id));
  const unheard = new Set<string>();
  for (const d of h.devices)
    for (const r of await all(d.person.engine)) if (!here.has(r.id)) unheard.add(r.id);
  h.cuts.delete(to);
  const since = heard ? await h.takenOutSince(b) : undefined;
  const gone = await h.goneIds();
  const out = await allTakenOut(h.everyone.map((d) => d.person.engine));
  // In the trash here and, which the next sync says, deleted for good from there. (Another device's
  // restore may have it back already and not have sent it yet.)
  const emptied = trashed(await all(to.person.engine)).filter(
    (r) => h.world.records.get(`${r.spaceId}/${r.id}`)?.ciphertext === null,
  );
  const taken = since?.gone ?? (await h.takenOut());
  // What another device has back of them, not sent yet or sent as a new one, has to be everywhere at
  // the end. (Its old copy that hasn't heard of the deletion goes, and what's in the trash again.)
  const ids = new Set(emptied.map((r) => r.id));
  const awaited = new Set<string>();
  for (const d of since ? [] : h.everyone.filter((x) => x !== to)) {
    const has = await all(d.person.engine);
    const bin = new Set(trashed(has));
    const isBack = (r: LocalRecord) =>
      !bin.has(r) &&
      ((ids.has(r.id) && !r.seq) ||
        ((fieldsOf(r).formerIds as string[] | undefined)?.some((id) => ids.has(id)) ?? false));
    const back = has.filter(isBack);
    const tasks = new Set<unknown>(back.map((r) => r.id));
    const on = has.filter((r) => !bin.has(r) && !tasks.has(r.id) && tasks.has(fieldsOf(r).item));
    for (const t of texts([...back, ...on])) awaited.add(t);
  }
  const words = texts(emptied);
  for (const t of awaited) if (!words.has(t) || taken.has(t)) awaited.delete(t);
  const month = Math.max(...h.everyone.map((d) => d.player.clock.now)) - 30 * 24 * 3600_000;
  const others = {
    gone: since ? taken : taken.union(words),
    twice,
    written: h.written,
    mayLack: h.mayLack,
    called: (id: string, r: LocalRecord) => h.everyone.some((d) => d.titles.has(titled(id, r))),
    // (Another device's copy: not taken for one's own once it's shared, or before it's heard of.)
    lists: (r: LocalRecord) =>
      apart || unheard.has(r.id) || !!h.world.roleOf(r.spaceId, h.friend.id),
    purged: (r: LocalRecord) => {
      const at = fieldsOf(r).deletedAt as string | undefined;
      return gone.has(r.id) || (!!at && Date.parse(at) < month);
    },
  };
  const sync = () => to.person.engine.sync();
  const players = h.everyone.map((d) => d.player);
  // (With the tasks that came back beside their duplicate)
  const known = await expectNewer(b, h, sync, to.person, undefined, others, players, out);
  if (rand.chance(0.5)) {
    say('…AGAIN');
    if (heard) await expectSame(b, h, to.person, { played: true });
    else {
      // (It brings back what others had deleted for good, once the sync has said so, under a new ID,
      // and what's about it is about that.)
      const before = await all(to.person.engine);
      const { c } = await restore(b, h, to.person);
      const after = await all(to.person.engine);
      const ids = { ...c.spaces };
      for (const r of after)
        for (const id of (fieldsOf(r).formerIds as string[]) ?? []) ids[id] = r.id;
      const said = (r: LocalRecord) =>
        [...values(swap(r.payload, ids))]
          .filter(([k]) => k !== 'formerIds')
          .map(([k, v]) => `${ids[r.id] ?? r.id} ${k} ${v.value}`);
      expect(missing(before.flatMap(said), after.flatMap(said))).toEqual([]);
    }
  }
  await h.see(to);
  const end = await expectSettled(h, await all(to.person.engine), apart, since);
  for (const { person, name } of h.devices) {
    const now = texts(await all(person.engine));
    expect(
      [...awaited].filter((t) => !now.has(t)),
      `back on ${name}`,
    ).toEqual([]);
  }
  const may = known.twice.union(linesOfDay(end, h.written));
  if (!apart) expect([...doubles(end)].filter((t) => !may.has(t))).toEqual([]);
}

describe('a backup in the middle of things', () => {
  it('written on one device and restored on any', () =>
    each(6, SEEDS, household, async (h) => {
      const b = await later(h);
      await expectRestored(h, b, h.rand.pick(h.devices)!);
    }));

  it('restored when everyone has heard of everything: what comes back stays', () =>
    each(6, SEEDS, household, async (h) => {
      const b = await later(h);
      await settle(h);
      await expectRestored(h, b, h.rand.pick(h.devices)!, { heard: true });
    }));

  it('cut off, once or more, and restored again', () =>
    each(6, CUT, household, async (h) => {
      const b = await later(h);
      // (p came with the account: its app can't end.)
      const on = h.rand.pick(h.devices.slice(1))!;
      do {
        await h.cutOff(b, on);
        if (h.rand.chance(0.4)) await h.mix(4);
      } while (h.rand.chance(0.3));
      const to = h.rand.chance(0.7) ? on : h.rand.pick(h.devices)!;
      const heard = to === on || h.rand.chance(0.7);
      if (heard && to !== on) for (const d of [on, to]) await d.person.housekeeping();
      await expectRestored(h, b, to, { apart: !heard || (await h.twoLists()) });
    }));

  // What the seeds meet too rarely to count on: with the task they're about, and nothing else.
  describe('a task changed offline, which another then deletes for good', () => {
    const restored = async (
      change: (one: SyncEngine, two: SyncEngine, id: string, later: () => void) => Promise<unknown>,
    ) => {
      const h = await household(1);
      const [p, q, r] = h.devices.map((d) => d.person.engine) as [
        SyncEngine,
        SyncEngine,
        SyncEngine,
      ];
      const inbox = (await h.devices[0]!.person.lists()).find((l) => l.inbox)!;
      const later = () => void (h.host.clock.now += 60_000);
      later();
      const id = await createItem(p, inbox.id, {
        title: 'title-z1',
        body: 'text-z1\ntext-z2',
        order: 'a0',
      });
      await changeChecklist(p, id, { op: 'add', text: 'line-z1' }, h.host.clock.now);
      await settle(h);
      const b = await backup(h, h.devices[0]!.person);
      later();
      await change(q, r, id, later);
      later();
      for (const d of h.devices) await h.see(d);
      await purgeItems(p, [id]);
      await p.sync();
      await settle(h);
      await expectRestored(h, b, h.devices[0]!, { heard: true });
      const has = texts(await all(p));
      return [
        'title-z1',
        'title-z2',
        'title-z3',
        'text-z1',
        'text-z2',
        'line-z1',
        'line-z2',
      ].filter((t) => has.has(t));
    };

    it('renamed by two: the later name', async () => {
      const has = await restored(async (one, two, id, later) => {
        await updateItem(one, id, { title: 'title-z2' });
        later();
        await updateItem(two, id, { title: 'title-z3' });
      });
      expect(has).toEqual(['title-z3', 'text-z1', 'text-z2', 'line-z1']);
    });

    it('a line of its checklist written anew: the new words', async () => {
      const has = await restored(async (one, _, id) => {
        const item = (await all(one)).find((r) => r.id === id)!;
        const line = Object.keys(fieldsOf(item).checklist as object)[0]!;
        await changeChecklist(one, id, { op: 'edit', line, text: 'line-z2' });
      });
      expect(has).toEqual(['title-z1', 'text-z1', 'text-z2', 'line-z2']);
    });

    it('a line of its note taken out: it stays out', async () => {
      const has = await restored((one, _, id) =>
        updateItem(one, id, { body: 'text-z1\n\n- [ ] line-z1' }),
      );
      expect(has).toEqual(['title-z1', 'text-z1', 'line-z1']);
    });
  });

  describe("a line written on a device that hadn't heard of the tick", () => {
    /** `line-z2` written on one device, the task ticked on another: what it comes to */
    const ticked = async ({ heard = false } = {}) => {
      const h = await household(1);
      const [p, q] = h.devices.map((d) => d.person.engine) as [SyncEngine, SyncEngine];
      const inbox = (await h.devices[0]!.person.lists()).find((l) => l.inbox)!;
      const later = () => void (h.host.clock.now += 60_000);
      const id = await createItem(p, inbox.id, {
        title: 'title-z1',
        body: 'text-z1',
        order: 'a0',
        start: { date: '2026-11-05', time: null },
        repeat: { freq: 'weekly', interval: 1 },
      });
      await h.see(h.devices[0]!);
      await settle(h);
      later();
      const copy = (await completeItem(q, id, new Date(h.host.clock.now)))!;
      await h.see(h.devices[1]!);
      if (heard) await settle(h);
      later();
      await updateItem(p, id, { body: 'text-z1\nline-z2' });
      await h.see(h.devices[0]!);
      await settle(h);
      const end = (await all(p)).filter((r) => [id, copy].includes(r.id));
      const task = end.find((r) => r.id === id)!;
      const done = end.find((r) => r.id === copy)!;
      return { h, task, done };
    };
    const withFields = (r: LocalRecord, id: string, set: Fields) =>
      ({ ...r, id, payload: { ...r.payload, fields: { ...fieldsOf(r), ...set } } }) as LocalRecord;
    const lines = (h: Household, ...records: LocalRecord[]) => [...linesOfDay(records, h.written)];

    it('is in the task and in the copy of that day, as meant; only the line may be', async () => {
      const { h, task, done } = await ticked();
      expect([...doubles([task, done])].sort()).toEqual(['line-z2', 'text-z1', 'title-z1']);
      expect(lines(h, task, done)).toContain('line-z2');
      expect(lines(h, task, done)).not.toContain('title-z1');
      // (Moved to another list, a copy has a new ID.)
      expect(lines(h, task, withFields(done, 'other', { formerIds: [done.id] }))).toContain(
        'line-z2',
      );
    });

    it('may be nowhere else: no third copy, no second open task, no other day or task', async () => {
      const { h, task, done } = await ticked();
      for (const records of [
        [task, done, withFields(done, 'third', {})],
        [task, withFields(done, done.id, { completedAt: undefined })],
        [task, withFields(task, done.id, {})],
        [task, withFields(done, 'another day', {})],
        [withFields(task, 'another task', {}), done],
        [task, withFields(done, done.id, { title: 'line-z2' })],
      ])
        expect(lines(h, ...records)).not.toContain('line-z2');
    });

    it('may not be in both where it was written once the tick was heard of', async () => {
      const { h, task, done } = await ticked({ heard: true });
      expect([...texts([done])]).not.toContain('line-z2');
      const both = withFields(done, done.id, { body: fieldsOf(task).body });
      expect([...doubles([task, both])]).toContain('line-z2');
      expect(lines(h, task, both)).not.toContain('line-z2');
    });
  });
});
