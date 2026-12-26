import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BackupFolder,
  copyBeforeUpdate,
  displayPath,
  dropBeforeUpdate,
  dropPlainCopies,
  parseHostPaths,
  parseName,
  toKeep,
  weekKey,
} from '../src/backups';

const name = (d: Date, n = 1) =>
  `ensydo-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${n > 1 ? `-${n}` : ''}.zip`;

/** One backup a day at 8:15 for `days` days up to Mon 2026-11-02. */
const daily = (days: number) =>
  Array.from({ length: days }, (_, i) => name(new Date(2026, 10, 2 - i, 8, 15)));

describe('backup names', () => {
  it('reads the names backup.ts gives, and nothing else', () => {
    expect(parseName('ensydo-backup-2026-10-22-0815.zip')?.at).toEqual(
      new Date(2026, 9, 22, 8, 15),
    );
    expect(parseName('ensydo-backup-2026-10-22-0815-2.zip')?.n).toBe(2);
    expect(parseName('ensydo-backup-2026-10-22-0815.zip.part')).toBeNull();
    expect(parseName('ensydo-backup-2026-02-30-0815.zip')).toBeNull();
    expect(parseName('notes.zip')).toBeNull();
  });

  it('knows ISO weeks', () => {
    expect(weekKey(new Date(2026, 10, 2))).toBe('2026-W45');
    expect(weekKey(new Date(2026, 10, 1))).toBe('2026-W44');
    // 2027-01-01 is a Friday: still the last week of 2026.
    expect(weekKey(new Date(2027, 0, 1))).toBe('2026-W53');
    expect(weekKey(new Date(2024, 11, 30))).toBe('2025-W1');
  });

  it('shows the home folder as ~', () => {
    expect(displayPath('/home/me/Documents/Ensydo backups', '/home/me')).toBe(
      '~/Documents/Ensydo backups',
    );
    expect(displayPath('/mnt/nas/ensydo', '/home/me')).toBe('/mnt/nas/ensydo');
  });

  it('shows a document portal folder (a pick in the Flatpak) where it really is', () => {
    const hosts: Record<string, string> = { '1a2b3c4d': '/home/me/My backups', ff00: '/mnt/nas/b' };
    const host = (id: string) => hosts[id] ?? null;
    const doc = '/run/user/1000/doc/1a2b3c4d/My backups';
    expect(displayPath(doc, '/home/me', host)).toBe('~/My backups');
    expect(displayPath(`${doc}/inner`, '/home/me', host)).toBe('~/My backups/inner');
    expect(displayPath('/run/user/1000/doc/ff00/b', '/home/me', host)).toBe('/mnt/nas/b');
    // The portal can't say (older than 1.17, no gdbus): the folder's name.
    expect(displayPath('/run/user/1000/doc/9999/Old backups', '/home/me', host)).toBe(
      'Old backups',
    );
  });

  it("reads gdbus's answer to GetHostPaths", () => {
    expect(parseHostPaths("({'1a2b3c4d': b'/home/me/My backups'},)\n")).toEqual(
      new Map([['1a2b3c4d', '/home/me/My backups']]),
    );
    // Bytes outside ASCII as octal escapes, quotes, two entries.
    expect(
      parseHostPaths(
        `({'a1': b'/home/me/Sicherungsk\\303\\244sten', 'b2': b"/home/me/Carol' backups"},)`,
      ),
    ).toEqual(
      new Map([
        ['a1', '/home/me/Sicherungskästen'],
        ['b2', "/home/me/Carol' backups"],
      ]),
    );
    expect(parseHostPaths("({'c3': [byte 0x2f, 0x74, 0x6d, 0x70]},)")).toEqual(
      new Map([['c3', '/tmp']]),
    );
    expect(parseHostPaths('(@a{say} {},)')).toEqual(new Map());
  });
});

describe('the rotation', () => {
  it('keeps the last 7 days and 4 weeks', () => {
    const keep = [...toKeep(daily(60))].sort().reverse();
    expect(keep).toEqual([
      // The last 7 days (Mon 2026-11-02 back to Tue 10-27)
      ...daily(7),
      // The newest of the 4 newest weeks: W45 (11-02), W44 (Sun 11-01), W43 (10-25), W42 (10-18)
      name(new Date(2026, 9, 25, 8, 15)),
      name(new Date(2026, 9, 18, 8, 15)),
    ]);
  });

  it('keeps only the newest backup of a day', () => {
    const names = [
      name(new Date(2026, 10, 2, 8, 15)),
      name(new Date(2026, 10, 2, 8, 15), 2),
      name(new Date(2026, 10, 2, 19, 0)),
      name(new Date(2026, 10, 1, 8, 15)),
    ];
    expect(toKeep(names)).toEqual(new Set([names[2], names[3]]));
  });

  it('counts days and weeks that have backups, not calendar days (the computer was off)', () => {
    const names = [0, 10, 20, 30, 40, 50, 60, 70, 80].map((i) =>
      name(new Date(2026, 10, 2 - i, 8, 15)),
    );
    expect(toKeep(names).size).toBe(7);
  });
});

// Each backup is flushed to the disk (fsync), which took 130 ms on a busy CI runner; some tests write 40.
describe('the folder', { timeout: 30_000 }, () => {
  const tmp = () => mkdtempSync(join(tmpdir(), 'ensydo-backups-'));

  /** The app's list of the backups it made (in its data folder) */
  const list = () => join(mkdtempSync(join(tmpdir(), 'ensydo-profile-')), 'backups-made.json');

  async function backUp(folder: BackupFolder, dir: string, wanted: string, owner = 'me') {
    const { handle, id } = await folder.create(dir, wanted, owner);
    await folder.write(handle, Buffer.from(`${owner}'s ${wanted}`).toString('base64'));
    await folder.close(handle);
    return id;
  }

  it('writes a backup as a part file, renames it when complete and prunes the ones it made', async () => {
    const dir = tmp();
    const made = list();
    writeFileSync(join(dir, 'notes.txt'), 'mine');
    // Started again before each one, as after a restart: the list is kept.
    for (const n of daily(30).slice(1).reverse()) await backUp(new BackupFolder(made), dir, n);
    const folder = new BackupFolder(made);
    const { handle, id } = await folder.create(dir, daily(1)[0]!, 'me');
    expect(id).toBe(daily(1)[0]);
    await folder.write(handle, Buffer.from('new backup').toString('base64'));
    expect(readdirSync(dir)).toContain(`${id}.part`);
    expect(readdirSync(dir)).not.toContain(id);
    await folder.close(handle);
    expect(readFileSync(join(dir, id), 'utf8')).toBe('new backup');
    // 7 days and 2 more weeks, and what isn't a backup.
    const left = readdirSync(dir).sort();
    expect(left).toEqual([...toKeep(daily(30)), 'notes.txt'].sort());
    expect(left).toHaveLength(10);
  });

  it('leaves backups it has not made: another device, an earlier installation, a part of theirs', async () => {
    const dir = tmp();
    const theirs = daily(30).slice(2);
    for (const n of theirs) writeFileSync(join(dir, n), 'theirs');
    writeFileSync(join(dir, `${daily(2)[1]!}.part`), 'being written there');
    const folder = new BackupFolder(list());
    await backUp(folder, dir, daily(1)[0]!);
    expect(readdirSync(dir)).toEqual(
      expect.arrayContaining([...theirs, `${daily(2)[1]!}.part`, daily(1)[0]!]),
    );
    expect(readdirSync(dir)).toHaveLength(30);
  });

  it("leaves another account's backups, and tidies up its own when it comes back", async () => {
    const dir = tmp();
    const folder = new BackupFolder(list());
    const days = daily(40).reverse();
    for (const n of days.slice(0, 9)) await backUp(folder, dir, n, 'ada');
    const adas = readdirSync(dir);
    for (const n of days.slice(9, 39)) await backUp(folder, dir, n, 'ben');
    expect(readdirSync(dir)).toEqual(expect.arrayContaining(adas));
    await backUp(folder, dir, days[39]!, 'ada');
    const bens = days.slice(9, 39);
    const left = readdirSync(dir);
    expect(left.filter((n) => bens.includes(n)).sort()).toEqual([...toKeep(bens)].sort());
    expect(left.filter((n) => !bens.includes(n)).sort()).toEqual(
      [...toKeep([...adas, days[39]!])].sort(),
    );
  });

  it('leaves a file that another device has put in the place of its own', async () => {
    const dir = tmp();
    const folder = new BackupFolder(list());
    const [second, first] = [name(new Date(2026, 10, 2, 9, 0)), name(new Date(2026, 10, 2, 8, 0))];
    await backUp(folder, dir, first);
    // The same length, so only the content tells them apart.
    writeFileSync(join(dir, first), 'x'.repeat(readFileSync(join(dir, first)).length));
    await backUp(folder, dir, second);
    expect(readdirSync(dir).sort()).toEqual([first, second]);
  });

  it('deletes its own part file left by a run that was cut off', async () => {
    const dir = tmp();
    const made = list();
    const { handle, id } = await new BackupFolder(made).create(dir, daily(2)[1]!, 'me');
    expect(handle).toBeTruthy();
    expect(readdirSync(dir)).toEqual([`${id}.part`]);
    await backUp(new BackupFolder(made), dir, daily(1)[0]!);
    expect(readdirSync(dir)).toEqual([daily(1)[0]]);
  });

  it("a backup is fine when an old one can't be deleted yet, which goes after the next one", async () => {
    const dir = tmp();
    const folder = new BackupFolder(list());
    const [first, second, third] = [8, 9, 10].map((h) => name(new Date(2026, 10, 2, h, 0)));
    await backUp(folder, dir, first!);
    const old = readFileSync(join(dir, first!));
    // What can't be read or deleted as a file: a folder of its name and size stands in for a lock.
    rmSync(join(dir, first!));
    mkdirSync(join(dir, first!));
    const size = statSync(join(dir, first!)).size;
    const made = JSON.parse(readFileSync(folder.list, 'utf8')) as { size: number }[];
    writeFileSync(folder.list, JSON.stringify(made.map((m) => ({ ...m, size }))));
    await backUp(folder, dir, second!);
    expect(readdirSync(dir).sort()).toEqual([first, second]);
    rmdirSync(join(dir, first!));
    writeFileSync(join(dir, first!), old);
    writeFileSync(
      folder.list,
      readFileSync(folder.list, 'utf8').replace(`"size":${size},`, `"size":${old.length},`),
    );
    await backUp(folder, dir, third!);
    expect(readdirSync(dir)).toEqual([third]);
  });

  it("doesn't write over another device's backup that came while it was writing", async () => {
    const dir = tmp();
    const folder = new BackupFolder(list());
    const { handle, id } = await folder.create(dir, daily(1)[0]!, 'me');
    await folder.write(handle, Buffer.from('mine').toString('base64'));
    writeFileSync(join(dir, id), 'theirs');
    await folder.close(handle);
    expect(readFileSync(join(dir, id), 'utf8')).toBe('theirs');
    expect(readdirSync(dir).sort()).toEqual([id.replace('.zip', '-2.zip'), id].sort());
    expect(readFileSync(join(dir, id.replace('.zip', '-2.zip')), 'utf8')).toBe('mine');
    // And again, from a name that has a number already.
    const next = await folder.create(dir, id, 'me');
    expect(next.id).toBe(id.replace('.zip', '-3.zip'));
    writeFileSync(join(dir, next.id), 'theirs too');
    await folder.close(next.handle);
    expect(readFileSync(join(dir, next.id), 'utf8')).toBe('theirs too');
    expect(readdirSync(dir)).toContain(id.replace('.zip', '-4.zip'));
  });

  it("a backup given up is forgotten: another device's part file of that name stays", async () => {
    const dir = tmp();
    const folder = new BackupFolder(list());
    const { handle, id } = await folder.create(dir, daily(2)[1]!, 'me');
    await folder.abort(handle);
    expect(readdirSync(dir)).toEqual([]);
    writeFileSync(join(dir, `${id}.part`), 'being written there');
    await backUp(folder, dir, daily(1)[0]!);
    expect(readdirSync(dir).sort()).toEqual([`${id}.part`, daily(1)[0]]);
  });

  it('a backup cut short on the disk fails and leaves the earlier one', async () => {
    const dir = tmp();
    const folder = new BackupFolder(list());
    const [first, second] = [8, 9].map((h) => name(new Date(2026, 10, 2, h, 0)));
    await backUp(folder, dir, first!);
    const { handle, id } = await folder.create(dir, second!, 'me');
    await folder.write(handle, Buffer.from('a whole backup').toString('base64'));
    truncateSync(join(dir, `${id}.part`), 5);
    await expect(folder.close(handle)).rejects.toThrow('incomplete');
    expect(readdirSync(dir)).toEqual([first]);
  });

  it('deletes nothing when its list is lost or torn', async () => {
    const dir = tmp();
    const made = list();
    const morning = name(new Date(2026, 10, 2, 8, 0));
    await backUp(new BackupFolder(made), dir, morning);
    writeFileSync(made, '[{"owner":');
    await backUp(new BackupFolder(made), dir, name(new Date(2026, 10, 2, 9, 0)));
    expect(readdirSync(dir)).toContain(morning);
  });

  it('never overwrites a backup of the same minute, and reads the newest complete one', async () => {
    const dir = tmp();
    const first = daily(1)[0]!;
    writeFileSync(join(dir, first), 'first');
    const folder = new BackupFolder(list());
    const { handle, id } = await folder.create(dir, first, 'me');
    expect(id).toBe(first.replace('.zip', '-2.zip'));
    // While it's written, the newest complete one is the first.
    const reading = (await folder.openLatest(dir))!;
    expect(Buffer.from(await folder.read(reading, 3), 'base64').toString()).toBe('fir');
    expect(Buffer.from(await folder.read(reading, 100), 'base64').toString()).toBe('st');
    expect(await folder.read(reading, 100)).toBe('');
    await folder.closeRead(reading);
    await folder.abort(handle);
    expect(readdirSync(dir)).toEqual([first]);
  });

  it("makes the folder, and refuses names that aren't backups", async () => {
    const dir = join(tmp(), 'Ensydo backups');
    const folder = new BackupFolder(list());
    await expect(folder.create(dir, '../evil.zip', 'me')).rejects.toThrow();
    expect(await folder.openLatest(dir)).toBeNull();
    const { handle } = await folder.create(dir, daily(1)[0]!, 'me');
    await folder.close(handle);
    expect(readdirSync(dir)).toEqual([daily(1)[0]]);
  });
});

describe('before an update', () => {
  function profile() {
    const userData = mkdtempSync(join(tmpdir(), 'ensydo-profile-'));
    mkdirSync(join(userData, 'IndexedDB/app_local_0.indexeddb.leveldb'), { recursive: true });
    writeFileSync(join(userData, 'IndexedDB/app_local_0.indexeddb.leveldb/000003.log'), 'tasks');
    mkdirSync(join(userData, 'Local Storage/leveldb'), { recursive: true });
    writeFileSync(join(userData, 'Local Storage/leveldb/000003.log'), 'settings');
    return userData;
  }

  it('copies the data when the database version changes, and only then', () => {
    const userData = profile();
    expect(copyBeforeUpdate(userData, 10, 10)).toBeNull();
    const to = copyBeforeUpdate(userData, 10, 11, new Date(2026, 10, 2, 9, 5, 7))!;
    expect(to).toBe(join(userData, 'before-update', '2026-11-02-090507-db10-to-db11'));
    expect(
      readFileSync(join(to, 'IndexedDB/app_local_0.indexeddb.leveldb/000003.log'), 'utf8'),
    ).toBe('tasks');
    expect(readFileSync(join(to, 'Local Storage/leveldb/000003.log'), 'utf8')).toBe('settings');
  });

  it('copies data from before the version was written down, but not an empty profile', () => {
    expect(copyBeforeUpdate(profile(), undefined, 10)).toMatch(/dbunknown-to-db10$/);
    const empty = mkdtempSync(join(tmpdir(), 'ensydo-profile-'));
    mkdirSync(join(empty, 'IndexedDB'));
    expect(copyBeforeUpdate(empty, undefined, 10)).toBeNull();
    expect(existsSync(join(empty, 'before-update'))).toBe(false);
  });

  it('keeps the newest 3 copies', () => {
    const userData = profile();
    for (let v = 10; v < 15; v++) copyBeforeUpdate(userData, v, v + 1, new Date(2026, 10, v));
    expect(readdirSync(join(userData, 'before-update')).sort()).toEqual([
      '2026-11-12-000000-db12-to-db13',
      '2026-11-13-000000-db13-to-db14',
      '2026-11-14-000000-db14-to-db15',
    ]);
  });

  it("logging out deletes every copy (they hold the account's data)", () => {
    const userData = profile();
    copyBeforeUpdate(userData, 11, 12, new Date(2026, 10, 14));
    copyBeforeUpdate(userData, 12, 13, new Date(2026, 10, 15));
    dropBeforeUpdate(userData);
    expect(existsSync(join(userData, 'before-update'))).toBe(false);
    // The data itself is the web app's to delete; nothing else in the folder is touched.
    expect(existsSync(join(userData, 'IndexedDB'))).toBe(true);
    dropBeforeUpdate(userData); // nothing there: no error
  });

  it('deletes the copies of databases from before encryption at rest (version 11), keeps the rest', () => {
    const userData = profile();
    copyBeforeUpdate(userData, undefined, 10, new Date(2026, 10, 1));
    copyBeforeUpdate(userData, 10, 11, new Date(2026, 10, 12));
    copyBeforeUpdate(userData, 11, 12, new Date(2026, 10, 14));
    mkdirSync(join(userData, 'before-update', 'something-else'));
    dropPlainCopies(userData);
    expect(readdirSync(join(userData, 'before-update')).sort()).toEqual([
      '2026-11-14-000000-db11-to-db12',
      'something-else',
    ]);
    dropPlainCopies(mkdtempSync(join(tmpdir(), 'ensydo-profile-'))); // no copies: no error
  });
});
