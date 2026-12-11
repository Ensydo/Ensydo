import { describe, expect, it } from 'vitest';
import {
  DEAD,
  describe as describeTicket,
  gateSince,
  joiners,
  LandTicket,
  MAX_HOLD,
  PREFIX,
  queue,
  ROOT,
  turn,
  type Row,
} from './land-queue.ts';

const T0 = Date.parse('2026-11-09T18:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
let ids = 0;
/** A row `min` minutes after T0. */
const row = (
  ctx: string,
  min: number,
  status = 'pending',
  since?: number,
  who = `${ctx} on hub`,
): Row => ({
  id: ++ids,
  context: PREFIX + ctx,
  status,
  description: describeTicket(since === undefined ? null : iso(T0 + since * 60_000), who),
  created_at: iso(T0 + min * 60_000),
});
const at = (min: number) => T0 + min * 60_000;
const names = (rows: Row[], now: number) =>
  queue(rows, now).map((t) => t.context.slice(PREFIX.length));

/** A gate fix's row posted at `min` with `since` (ms), arrived at `came` (min; default `min`). */
const gate2 = (ctx: string, min: number, since: number, came = min): Row => ({
  ...row(ctx, min),
  description: describeTicket(new Date(since).toISOString(), `${ctx} on hub`, null, iso(at(came))),
});

describe('land queue (dmO6DT9W)', () => {
  it('orders live tickets by when they first came, not by their latest beat', () => {
    const rows = [
      row('b', 0),
      row('a', 1),
      row('b', 1, 'pending', 0),
      row('a', 2, 'pending', 1),
      row('b', 2, 'pending', 0),
    ];
    expect(names(rows, at(2))).toEqual(['b', 'a']);
  });

  it('a done ticket leaves; the next one goes', () => {
    const rows = [row('a', 0), row('b', 1), row('a', 2, 'success', 0), row('b', 2, 'pending', 1)];
    expect(names(rows, at(2))).toEqual(['b']);
    expect(turn(rows, PREFIX + 'b', at(2)).go).toBe(true);
  });

  it('two waiters never go together: only the older one goes when the holder leaves', () => {
    const rows = [
      row('holder', 0),
      row('w1', 3),
      row('w2', 3.5),
      row('holder', 4, 'success', 0),
      row('w1', 4, 'pending', 3),
      row('w2', 4.5, 'pending', 3.5),
    ];
    expect(turn(rows, PREFIX + 'w1', at(4.5))).toMatchObject({ go: true, ahead: [] });
    const w2 = turn(rows, PREFIX + 'w2', at(4.5));
    expect(w2.go).toBe(false);
    expect(w2.ahead.map((t) => t.who)).toEqual(['w1 on hub']);
  });

  it('a holder that stopped beating (PC off, killed) drops out after DEAD', () => {
    const rows = [row('dead', 0), row('dead', 1, 'pending', 0), row('w', 2)];
    const beatAge = DEAD / 60_000;
    expect(turn(rows, PREFIX + 'w', at(1 + beatAge)).go).toBe(false);
    expect(turn(rows, PREFIX + 'w', at(1 + beatAge + 0.1)).go).toBe(true);
  });

  it('a ticket beating for longer than MAX_HOLD (a hung dev/land) drops out', () => {
    const h = MAX_HOLD / 60_000;
    const rows = [row('hung', h + 1, 'pending', 0), row('w', h + 1, 'pending', 5)];
    expect(names(rows, at(h + 1))).toEqual(['w']);
  });

  it('ignores other statuses on the commit, and a ticket not posted yet waits for all', () => {
    const rows = [{ ...row('x', 0), context: 'CI / check (push)' }, row('a', 0)];
    expect(names(rows, at(0))).toEqual(['a']);
    expect(turn(rows, PREFIX + 'new', at(0))).toMatchObject({ go: false });
  });

  it('a gate fix goes right behind the head and the gate fixes already there (aT1LO9WT)', () => {
    const rows = [row('head', 0), row('b', 1), row('c', 2), row('g', 3)];
    // g jumps: right behind the head, ahead of b and c
    const g = gateSince(rows, PREFIX + 'g', at(3));
    expect(g).toBe(at(0) + 1);
    const jumped = [...rows, gate2('g', 3, at(0) + 1)];
    expect(names(jumped, at(3))).toEqual(['head', 'g', 'b', 'c']);
    expect(queue(jumped, at(3))[1]).toMatchObject({ gate: true, who: 'g on hub' });
    // a second gate fix goes behind the first, still ahead of b and c
    const g2 = gateSince([...jumped, row('g2', 4)], PREFIX + 'g2', at(4));
    expect(g2).toBe(at(0) + 2);
    // alone, or already right behind the head: nothing to jump
    expect(gateSince([row('g', 0)], PREFIX + 'g', at(0))).toBeNull();
    expect(gateSince([row('head', 0), row('g', 1)], PREFIX + 'g', at(1))).toBeNull();
  });

  it("a gate fix behind an old head doesn't drop out with the head's age (MAX_HOLD, aT1LO9WT)", () => {
    const h = MAX_HOLD / 60_000;
    const rows = [
      row('head', h - 10, 'pending', 0),
      row('b', h - 10, 'pending', 5),
      gate2('g', h - 10, at(0) + 1),
    ];
    // 30 min later the head and b are past MAX_HOLD; the gate fix came only 30 min ago
    expect(names([...rows, gate2('g', h + 20, at(0) + 1, h - 10)], at(h + 20))).toEqual(['g']);
  });

  it("a batch's head takes nobody from behind a gate fix (aT1LO9WT)", () => {
    const offer = (ctx: string, min: number) => ({
      ...row(ctx, min),
      description: describeTicket(null, `${ctx} on hub`, 'b'.repeat(40)),
    });
    const rows = [row('head', 0), offer('a', 1), gate2('g', 2, at(1) + 1), offer('b', 1.5)];
    expect(names(rows, at(2))).toEqual(['head', 'a', 'g', 'b']);
    expect(joiners(rows, PREFIX + 'head', at(2), 7).map((t) => t.who)).toEqual(['a on hub']);
  });

  it("tiny tickets say so; a tiny head takes only them, not an old copy's offer (2026-11-18)", () => {
    const offer = (ctx: string, min: number, tiny?: boolean) => ({
      ...row(ctx, min),
      description: describeTicket(null, `${ctx} on hub`, 'b'.repeat(40), null, tiny),
    });
    // old: an old land.ts copy offers whatever its size, without `tiny`
    const rows = [row('head', 0), offer('old', 1), offer('t1', 2, true), offer('t2', 3, true)];
    expect(queue(rows, at(3)).map((t) => [t.who, !!t.tiny])).toEqual([
      ['head on hub', false],
      ['old on hub', false],
      ['t1 on hub', true],
      ['t2 on hub', true],
    ]);
    expect(joiners(rows, PREFIX + 'head', at(3), 1, true).map((t) => t.who)).toEqual(['t1 on hub']);
    expect(joiners(rows, PREFIX + 'head', at(3), 7).map((t) => t.who)).toHaveLength(3);
  });

  it('LandTicket: two landings started together, the second waits until the first is done', async () => {
    // A fake Gitea keeping status rows on ROOT, with its own clock.
    let clock = T0;
    const rows: Row[] = [];
    const gitea = {
      write: async <T>(_m: string, path: string, data?: unknown) => {
        expect(path).toBe(`/statuses/${ROOT}`);
        const d = data as { state: string; context: string; description: string };
        const r: Row = {
          id: rows.length + 1,
          context: d.context,
          status: d.state,
          description: d.description,
          created_at: iso(clock),
        };
        rows.push(r);
        return r as T;
      },
      get: async <T>(path: string) => {
        expect(path).toMatch(new RegExp(`^/statuses/${ROOT}\\?sort=recentupdate`));
        const page = Number(/page=(\d+)/.exec(path)![1]);
        return [...rows].reverse().slice((page - 1) * 50, page * 50) as T;
      },
    };
    const log: string[] = [];
    // A real macrotask per poll, so the test's own waits get their turn.
    const sleep = async () => {
      clock += 30_000;
      await new Promise((r) => setTimeout(r, 0));
    };
    const a = new LandTicket(gitea, {
      sha: 'a'.repeat(40),
      branch: 'one',
      log: (l) => log.push(`a: ${l}`),
      sleep,
      host: 'hub',
    });
    const b = new LandTicket(gitea, {
      sha: 'b'.repeat(40),
      branch: 'two',
      log: (l) => log.push(`b: ${l}`),
      sleep,
      host: 'desktop',
    });
    await a.take();
    await b.take();
    await a.wait();
    let bGoes = false;
    const bWaits = b.wait().then(() => (bGoes = true));
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    expect(bGoes).toBe(false);
    expect(log).toContain(
      'b: land queue: position 2, waiting for 1 landing(s) ahead: one on hub (0 min); ETA ~15 min',
    );
    // The first stops beating would also free it, but here it finishes:
    await a.done();
    await bWaits;
    expect(bGoes).toBe(true);
    expect(log.at(-1)).toBe('b: land queue: our turn');
    // b's later beats carry when it first came (so it keeps its place)
    await b.done();
    expect(rows.at(-1)!.description).toMatch(/^since=2026-11-09T18:00:00Z two on desktop$/);
    expect(queue(rows, clock)).toEqual([]);
  });

  it('LandTicket: a --gate-fix ticket checks before older tickets, right after the head (aT1LO9WT)', async () => {
    let clock = T0;
    const rows: Row[] = [];
    const gitea = {
      write: async <T>(_m: string, _path: string, data?: unknown) => {
        const d = data as { state: string; context: string; description: string };
        const r: Row = {
          id: rows.length + 1,
          context: d.context,
          status: d.state,
          description: d.description,
          created_at: iso(clock),
        };
        rows.push(r);
        return r as T;
      },
      get: async <T>(path: string) => {
        const page = Number(/page=(\d+)/.exec(path)![1]);
        return [...rows].reverse().slice((page - 1) * 50, page * 50) as T;
      },
    };
    const log: string[] = [];
    const sleep = async () => {
      clock += 30_000;
      await new Promise((r) => setTimeout(r, 0));
    };
    const ticket = (c: string, branch: string, o: { batch?: boolean; gate?: boolean } = {}) =>
      new LandTicket(gitea, {
        sha: c.repeat(40),
        branch,
        log: (l) => log.push(`${branch}: ${l}`),
        sleep,
        host: 'hub',
        ...o,
      });
    const head = ticket('a', 'head');
    const older = ticket('b', 'older', { batch: true });
    const fix = ticket('c', 'fix', { batch: true, gate: true });
    await head.take();
    clock += 60_000;
    await older.take();
    clock += 60_000;
    await fix.take();
    // The head is checking: the fix doesn't preempt it, but it's next, ahead of the older ticket.
    await head.wait();
    expect(turn(rows, fix.context, clock)).toMatchObject({ go: false });
    expect(queue(rows, clock).map((t) => t.who)).toEqual([
      'head on hub',
      'fix on hub',
      'older on hub',
    ]);
    expect(log).toContain(
      'fix: land queue: a gate fix, position 2, behind head on hub (the check that runs goes on)',
    );
    // Never batched: it offers nothing, and as head it takes nobody.
    expect(fix.batches).toBe(false);
    await head.done();
    const order: string[] = [];
    const olderGoes = older.wait().then(() => order.push('older'));
    await fix.wait().then(() => order.push('fix'));
    expect(await fix.joiners()).toEqual([]);
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    expect(order).toEqual(['fix']);
    // Old land.ts copies sort by since= (or a ticket's first row) alone: the fix's since= is
    // after the head's first row and before the older ticket's.
    const first = (who: string) =>
      Date.parse(rows.find((r) => r.description.endsWith(who))!.created_at);
    const fixSince = Date.parse(
      /^since=(\S+) gate-fix=\S+ fix on hub$/.exec(
        rows.findLast((r) => r.description.endsWith('fix on hub'))!.description,
      )![1]!,
    );
    expect(fixSince).toBeGreaterThan(first('head on hub'));
    expect(fixSince).toBeLessThan(first('older on hub'));
    await fix.done();
    await olderGoes;
    expect(order).toEqual(['fix', 'older']);
    await older.done();
  });
});
