import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { dropOldDataFolder, OLD_DATA_DIR } from '../src/old-data';
import { DATA_DIR } from '../src/origin';

const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'old-data-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) {
    try {
      chmodSync(d, 0o700);
    } catch {
      // already gone
    }
    rmSync(d, { recursive: true, force: true });
  }
});

const quiet = () => {
  const lines: string[] = [];
  return { lines, log: (m: string) => void lines.push(m) };
};

/** An app data folder with the old folder (a database, a copy before an update) and the new one. */
function appDataWithOld() {
  const appData = temp();
  const old = join(appData, OLD_DATA_DIR);
  mkdirSync(join(old, 'IndexedDB', 'app_local_0.indexeddb.leveldb'), { recursive: true });
  writeFileSync(join(old, 'IndexedDB', 'app_local_0.indexeddb.leveldb', '000003.log'), 'records');
  mkdirSync(join(old, 'before-update', '20261101-0900-db10-to-db11'), { recursive: true });
  writeFileSync(join(old, 'before-update', '20261101-0900-db10-to-db11', 'db'), 'plain');
  const userData = join(appData, DATA_DIR);
  mkdirSync(userData);
  writeFileSync(join(userData, 'desktop.json'), '{}');
  mkdirSync(join(appData, 'Other app'));
  writeFileSync(join(appData, 'Other app', 'keep'), 'x');
  return { appData, old, userData };
}

describe('the data folder from before the rename', () => {
  it('is deleted with its database and copies before updates', () => {
    const { appData, old, userData } = appDataWithOld();
    const { log } = quiet();
    expect(dropOldDataFolder(appData, userData, log)).toBe(true);
    expect(existsSync(old)).toBe(false);
  });

  it('leaves everything else in the app data folder alone', () => {
    const { appData, userData } = appDataWithOld();
    dropOldDataFolder(appData, userData, quiet().log);
    expect(readdirSync(appData).sort()).toEqual([DATA_DIR, 'Other app'].sort());
    expect(readFileSync(join(userData, 'desktop.json'), 'utf8')).toBe('{}');
    expect(readFileSync(join(appData, 'Other app', 'keep'), 'utf8')).toBe('x');
  });

  it('does nothing when there is none', () => {
    const appData = temp();
    expect(dropOldDataFolder(appData, join(appData, DATA_DIR), quiet().log)).toBe(false);
  });

  it('leaves a symlink of that name and what it points to alone', () => {
    const appData = temp();
    const elsewhere = temp();
    writeFileSync(join(elsewhere, 'precious'), 'data');
    symlinkSync(elsewhere, join(appData, OLD_DATA_DIR));
    const { lines, log } = quiet();
    expect(dropOldDataFolder(appData, join(appData, DATA_DIR), log)).toBe(false);
    expect(readFileSync(join(appData, OLD_DATA_DIR, 'precious'), 'utf8')).toBe('data');
    expect(readFileSync(join(elsewhere, 'precious'), 'utf8')).toBe('data');
    expect(lines.join('\n')).toMatch(/symlink/);
  });

  it('never follows a symlink inside the old folder', () => {
    const { appData, old, userData } = appDataWithOld();
    const elsewhere = temp();
    writeFileSync(join(elsewhere, 'precious'), 'data');
    symlinkSync(elsewhere, join(old, 'link'));
    expect(dropOldDataFolder(appData, userData, quiet().log)).toBe(true);
    expect(readFileSync(join(elsewhere, 'precious'), 'utf8')).toBe('data');
  });

  it('leaves a file of that name alone', () => {
    const appData = temp();
    writeFileSync(join(appData, OLD_DATA_DIR), 'not a folder');
    expect(dropOldDataFolder(appData, join(appData, DATA_DIR), quiet().log)).toBe(false);
    expect(readFileSync(join(appData, OLD_DATA_DIR), 'utf8')).toBe('not a folder');
  });

  it('never deletes the running app’s own data folder', () => {
    const { appData, old } = appDataWithOld();
    // Misconfigured: the app's data folder is the old one, or inside it, or reached by a link.
    for (const userData of [old, join(old, '.'), join(old, 'sub')]) {
      const { lines, log } = quiet();
      expect(dropOldDataFolder(appData, userData, log)).toBe(false);
      expect(existsSync(join(old, 'before-update'))).toBe(true);
      expect(lines.join('\n')).toMatch(/own data folder/);
    }
    const link = join(temp(), 'data');
    symlinkSync(old, link);
    expect(dropOldDataFolder(appData, link, quiet().log)).toBe(false);
    expect(existsSync(join(old, 'before-update'))).toBe(true);
  });

  it('only logs when deleting fails', () => {
    const { appData, old, userData } = appDataWithOld();
    // A folder whose entries can't be removed (not as root, which may remove anything).
    chmodSync(join(old, 'before-update'), 0o500);
    const { lines, log } = quiet();
    expect(() => dropOldDataFolder(appData, userData, log)).not.toThrow();
    if (process.getuid?.() !== 0) {
      expect(lines.join('\n')).toMatch(/failed/);
      expect(existsSync(old)).toBe(true);
    }
    if (existsSync(old)) chmodSync(join(old, 'before-update'), 0o700);
  });
});
