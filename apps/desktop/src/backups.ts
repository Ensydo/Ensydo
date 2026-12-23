import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat, type FileHandle } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { crc32 } from 'node:zlib';

/**
 * Backups (docs/architecture.md, "The desktop app"). Two kinds:
 *
 * - **The daily backups**: the web app's encrypted backups (apps/web/src/lib/backup.ts, the
 *   Android app's format and code) written into a folder by this process, which plays the part
 *   of the Android app's BackupFolderPlugin. The folder is `~/Documents/Ensydo backups` unless the
 *   user picks another (the file chooser, a portal in the Flatpak); 7 daily and 4 weekly ones
 *   are kept. Only files this app wrote for the same account are deleted (`Made`): others in the
 *   folder, another computer's or another account's, stay.
 * - **Before an update that changes the local database format**: a copy of the data folder's
 *   IndexedDB and Local Storage, made at the first start of the new version before its window
 *   opens (so before the database is upgraded), into `before-update/` in the data folder, apart
 *   from the rotation. Made by the new version, it works however the update came (Flatpak,
 *   the Windows installer).
 */

/** The default folder's name, in the user's Documents. */
export const FOLDER_NAME = 'Ensydo backups';

export const defaultFolder = (documents: string) => join(documents, FOLDER_NAME);

/** How many of each are kept: the newest backup of each of the last 7 days and the last 4 weeks. */
export const KEEP_DAILY = 7;
export const KEEP_WEEKLY = 4;

/** The pre-update copies kept (each is the whole database, attachments and all). */
export const KEEP_BEFORE_UPDATE = 3;

/** A backup's name, as backup.ts makes it: `ensydo-backup-2026-10-22-0815.zip`, `-0815-2.zip` for a second. */
const NAME = /^ensydo-backup-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(?:-(\d+))?\.zip$/;

export interface Parsed {
  name: string;
  /** Local time of day it was made, from its name */
  at: Date;
  /** The second (third…) one of the same minute */
  n: number;
}

export function parseName(name: string): Parsed | null {
  const m = NAME.exec(name);
  if (!m) return null;
  const [, y, mo, d, h, mi, n] = m;
  const at = new Date(+y!, +mo! - 1, +d!, +h!, +mi!);
  if (Number.isNaN(at.getTime()) || at.getDate() !== +d!) return null;
  return { name, at, n: n ? +n : 1 };
}

const newestFirst = (a: Parsed, b: Parsed) => b.at.getTime() - a.at.getTime() || b.n - a.n;

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** ISO 8601 week (Monday first), like `2026-W44`. */
export function weekKey(d: Date): string {
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  // The week's Thursday decides its year.
  t.setDate(t.getDate() + 3 - ((t.getDay() + 6) % 7));
  const jan4 = new Date(t.getFullYear(), 0, 4);
  const week =
    1 +
    Math.round(((t.getTime() - jan4.getTime()) / 86_400_000 - 3 + ((jan4.getDay() + 6) % 7)) / 7);
  return `${t.getFullYear()}-W${week}`;
}

/**
 * Which backups to keep, like restic's `--keep-daily 7 --keep-weekly 4`: the newest of each of
 * the last 7 days that have one, and the newest of each of the last 4 weeks that have one (often
 * the same files). Names that aren't backups aren't touched (not in the result: the caller only
 * deletes backups).
 */
export function toKeep(names: readonly string[], daily = KEEP_DAILY, weekly = KEEP_WEEKLY) {
  const all = names.map(parseName).filter((p): p is Parsed => !!p);
  all.sort(newestFirst);
  const keep = new Set<string>();
  const pick = (key: (d: Date) => string, count: number) => {
    const seen = new Set<string>();
    for (const p of all) {
      const k = key(p.at);
      if (seen.has(k)) continue;
      if (seen.size === count) break;
      seen.add(k);
      keep.add(p.name);
    }
  };
  pick(dayKey, daily);
  pick(weekKey, weekly);
  return keep;
}

/**
 * `~/Documents/Ensydo backups` as the user knows it. In the Flatpak a folder picked through the
 * FileChooser portal is a document portal path (`/run/user/1000/doc/1a2b3c4d/My backups`): shown
 * as its real place, which `hostPath` asks the Documents portal for, else by its name.
 */
export function displayPath(
  path: string,
  home = homedir(),
  hostPath: (id: string) => string | null = portalHostPath,
): string {
  const doc = DOC.exec(path);
  if (doc) {
    const [, id, name, rest = ''] = doc;
    const host = hostPath(id!);
    if (!host) return name!;
    path = host + rest;
  }
  return home && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/** A document portal path: `/run/user/<uid>/doc/<id>/<name>[/more]`. */
const DOC = /^\/run\/user\/\d+\/doc\/([A-Za-z0-9]+)\/([^/]+)(\/.*)?$/;

const hostPaths = new Map<string, string | null>();

/**
 * Where a document portal entry really is, from `org.freedesktop.portal.Documents.GetHostPaths`
 * (xdg-desktop-portal 1.17+), through the runtime's `gdbus`. Null when that fails (older portal,
 * no gdbus, the entry gone). Remembered: it doesn't change while the app runs.
 */
function portalHostPath(id: string): string | null {
  if (hostPaths.has(id)) return hostPaths.get(id)!;
  let found: string | null = null;
  try {
    const out = execFileSync(
      'gdbus',
      [
        'call',
        '--session',
        '--dest',
        'org.freedesktop.portal.Documents',
        '--object-path',
        '/org/freedesktop/portal/documents',
        '--method',
        'org.freedesktop.portal.Documents.GetHostPaths',
        `['${id}']`,
      ],
      { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    found = parseHostPaths(out).get(id) ?? null;
  } catch {
    // Not there: the name is shown.
  }
  hostPaths.set(id, found);
  return found;
}

/**
 * gdbus's text of GetHostPaths' `a{say}`: `({'1a2b3c4d': b'/home/me/My backups'},)`. Byte
 * strings come as `b'…'` with C escapes (octal for bytes outside ASCII), or as `[byte 0x2f, …]`
 * without a trailing NUL.
 */
export function parseHostPaths(out: string): Map<string, string> {
  const found = new Map<string, string>();
  const entry = /'([A-Za-z0-9]+)': (?:b'((?:[^'\\]|\\.)*)'|b"((?:[^"\\]|\\.)*)"|\[([^\]]*)\])/g;
  for (const m of out.matchAll(entry)) {
    const [, id, single, double, list] = m;
    const bytes =
      list !== undefined
        ? list
            .split(',')
            .map((b) => b.trim().replace(/^byte /, ''))
            .filter(Boolean)
            .map(Number)
        : unescape(single ?? double ?? '');
    while (bytes.at(-1) === 0) bytes.pop();
    if (bytes.length && bytes.every((b) => Number.isInteger(b) && b >= 0 && b < 256))
      found.set(id!, Buffer.from(bytes).toString('utf8'));
  }
  return found;
}

const ESCAPES: Record<string, number> = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11 };

function unescape(s: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c !== '\\') {
      bytes.push(...Buffer.from(c, 'utf8'));
      continue;
    }
    const next = s[++i] ?? '';
    const oct = /^[0-7]{1,3}/.exec(s.slice(i))?.[0];
    const hex = /^x([0-9a-fA-F]{2})/.exec(s.slice(i));
    if (oct) {
      bytes.push(parseInt(oct, 8));
      i += oct.length - 1;
    } else if (hex) {
      bytes.push(parseInt(hex[1]!, 16));
      i += 2;
    } else bytes.push(ESCAPES[next] ?? next.charCodeAt(0));
  }
  return bytes;
}

const PART = '.part';

/**
 * A backup this app wrote. The rotation deletes only these, and only while the file is still the
 * one written (`size` and `tail`): a folder that syncs holds other devices' backups too, whose
 * names look the same.
 */
interface Made {
  /** Whose backup: the user ID (a local profile has one too) */
  owner: string;
  dir: string;
  name: string;
  /** Unset until it's complete: then it's still `<name>.part` */
  size?: number;
  /** CRC-32 of the last TAIL bytes: the zip's directory, with its entries' checksums */
  tail?: number;
}

const TAIL = 4096;

/** The checksum of a file's end, as `Made.tail` has it. */
async function tailOf(path: string, size: number): Promise<number> {
  const file = await open(path, 'r');
  try {
    const buf = Buffer.alloc(Math.min(size, TAIL));
    const { bytesRead } = await file.read(buf, 0, buf.length, size - buf.length);
    return crc32(buf.subarray(0, bytesRead));
  } finally {
    await file.close();
  }
}

/** A backup being written, with how much of it there is and its last bytes so far */
interface Writing {
  file: FileHandle;
  dir: string;
  name: string;
  owner: string;
  size: number;
  end: Buffer;
  /** Being finished: its part file is still in use */
  closing?: boolean;
}

/**
 * The folder's backups being written and read, by handle (the web app's FolderPlugin calls,
 * through the preload script). Data goes as base64 like over the Android bridge, so backup.ts
 * stays the same for both.
 */
export class BackupFolder {
  private writing = new Map<string, Writing>();
  private reading = new Map<string, FileHandle>();

  /** `list`: the file that remembers the backups made here (`Made`). */
  constructor(readonly list: string) {}

  /** The backups made here; none when the file doesn't read, so nothing is deleted. */
  private made(): Made[] {
    try {
      const all = JSON.parse(readFileSync(this.list, 'utf8')) as unknown;
      return Array.isArray(all) ? (all as Made[]) : [];
    } catch {
      return [];
    }
  }

  /** Not saved (a full disk): the backup itself is fine, its file just stays in the folder. */
  private remember(change: (all: Made[]) => Made[]) {
    try {
      writeFileSync(`${this.list}.tmp`, JSON.stringify(change(this.made())));
      renameSync(`${this.list}.tmp`, this.list);
    } catch (err) {
      console.warn(`The list of backups wasn't saved: ${String(err)}`);
    }
  }

  /** Starts a new backup of `owner`'s: written as `<name>.part`, renamed when it's complete. */
  async create(
    dir: string,
    wanted: string,
    owner: string,
  ): Promise<{ handle: string; id: string }> {
    const parsed = parseName(wanted);
    if (!parsed || basename(wanted) !== wanted) throw new Error('Not a backup name');
    await mkdir(dir, { recursive: true });
    const taken = new Set(await readdir(dir));
    const busy = new Set([...this.writing.values()].map((w) => w.name));
    let name = wanted;
    for (let n = 2; taken.has(name) || taken.has(name + PART) || busy.has(name); n++)
      name = wanted.replace(/\.zip$/, `-${n}.zip`);
    const file = await open(join(dir, name + PART), 'wx');
    const handle = randomUUID();
    this.writing.set(handle, { file, dir, name, owner, size: 0, end: Buffer.alloc(0) });
    // An older one of this name is gone, or the name would have been taken.
    this.remember((all) => [
      ...all.filter((m) => m.dir !== dir || m.name !== name),
      { owner, dir, name },
    ]);
    return { handle, id: name };
  }

  async write(handle: string, data: string) {
    const w = this.writing.get(handle);
    if (!w) throw new Error('Not open');
    const piece = Buffer.from(data, 'base64');
    // writeFile: goes on until all of it is written (`write` may stop short on a full disk).
    await w.file.writeFile(piece);
    w.size += piece.length;
    w.end = Buffer.concat([w.end, piece.subarray(-TAIL)]).subarray(-TAIL);
  }

  /** Finishes a backup, then deletes its owner's earlier ones the rotation doesn't keep. */
  async close(handle: string) {
    const w = this.writing.get(handle);
    if (!w || w.closing) throw new Error('Not open');
    w.closing = true;
    const part = join(w.dir, w.name + PART);
    let name = w.name;
    try {
      await w.file.sync();
      const { size } = await w.file.stat();
      await w.file.close();
      if (size !== w.size) throw new Error('The backup is incomplete');
      // A sync client can have brought another device's backup of this minute meanwhile.
      for (let n = 2; existsSync(join(w.dir, name)); n++)
        name = w.name.replace(/(-\d{4})(?:-\d+)?\.zip$/, `$1-${n}.zip`);
      await rename(part, join(w.dir, name));
    } catch (err) {
      await rm(part, { force: true });
      this.forget(w);
      throw err;
    } finally {
      this.writing.delete(handle);
    }
    this.remember((all) => [
      ...all.filter((m) => m.dir !== w.dir || (m.name !== w.name && m.name !== name)),
      { owner: w.owner, dir: w.dir, name, size: w.size, tail: crc32(w.end) },
    ]);
    await this.prune(w.dir, w.owner);
  }

  private forget({ dir, name }: { dir: string; name: string }) {
    this.remember((all) => all.filter((m) => m.dir !== dir || m.name !== name));
  }

  /** Gives up a backup being written and deletes it. */
  async abort(handle: string) {
    const w = this.writing.get(handle);
    if (!w || w.closing) return;
    this.writing.delete(handle);
    await w.file.close().catch(() => undefined);
    await rm(join(w.dir, w.name + PART), { force: true });
    this.forget(w);
  }

  /**
   * Deletes the backups the rotation drops, and parts left by a run that was cut off: only what
   * was written here for `owner`. A file that changed since isn't ours any more: it stays (the
   * ones kept are compared by size only). One
   * that can't be read or deleted now (a sync client holds it, the network is gone) is tried
   * again after the next backup; the one just made is fine all the same.
   */
  private async prune(dir: string, owner: string) {
    const busy = new Set([...this.writing.values()].map((w) => join(w.dir, w.name)));
    const ours = new Map<string, Made>();
    for (const m of this.made()) {
      const path = join(dir, m.name);
      if (m.owner !== owner || m.dir !== dir || busy.has(path) || !parseName(m.name)) continue;
      try {
        if (m.size === undefined) {
          await rm(path + PART, { force: true });
          this.forget(m);
        } else if ((await stat(path)).size === m.size) ours.set(m.name, m);
        else this.forget(m);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') this.forget(m);
        else if (m.size !== undefined) ours.set(m.name, m);
      }
    }
    const keep = toKeep([...ours.keys()]);
    for (const m of ours.values()) {
      if (keep.has(m.name)) continue;
      const path = join(dir, m.name);
      try {
        // Read only now: the ones kept may be in the cloud only, and reading would fetch them.
        if ((await tailOf(path, m.size!)) === m.tail) await rm(path, { force: true });
        this.forget(m);
      } catch (err) {
        console.warn(
          `An old backup wasn't deleted: ${String((err as NodeJS.ErrnoException).code)}`,
        );
      }
    }
  }

  /** The newest complete backup in the folder, opened to read (attachments the cache lacks). */
  async openLatest(dir: string): Promise<string | null> {
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return null;
    }
    const latest = names
      .map(parseName)
      .filter((p): p is Parsed => !!p)
      .sort(newestFirst)[0];
    if (!latest) return null;
    const file = await open(join(dir, latest.name), 'r').catch(() => null);
    if (!file) return null;
    const handle = randomUUID();
    this.reading.set(handle, file);
    return handle;
  }

  /** The next bytes (base64, at most `length`) of a backup opened to read; "" at its end. */
  async read(handle: string, length: number): Promise<string> {
    const file = this.reading.get(handle);
    if (!file) throw new Error('Not open');
    const buf = Buffer.alloc(Math.max(1, Math.min(length, 8 * 1024 * 1024)));
    const { bytesRead } = await file.read(buf, 0, buf.length, null);
    return buf.subarray(0, bytesRead).toString('base64');
  }

  async closeRead(handle: string) {
    const file = this.reading.get(handle);
    this.reading.delete(handle);
    await file?.close().catch(() => undefined);
  }
}

// Before an update

/** What the web app keeps in the data folder (Chromium's folders for the app's origin and others). */
const DATA = ['IndexedDB', 'Local Storage'];

export const BEFORE_UPDATE = 'before-update';

const stamp = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;

const hasFiles = (dir: string): boolean => {
  try {
    return readdirSync(dir).some((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? hasFiles(path) : true;
    });
  } catch {
    return false;
  }
};

/**
 * The copy before an update (at start, before the window): when the web build's database version
 * (`DB_VERSION` in apps/web/src/lib/storage.ts, `db-version` next to the build) differs from the
 * one the last start ran with (`last`; unknown for data from before this was written down), and
 * there's data to lose. Returns the copy's folder, or null when none was needed. Throws when the
 * copy failed (the caller asks the user before going on).
 */
export function copyBeforeUpdate(
  userData: string,
  last: number | undefined,
  current: number,
  now = new Date(),
): string | null {
  if (last === current) return null;
  if (!DATA.some((d) => hasFiles(join(userData, d)))) return null;
  const root = join(userData, BEFORE_UPDATE);
  const to = join(root, `${stamp(now)}-db${last ?? 'unknown'}-to-db${current}`);
  mkdirSync(to, { recursive: true });
  try {
    for (const d of DATA) {
      const from = join(userData, d);
      if (existsSync(from)) cpSync(from, join(to, d), { recursive: true });
    }
  } catch (err) {
    rmSync(to, { recursive: true, force: true });
    throw err;
  }
  // The newest few; the rotation of the daily backups never touches these.
  const copies = readdirSync(root).sort().reverse();
  for (const old of copies.slice(KEEP_BEFORE_UPDATE))
    rmSync(join(root, old), { recursive: true, force: true });
  return to;
}

/**
 * The first database version that seals records with the device's local key (apps/web
 * src/lib/storage.ts, version 11): a copy of an older database holds the records in plain text.
 */
export const SEALED_DB_VERSION = 11;

/** A copy's folder name, as copyBeforeUpdate makes it: `<stamp>-db<last|unknown>-to-db<current>`. */
const COPY = /-db(\d+|unknown)-to-db\d+$/;

/**
 * At start, before a new copy: deletes the copies made from a database before SEALED_DB_VERSION
 * (or of a version unknown, from before it was written down), which hold the records unsealed.
 */
export function dropPlainCopies(userData: string) {
  const root = join(userData, BEFORE_UPDATE);
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return;
  }
  for (const name of names) {
    const from = COPY.exec(name)?.[1];
    if (from === undefined) continue;
    if (from === 'unknown' || Number(from) < SEALED_DB_VERSION)
      rmSync(join(root, name), { recursive: true, force: true });
  }
}

/** When the account logs out: the copies before updates hold its data, so they go with it. */
export function dropBeforeUpdate(userData: string) {
  rmSync(join(userData, BEFORE_UPDATE), { recursive: true, force: true });
}

/** The database version of the web build next to the app (scripts/build.ts writes it). */
export function bundledDbVersion(web: string): number | null {
  try {
    const v = Number(readFileSync(join(web, 'db-version'), 'utf8').trim());
    return Number.isInteger(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}
