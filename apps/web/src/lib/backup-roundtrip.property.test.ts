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
import type { LocalRecord } from '@ensydo/kernel';
import { RandomUser } from '@ensydo/test-support/random-account';
import { World } from '@ensydo/test-support/test-world';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { unzipSync, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { backupKey, readHead, restoreFrom } from './backup';
import {
  typeOf,
  fieldsOf,
  alone,
  all,
  allTakenOut,
  backup,
  keyOf,
  line,
  swap,
  missing,
  whole,
  expectEqual,
  expectBack,
  expectFiles,
  expectSynced,
  restoredTo,
  restore,
  expectSame,
  eachAccount,
  each,
  expectNewer,
  type Alone,
  type Backup,
  type Restored,
} from './test-fixtures/backup-checks';

// (Nightly plays hundreds of accounts.)
vi.setConfig({ testTimeout: 20 * 60_000 });
vi.mock('./native/platform', () => ({ isNative: false, isBackground: false }));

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
  5, // A comment changed, trashed and then deleted for good, which hadn't gone out: it stayed away
  1267242848, // A task duplicated, and the first deleted for good: it comes back beside it
  23, // Restored while the history of the last change was still being written
  1355469209, // …a repeating one done once, and deleted for good: back beside the one that's done
  1341754020, // …duplicated, and the first deleted for good without a server: back beside it, too
  2147483635, // Deleted for good, unsent, and the friend had taken a file out since: it stays out
  961522412, // A routine deleted for good whose reminders were changed first: they stay as changed
  1915674098, // A routine each of us does, moved to one's own list: who joined came back into it
  641538878, // A comment changed since, and its task deleted for good, unsent: the change stays
  1974213250, // A routine moved to an archived list, which is refused: it stays where it was
];

/** …those of them about a backup that nothing was changed after */
const UNCHANGED = [
  ...[18, 1334121280, 704783652, 24, 1784696896, 2062190747],
  2100794488, // Written while the history of the last change was still on its way
  1761778540, // …and restored into an account whose own was
];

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
      await other.engine.historyWritten();
      const had = await all(other.engine);
      // (The key and owner of a list deleted for good there go with the next sync.)
      const lists = new Set(had.map((r) => r.spaceId));
      const of = (r: LocalRecord) =>
        keyOf(r) || (typeOf(r) === 'owner' && (fieldsOf(r).list as string)) || r.spaceId;
      const before = had.filter((r) => lists.has(of(r)));
      const { c } = await restore(b, a, other, { join: true });
      expect(c.joined.size).toBe(2);
      const now = await all(other.engine);
      // (Its history goes on: an entry of it may join one that hasn't gone out.)
      const parts = (r: LocalRecord) =>
        typeOf(r) === 'log'
          ? (r.payload as unknown as { entries: unknown[] }).entries.map(
              (e) => `${r.spaceId} ${r.id} ${JSON.stringify(e)}`,
            )
          : [whole(r)];
      expect(missing(before.flatMap(parts), now.flatMap(parts))).toEqual([]);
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
      await expectNewer(b, a, () => other.engine.sync(), other, c, undefined, [player]);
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
      const synced = async () => {
        await a.me.engine.sync();
        await old.sync();
      };
      const out = await allTakenOut([a.friend.engine]);
      await expectNewer(b, a, synced, a.me, undefined, undefined, [a.mine, a.theirs], out);
      await old.sync();
      expectEqual((await all(old)).map(whole), (await all(a.me.engine)).map(whole));
    }));

  it('into the same profile without a server, after more changes', () =>
    each(4, SEEDS, alone, async (a) => {
      const b = await backup(a);
      await a.mine.play(35);
      const synced = () => Promise.reject(new Error('no server'));
      await expectNewer(b, a, synced, a.me, undefined, undefined, [a.mine]);
    }));
});

/**
 * The native apps' core as a program (crates/ensydo-core-uniffi/examples/backup_device.rs):
 * `BACKUP_DEVICE` is where it was built, else this is skipped.
 */
const DEVICE = process.env.BACKUP_DEVICE;

/**
 * A phone without a server that starts from the backup, and then restores a `later` one: what it
 * holds then, and its own backup
 */
async function phone(b: Backup, a: Alone, later?: Backup) {
  const dir = await mkdtemp(join(tmpdir(), 'ensydo-backup-'));
  const userId = crypto.randomUUID();
  const json = async (name: string) =>
    JSON.parse(await readFile(join(dir, name), 'utf8')) as unknown;
  // `files/<list>/<file>/<task>` of the zip is `<list>.<file>.<task>` on the disk.
  const flat = (name: string) => name.replace(/^files\//, '').replaceAll('/', '.');
  try {
    for (const [into, from] of Object.entries({ in: b, in2: later })) {
      if (!from) continue;
      await mkdir(join(dir, into));
      const entries = unzipSync(new Uint8Array(await from.file.arrayBuffer()));
      for (const [name, data] of Object.entries(entries)) {
        const as = { 'backup.json': 'm.json', 'records.msgpack': 'r.msgpack' }[name];
        await writeFile(join(dir, into, as ?? flat(name)), data);
      }
    }
    const start = {
      recoveryKey: b.recoveryKey,
      laterKey: later?.recoveryKey,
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
      lacks: new Map(),
    };
    return { c: restoredTo(later ?? b, userId, ids), own };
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

  it('and a later one after it: a phone holds the same as a browser', () =>
    eachAccount(1, UNCHANGED, async (a) => {
      const first = await backup(a);
      await a.mine.play(12);
      await a.sync(1);
      await a.theirs.play(8);
      await a.sync(1);
      await a.mine.play(6);
      const later = await backup(a);
      const there = await phone(first, a, later);
      const as = { id: crypto.randomUUID(), masterKey: a.me.masterKey };
      const web = await new World().user('web', { as });
      const offline = async () => {
        throw new Error('no server');
      };
      // (No server: no files. The phone's are read below.)
      web.engine.files.put = offline;
      const { spaces, items } = await (async () => {
        // (A list of the first that isn't in the later one keeps its copy.)
        const ids = { spaces: {}, items: {} };
        for (const b of [first, later]) {
          const real = web.engine.restoreBackup.bind(web.engine);
          web.engine.restoreBackup = async (...args) => {
            const said = await real(...args);
            Object.assign(ids.spaces, said.spaces);
            Object.assign(ids.items, said.items);
            return said;
          };
          await restoreFrom(b.file, web.engine, null, offline);
          web.engine.restoreBackup = real;
        }
        return ids;
      })();
      // Both as the backup calls them; a copy's key and owner are made anew on each.
      const plain = (records: LocalRecord[], c: Restored) => {
        const ids = Object.entries({ ...c.spaces, ...c.items, [c.from]: c.to });
        const back = Object.fromEntries(ids.map(([was, now]) => [now, was]));
        const was = (id: string) => back[id] ?? id;
        return records
          .filter((r) => typeOf(r) !== 'key')
          .map((r) => {
            const payload = swap(r.payload, back) as object;
            const made = typeOf(r) === 'owner' ? { t: '' } : {};
            const at = { id: was(r.id), spaceId: was(r.spaceId) };
            return line({ ...r, ...at, payload: { ...payload, ...made } } as LocalRecord);
          });
      };
      expectEqual(
        plain(there.own.records, there.c),
        plain(await all(web.engine), restoredTo(later, as.id, { spaces, items })),
      );
      const next = await new World().user('next');
      await restore(there.own, a, next);
      await expectFiles(next, await all(next.engine));
    }));
});
