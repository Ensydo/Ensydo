import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT, type Row } from './land-queue.ts';
import {
  CONTEXT,
  describeHold,
  gate,
  HELD,
  holdCommand,
  holds,
  newest,
  readHold,
  shipping,
} from './release-hold.ts';
import { Exit } from './ship-logic.ts';

const T0 = Date.parse('2026-11-10T13:15:00Z');

/**
 * A fake Gitea keeping the status rows on ROOT and answering the combined status as Gitea does:
 * each context's newest row (by id), newest contexts first, 50 a page.
 */
function fakeGitea(opts: { landTickets?: number; broken?: boolean } = {}) {
  const rows: Row[] = [];
  let clock = T0;
  const add = (context: string, status: string, description: string) =>
    rows.push({
      id: rows.length + 1,
      context,
      status,
      description,
      created_at: new Date((clock += 60_000)).toISOString().replace(/\.\d+Z$/, 'Z'),
    });
  for (let i = 0; i < (opts.landTickets ?? 0); i++)
    add(`land-queue/t${i}-box-1`, 'success', `since=x b${i} on hub`);
  const reads: string[] = [];
  const gitea = {
    rows,
    add,
    reads,
    get: async <T>(path: string): Promise<T> => {
      reads.push(path);
      if (opts.broken) throw new Error('GET /commits: 502 Bad Gateway');
      expect(path).toMatch(new RegExp(`^/commits/${ROOT}/status\\?limit=50&page=\\d+$`));
      const page = Number(/page=(\d+)/.exec(path)![1]);
      const latest = new Map<string, Row>();
      for (const r of rows) if ((latest.get(r.context)?.id ?? 0) < r.id) latest.set(r.context, r);
      const all = [...latest.values()].sort((a, b) => b.id - a.id);
      return { statuses: all.slice((page - 1) * 50, page * 50) } as T;
    },
    write: async <T>(method: string, path: string, data?: unknown): Promise<T> => {
      expect(method).toBe('POST');
      expect(path).toBe(`/statuses/${ROOT}`);
      const d = data as { state: string; context: string; description: string };
      add(d.context, d.state, d.description);
      return {} as T;
    },
  };
  return gitea;
}

const deps = (gitea: ReturnType<typeof fakeGitea>, local = join(tmpDir(), 'release-hold')) => {
  const log: string[] = [];
  return {
    gitea,
    local,
    log,
    d: { gitea, local, log: (l: string) => log.push(l), who: 'dev@devbox', now: () => T0 },
  };
};
const tmpDir = () => mkdtempSync(join(tmpdir(), 'release-hold-'));

/** The exit `gate` throws, or null when it lets the release go. */
async function refusal(p: Promise<boolean>): Promise<Exit | null> {
  try {
    await p;
    return null;
  } catch (err) {
    if (err instanceof Exit) return err;
    throw err;
  }
}

describe('release hold (RLhold)', () => {
  it('next, <commit> and deploy are releases; cli, main-red, hold, resume and flags are not', () => {
    for (const argv of [[], ['next'], ['3f2a9c1'], ['deploy', '0.630.0', '--migrations-ok']])
      expect(shipping(argv)).toBe(true);
    for (const argv of [['cli', '1.0.0', 'v0.9.0'], ['main-red'], ['hold'], ['resume'], ['--help']])
      expect(shipping(argv)).toBe(false);
  });

  it('nothing held: releases go, and `hold` says so', async () => {
    const t = deps(fakeGitea({ landTickets: 3 }));
    expect(await gate(t.d)).toBe(false);
    expect(await holdCommand(['hold'], t.d)).toBe(0);
    expect(t.log).toEqual(['no release hold']);
  });

  it('`hold <why>` refuses next, <commit> and deploy with exit 8; `resume` lets them go again', async () => {
    const t = deps(fakeGitea({ landTickets: 3 }));
    expect(await holdCommand(['hold', 'user:', 'hold', 'releases'], t.d)).toBe(0);
    const row = t.gitea.rows.at(-1)!;
    expect(row).toMatchObject({ context: CONTEXT, status: 'pending' });
    expect(row.description).toBe(
      'held since 2026-11-10T13:15:00Z by dev@devbox: user: hold releases',
    );

    for (const argv of [['next'], ['3f2a9c1'], ['deploy', '0.630.0']]) {
      expect(shipping(argv)).toBe(true);
      const e = await refusal(gate(t.d));
      expect(e?.code).toBe(HELD);
      expect(e?.message).toContain('RELEASE HOLD (shared, set');
      expect(e?.message).toContain('user: hold releases');
      expect(e?.message).toContain('`ensydo-ship resume`');
    }
    // A tagged release that the hold stops before the deploy-repo push says how to deploy it later.
    const late = await refusal(gate({ ...t.d, then: 'v0.630.0 is not deployed' }));
    expect(late?.message).toContain('not releasing (exit 8); v0.630.0 is not deployed.');
    expect(await holdCommand(['hold'], t.d)).toBe(HELD);

    expect(await holdCommand(['resume'], t.d)).toBe(0);
    expect(t.gitea.rows.at(-1)).toMatchObject({ context: CONTEXT, status: 'success' });
    expect(t.gitea.rows.at(-1)!.description).toBe(
      'lifted since 2026-11-10T13:15:00Z by dev@devbox',
    );
    expect(await gate(t.d)).toBe(false);
  });

  it("the context's newest row wins, also when it's pages deep behind land-queue tickets", async () => {
    const g = fakeGitea();
    g.add(CONTEXT, 'success', 'lifted since … by a');
    g.add(CONTEXT, 'pending', 'held since … by b: why');
    for (let i = 0; i < 120; i++) g.add(`land-queue/t${i}`, 'pending', `t${i}`);
    expect(await readHold(g)).toMatchObject({
      status: 'pending',
      description: 'held since … by b: why',
    });
    expect(g.reads).toHaveLength(3);
    g.add(CONTEXT, 'success', 'lifted');
    expect((await readHold(g))?.status).toBe('success');
    // newest() goes by id, not by the order Gitea lists rows in
    const rows = g.rows.filter((r) => r.context === CONTEXT).reverse();
    expect(newest(rows)?.description).toBe('lifted');
    expect(newest([])).toBeNull();
  });

  it("Gitea unreadable: refused (fails closed), and `hold` can't say it's off", async () => {
    const t = deps(fakeGitea({ broken: true }));
    const e = await refusal(gate(t.d));
    expect(e?.code).toBe(HELD);
    expect(e?.message).toMatch(
      /RELEASE HOLD unknown: can't read it from Gitea \(Error: GET \/commits: 502/,
    );
    expect(await holdCommand(['hold'], t.d)).toBe(HELD);
  });

  it('too many contexts to read counts as unreadable', async () => {
    const g = {
      get: async <T>() => ({ statuses: Array.from({ length: 50 }, () => ({}) as Row) }) as T,
    };
    await expect(readHold(g)).rejects.toThrow(/more than 20000 contexts/);
  });

  it("the hub's local hold file counts, says how to share it, and `resume` removes it", async () => {
    const t = deps(fakeGitea());
    writeFileSync(t.local, 'user 2026-11-10 13:15Z: hold releases until the user says so\n');
    const e = await refusal(gate(t.d));
    expect(e?.code).toBe(HELD);
    expect(e?.message).toContain(
      `RELEASE HOLD (local hold file ${t.local}; run \`ensydo-ship hold <why>\` to share it): user 2026-11-10 13:15Z: hold releases until the user says so`,
    );
    // Shared and local together: both named.
    await holdCommand(['hold', 'shared'], t.d);
    expect(await holds(t.d)).toHaveLength(2);

    expect(await holdCommand(['resume', 'user', 'said', 'go'], t.d)).toBe(0);
    expect(existsSync(t.local)).toBe(false);
    expect(t.log).toContain(`removed the local hold file ${t.local}`);
    expect(t.gitea.rows.at(-1)!.description).toMatch(/: user said go$/);
    expect(await gate(t.d)).toBe(false);
  });

  it('an empty local file still holds', async () => {
    const t = deps(fakeGitea());
    writeFileSync(t.local, '');
    expect((await refusal(gate(t.d)))?.message).toContain('(empty)');
  });

  it('--ignore-hold goes through and says so, also when Gitea is unreadable', async () => {
    for (const broken of [false, true]) {
      const t = deps(fakeGitea({ broken }));
      if (!broken) await holdCommand(['hold', 'wait'], t.d);
      t.log.length = 0;
      expect(await gate({ ...t.d, ignore: true })).toBe(false);
      expect(t.log).toHaveLength(1);
      expect(t.log[0]).toMatch(
        /^IGNORING \(--ignore-hold, the maintainer's explicit OK\) RELEASE HOLD/,
      );
    }
  });

  it('DRY names the hold and what a real run would do, and writes nothing', async () => {
    const t = deps(fakeGitea());
    await holdCommand(['hold', 'wait for the user'], t.d);
    t.log.length = 0;
    expect(await gate({ ...t.d, dry: true })).toBe(true);
    expect(t.log[0]).toMatch(
      /^DRY: RELEASE HOLD \(shared, set .*\): held since .*: wait for the user$/,
    );
    expect(t.log[1]).toBe(
      'DRY: a real run stops here: not releasing (exit 8). `ensydo-ship resume` lifts the hold once the maintainer says so; `--ignore-hold` only with their explicit OK.',
    );

    const rows = t.gitea.rows.length;
    writeFileSync(t.local, 'hold');
    expect(await holdCommand(['resume'], { ...t.d, dry: true })).toBe(0);
    expect(await holdCommand(['hold', 'x'], { ...t.d, dry: true })).toBe(0);
    expect(t.gitea.rows).toHaveLength(rows);
    expect(existsSync(t.local)).toBe(true);
    expect(t.log).toContain(`DRY: would remove the local hold file ${t.local}`);
    expect(t.log.some((l) => l.startsWith('DRY: would set release-hold success: lifted'))).toBe(
      true,
    );
  });

  it('descriptions fit a status (250 characters)', () => {
    expect(describeHold('held', 'me', T0, 'x'.repeat(400))).toHaveLength(250);
  });

  it('refuses other commands', async () => {
    const t = deps(fakeGitea());
    await expect(holdCommand(['next'], t.d)).rejects.toThrow(/not a hold command/);
  });
});
