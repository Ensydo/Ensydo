// Logout and account switches must not drop deletions that are still waiting to go out.
// The CLI's `unsynced` is the same count as the web app's `App.unsynced` (session.ts says so).
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { logout, type CliEnv } from './session.js';
import { SqliteStorage } from './storage.js';

const homes: string[] = [];
afterEach(() => {
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true });
});

/** A logged-in CLI home whose server can't be reached, with `meta` waiting in its database */
async function home(meta: Record<string, string>): Promise<CliEnv> {
  const dir = mkdtempSync(join(tmpdir(), 'ensydo-logout-'));
  homes.push(dir);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'session.json'),
    JSON.stringify({
      server: 'http://127.0.0.1:1',
      userId: 'u1',
      email: 'a@example.com',
      token: 't',
    }),
  );
  const storage = SqliteStorage.open(join(dir, 'ensydo.db'));
  for (const [key, value] of Object.entries(meta)) await storage.setMeta(key, value);
  storage.close();
  return {
    home: dir,
    fetch: () => Promise.reject(new TypeError('fetch failed')),
    out: () => {},
    err: () => {},
    password: () => Promise.resolve(''),
  };
}

test('logout does not drop a delete-for-good that has not reached the server', async () => {
  // What engine.purge() leaves when the push fails: the record is gone here, the purge queued.
  const env = await home({ purges: JSON.stringify([{ space_id: 's1', id: 'task1' }]) });
  await expect(logout(env)).rejects.toThrow(/not synced/);
  expect(existsSync(join(env.home, 'ensydo.db'))).toBe(true);
});

test('logout does not drop a list deletion that has not reached the server', async () => {
  const env = await home({ spaceDeletes: JSON.stringify(['s1']) });
  await expect(logout(env)).rejects.toThrow(/not synced/);
  expect(existsSync(join(env.home, 'ensydo.db'))).toBe(true);
});
