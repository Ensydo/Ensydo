import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { readPrefs, updatePrefs, writePrefs } from '../src/background';

/** The next write to a file stops halfway, as at a crash or with the disk full. */
const disk = vi.hoisted(() => ({ tearNext: false }));
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return {
    ...fs,
    writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
      if (!disk.tearNext) return fs.writeFileSync(...args);
      disk.tearNext = false;
      const [to, data] = args;
      fs.writeFileSync(to, String(data).slice(0, String(data).length / 2));
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    },
  };
});

const prefsFile = () => join(mkdtempSync(join(tmpdir(), 'ensydo-desktop-prefs-')), 'desktop.json');

describe('the desktop settings file', () => {
  it('keeps the old settings whole when a write stops halfway', () => {
    const file = prefsFile();
    writePrefs(file, { autostart: false, backupDir: null, dbVersion: 3 });
    disk.tearNext = true;
    expect(() => writePrefs(file, { autostart: false, backupDir: '/home/me/Backups' })).toThrow(
      /ENOSPC/,
    );
    expect(readPrefs(file)).toEqual({ autostart: false, backupDir: null, dbVersion: 3 });
  });

  it('reads a torn file as off, not as nothing decided yet, and keeps it aside', () => {
    const file = prefsFile();
    // Never saved: the first start turns the start at login on, backups go to the default folder.
    expect(readPrefs(file)).toEqual({});
    const torn = '{"autostart":false,"backupDir":"/home/me/Ba';
    writeFileSync(file, torn);
    expect(readPrefs(file)).toEqual({ autostart: false, backupDir: null });
    expect(readFileSync(`${file}.corrupt`, 'utf8')).toBe(torn);
    // Saved so: still off at the next start, until the user turns them on.
    expect(readPrefs(file)).toEqual({ autostart: false, backupDir: null });
    writeFileSync(file, 'null');
    expect(readPrefs(file)).toEqual({ autostart: false, backupDir: null });
  });

  it("doesn't stop the start when the settings can't be written (audit 09-05)", () => {
    const file = prefsFile();
    writePrefs(file, { autostart: false, dbVersion: 3 });
    // The same database format as last time: nothing to write, so a full disk doesn't matter.
    disk.tearNext = true;
    expect(updatePrefs(file, { dbVersion: 3 })).toBe(true);
    disk.tearNext = false;
    // A full disk or a folder that can't be written: false, not an error that ends the start.
    disk.tearNext = true;
    expect(updatePrefs(file, { dbVersion: 4 })).toBe(false);
    expect(readPrefs(file)).toEqual({ autostart: false, dbVersion: 3 });
    expect(updatePrefs(join(file, 'gone', 'desktop.json'), { dbVersion: 4 })).toBe(false);
    expect(updatePrefs(file, { dbVersion: 4 })).toBe(true);
    expect(readPrefs(file)).toEqual({ autostart: false, dbVersion: 4 });
  });
});
