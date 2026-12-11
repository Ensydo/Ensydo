import { describe, expect, it } from 'vitest';
import {
  describe as describeTicket,
  LandTicket,
  PREFIX,
  pushingOf,
  queue,
  rejoin,
  ROOT,
  type Row,
} from './land-queue.ts';
import { POLL, SETTLE, Train, trainMove, trainOn, type TrainWorld } from './land-train.ts';

const T0 = Date.parse('2026-11-19T04:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
const sha = (c: string) => c.repeat(40).slice(0, 40);
const X = sha('a');
const Y = sha('b');
/** Ours picked onto a head's commit */
const on = (base: string) => sha(base[0] === 'a' ? 'c' : 'd');
const M = sha('e');

let ids = 0;
/** A ticket row at `min` minutes: pending (checking `checking`) or done (pushing `pushing`). */
const row = (
  ctx: string,
  min: number,
  o: { status?: string; checking?: string; pushing?: string; since?: number; gate?: boolean } = {},
): Row => ({
  id: ++ids,
  context: PREFIX + ctx,
  status: o.status ?? 'pending',
  description: describeTicket(
    iso(T0 + (o.since ?? 0) * 60_000),
    `${ctx} on hub`,
    null,
    o.gate ? true : null,
    false,
    o.checking,
    o.pushing,
  ),
  created_at: iso(T0 + min * 60_000),
});

/** A check that ends when the test says so. */
function deferred() {
  let end!: (code: number) => void;
  const p = new Promise<number>((r) => (end = r));
  return { p, end };
}

/**
 * The follower's world: the queue's rows, main, the checks it starts (each ends when the test calls
 * `end`), and how many run at once.
 */
function world(rows: Row[], o: { stackFails?: boolean } = {}) {
  const w = {
    rows,
    main: M,
    /** Commits main has reached (ancestors of the head's) */
    ancestors: new Set([M]),
    frozen: false,
    inBatch: false,
    /** Our branch's HEAD (null: not clean) */
    ours: sha('0') as string | null,
    clock: T0,
    stacks: [] as string[],
    checks: [] as { sha: string; base: string; signal: AbortSignal; end: (c: number) => void }[],
    running: 0,
    most: 0,
    log: [] as string[],
  };
  const api: TrainWorld = {
    rows: async () => w.rows,
    stack: async (base) => {
      w.stacks.push(base);
      return o.stackFails ? null : on(base);
    },
    ours: () => w.ours,
    check: (s, base, signal) => {
      const d = deferred();
      w.running++;
      w.most = Math.max(w.most, w.running);
      let ended = false;
      const end = (c: number) => {
        if (ended) return;
        ended = true;
        w.running--;
        d.end(c);
      };
      signal.addEventListener('abort', () => end(130));
      w.checks.push({ sha: s, base, signal, end });
      return d.p;
    },
    main: () => w.main,
    isAncestor: (a, b) => a === b || (w.ancestors.has(a) && [X, Y].includes(b)),
    frozen: () => w.frozen,
    inBatch: () => w.inBatch,
    now: () => w.clock,
    // A real (zero) wait, so a started train's loop lets the test run.
    sleep: async (ms) => {
      w.clock += ms;
      await new Promise((r) => setTimeout(r, 0));
    },
    log: (l) => w.log.push(l),
  };
  return { w, api };
}

const ME = PREFIX + 'me';
/** Head `head` checks X, we're second (and `third` behind us). */
const line = (checking: string | null = X) => [
  row('head', 0, checking ? { checking } : {}),
  row('me', 1, { since: 1 }),
  row('third', 2, { since: 2 }),
];
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('the merge train (UWuoAdch)', () => {
  it("(1) second in line, it checks ours on top of the head's commit while the head's check runs", async () => {
    const { w, api } = world(line());
    const t = new Train(ME, api);
    t.start();
    await flush();
    expect(w.stacks).toEqual([X]);
    expect(w.checks.map((c) => [c.sha, c.base])).toEqual([[on(X), X]]);
    expect(t.ahead).toEqual({ sha: on(X), who: 'head on hub' });
    // Each round after that keeps it: the same head on the same commit.
    await t.tick();
    await t.tick();
    expect(w.checks).toHaveLength(1);
    t.stop();
  });

  it('(2) head green and on main: our check ahead is the check, pushed without another', async () => {
    const { w, api } = world(line());
    const t = new Train(ME, api);
    await t.tick();
    w.checks[0]!.end(0);
    // The head leaves green, saying it pushes X; a minute later X is on main.
    w.rows.push(row('head', 14, { status: 'success', pushing: X }));
    let n = 0;
    const main = api.main;
    api.main = () => (n++ < 2 ? main() : X);
    const s = await t.settle();
    expect(s).toEqual({ sha: on(X), base: X, who: 'head on hub' });
    expect(w.checks).toHaveLength(1);
    expect(w.clock - T0).toBe(2 * POLL);
    expect(w.log.join('\n')).toMatch(/pushing c{8} without another check/);
  });

  it('(2) waits at its turn for the check ahead to end when the head was quicker', async () => {
    const { w, api } = world(line());
    const t = new Train(ME, api);
    await t.tick();
    w.main = X;
    const settled = t.settle();
    await flush();
    expect(w.log.join('\n')).toMatch(/waiting for our check on top of it/);
    w.checks[0]!.end(0);
    expect(await settled).toMatchObject({ sha: on(X) });
  });

  it('(3) head red: the check ahead stops at once, and at our turn we check alone again', async () => {
    const { w, api } = world(line());
    const t = new Train(ME, api);
    await t.tick();
    const ahead = w.checks[0]!;
    w.rows.push(row('head', 5, { status: 'success' }));
    await t.tick();
    expect(ahead.signal.aborted).toBe(true);
    expect(w.running).toBe(0);
    expect(t.ahead).toBeNull();
    expect(await t.settle()).toBeNull();
    expect(w.log.join('\n')).toMatch(/dropped our check on top of head on hub: .*left without/);
  });

  it('(3) head red found only at our turn: dropped, nothing pushed', async () => {
    const { w, api } = world(line());
    const t = new Train(ME, api);
    await t.tick();
    w.checks[0]!.end(0);
    w.rows.push(row('head', 5, { status: 'success' }));
    expect(await t.settle()).toBeNull();
  });

  it('(3) a green check ahead counts only on the exact commit main has', async () => {
    // Main moved elsewhere (the head rebased and pushed another commit, or someone else pushed).
    const a = world(line());
    const t = new Train(ME, a.api);
    await t.tick();
    a.w.checks[0]!.end(0);
    a.w.rows.push(row('head', 5, { status: 'success', pushing: X }));
    a.w.main = sha('9');
    expect(await t.settle()).toBeNull();
    // Our check ahead was red: checked again at our turn (with its recheck of red tests).
    const b = world(line());
    const u = new Train(ME, b.api);
    await u.tick();
    b.w.checks[0]!.end(1);
    b.w.main = X;
    expect(await u.settle()).toBeNull();
    // The head's done row pushes another commit (its batch landed a prefix).
    const c = world(line());
    const v = new Train(ME, c.api);
    await v.tick();
    c.w.checks[0]!.end(0);
    c.w.rows.push(row('head', 5, { status: 'success', pushing: Y }));
    expect(await v.settle()).toBeNull();
  });

  it("(3) the head said green but X doesn't reach main: gives up after SETTLE", async () => {
    const { w, api } = world(line());
    const t = new Train(ME, api);
    await t.tick();
    w.checks[0]!.end(0);
    w.rows.push(row('head', 5, { status: 'success', pushing: X }));
    expect(await t.settle()).toBeNull();
    expect(w.clock - T0).toBe(SETTLE);
  });

  it("(3) while the release freeze holds the head's push, it doesn't hold the queue: checks at once", async () => {
    const { w, api } = world(line());
    const t = new Train(ME, api);
    await t.tick();
    w.checks[0]!.end(0);
    w.rows.push(row('head', 5, { status: 'success', pushing: X }));
    w.frozen = true;
    expect(await t.settle()).toBeNull();
    expect(w.clock).toBe(T0);
    expect(w.log.join('\n')).toMatch(/release freeze/);
  });

  it('(3) a check ahead red already: not offered to the next one, dropped at our turn at once', async () => {
    const { w, api } = world(line());
    const t = new Train(ME, api);
    await t.tick();
    w.checks[0]!.end(1);
    await flush();
    expect(t.ahead).toBeNull();
    expect(await t.settle()).toBeNull();
    expect(w.clock).toBe(T0);
  });

  it('(3) the branch got a commit (or edits) since ours were picked: what was checked is stale', async () => {
    const { w, api } = world(line());
    const t = new Train(ME, api);
    await t.tick();
    w.checks[0]!.end(0);
    w.main = X;
    w.ours = sha('1');
    expect(await t.settle()).toBeNull();
    const d = world(line());
    const u = new Train(ME, d.api);
    await u.tick();
    d.w.checks[0]!.end(0);
    d.w.main = X;
    d.w.ours = null;
    expect(await u.settle()).toBeNull();
    // Not clean when it would start: nothing ahead.
    const e = world(line());
    e.w.ours = null;
    await new Train(ME, e.api).tick();
    expect(e.w.checks).toHaveLength(0);
  });

  it("a head that a re-run of its own replaced isn't red: we check on top of the re-run", async () => {
    const { w, api } = world(line());
    const t = new Train(ME, api);
    await t.tick();
    w.rows.push({ ...row('head', 3, { status: 'success' }), description: 'replaced by head2' });
    w.rows.push(row('head2', 3, { since: 0, checking: X }));
    await t.tick();
    expect(w.checks[0]!.signal.aborted).toBe(true);
    expect(w.checks.map((c) => c.base)).toEqual([X, X]);
  });

  it('(3) a head that died (its last row pending) is no green', async () => {
    const { w, api } = world(line());
    const t = new Train(ME, api);
    await t.tick();
    w.checks[0]!.end(0);
    expect(await t.settle()).toBeNull();
    expect(w.log.join('\n')).toMatch(/left without a word/);
  });

  it("(3) a head whose red cost us a check (a gate fix's red path) gets no second one", async () => {
    const { w, api } = world([
      row('fix', 0, { checking: X, gate: true }),
      row('me', 1, { since: 1 }),
    ]);
    const t = new Train(ME, api);
    await t.tick();
    w.rows.push(row('fix', 5, { status: 'success' }));
    await t.tick();
    // It comes back (a gate fix goes right behind the head again) and checks another commit.
    w.rows.push(row('fix', 6, { since: -1, checking: Y, gate: true }));
    await t.tick();
    await t.tick();
    expect(w.checks.map((c) => c.base)).toEqual([X]);
  });

  it('(4) never more than one check ahead: a new head commit stops the old check first', async () => {
    const { w, api } = world(line());
    const t = new Train(ME, api);
    await t.tick();
    // The head's main moved: it checks Y now.
    w.rows.push(row('head', 3, { checking: Y }));
    await t.tick();
    expect(w.checks.map((c) => c.base)).toEqual([X, Y]);
    expect(w.checks[0]!.signal.aborted).toBe(true);
    expect(w.most).toBe(1);
    t.stop();
    expect(w.running).toBe(0);
  });

  it('(4) only the second in line checks ahead', async () => {
    const { w, api } = world(line());
    const third = new Train(PREFIX + 'third', api);
    await third.tick();
    expect(w.checks).toHaveLength(0);
    // A gate fix takes the place behind the head: we're third now, and stop ours.
    const t = new Train(ME, api);
    await t.tick();
    expect(w.checks).toHaveLength(1);
    w.rows.push(row('fix', 3, { since: 0.5, gate: true }));
    await t.tick();
    expect(w.checks[0]!.signal.aborted).toBe(true);
    expect(w.running).toBe(0);
  });

  it('nothing ahead while the head checks nothing, or a batch took us', async () => {
    const a = world(line(null));
    await new Train(ME, a.api).tick();
    expect(a.w.checks).toHaveLength(0);
    const b = world(line());
    b.w.inBatch = true;
    await new Train(ME, b.api).tick();
    expect(b.w.checks).toHaveLength(0);
  });

  it("ours that don't go on the head's commit: no check ahead, and no new try each round", async () => {
    const { w, api } = world(line(), { stackFails: true });
    const t = new Train(ME, api);
    await t.tick();
    await t.tick();
    expect(w.stacks).toEqual([X]);
    expect(w.checks).toHaveLength(0);
    expect(t.ahead).toBeNull();
    expect(await t.settle()).toBeNull();
  });

  it('a stopped train starts nothing more', async () => {
    const { w, api } = world(line());
    const t = new Train(ME, api);
    t.stop();
    await t.tick();
    expect(w.checks).toHaveLength(0);
  });

  it('trainMove: start, keep, stop', () => {
    const q = queue(line(), T0 + 3 * 60_000);
    const none = new Set<string>();
    expect(trainMove(q, ME, null, none, false)).toMatchObject({ kind: 'start' });
    expect(trainMove(q, ME, { head: PREFIX + 'head', base: X }, none, false)).toBeNull();
    expect(trainMove(q, ME, { head: PREFIX + 'head', base: Y }, none, false)).toMatchObject({
      kind: 'start',
    });
    expect(trainMove(q, PREFIX + 'head', { head: 'x', base: X }, none, false)).toBeNull();
    expect(trainMove(q, PREFIX + 'gone', { head: 'x', base: X }, none, false)).toMatchObject({
      kind: 'stop',
      why: 'out of the queue',
    });
    expect(trainMove(q, PREFIX + 'third', null, none, false)).toBeNull();
  });

  it('LAND_TRAIN=0 turns it off', () => {
    expect(trainOn({})).toBe(true);
    expect(trainOn({ LAND_TRAIN: '0' })).toBe(false);
  });
});

describe('tickets saying what they check and push (UWuoAdch)', () => {
  it('reads checking= and pushing=, and old-style rows without them', () => {
    const rows = [
      row('h', 0, { checking: X, gate: true }),
      row('w', 1, { since: 1 }),
      row('d', 2, { status: 'success', pushing: Y }),
    ];
    const q = queue(rows, T0 + 2 * 60_000);
    expect(q.map((t) => [t.who, t.checking, t.gate])).toEqual([
      ['h on hub', X, true],
      ['w on hub', undefined, undefined],
    ]);
    expect(pushingOf(rows, PREFIX + 'd')).toBe(Y);
    expect(pushingOf(rows, PREFIX + 'h')).toBeNull();
    expect(pushingOf([...rows, row('w', 3, { status: 'success' })], PREFIX + 'w')).toBe('');
    expect(pushingOf(rows, PREFIX + 'nobody')).toBeNull();
  });

  it('a re-run finds its old place whatever the old ticket said (checking, tiny)', () => {
    const tiny: Row = {
      ...row('old', 1),
      description: describeTicket(iso(T0), 'x on hub', sha('f'), null, true, X),
    };
    expect(rejoin([tiny], 'x on hub', PREFIX + 'new', T0 + 2 * 60_000)).toMatchObject({
      context: PREFIX + 'old',
    });
  });

  it('LandTicket: checking() goes into its beat, done(sha) says what it pushes', async () => {
    const rows: Row[] = [];
    const g = {
      write: async <T>(_m: string, path: string, data?: unknown) => {
        expect(path).toBe(`/statuses/${ROOT}`);
        const d = data as { state: string; context: string; description: string };
        const r = { id: rows.length + 1, ...d, status: d.state, created_at: iso(T0) };
        rows.push(r);
        return r as T;
      },
      get: async <T>() => [...rows].reverse() as T,
    };
    const t = new LandTicket(g, { sha: sha('1'), branch: 'b', host: 'hub', log: () => {} });
    await t.take();
    await t.checking(X);
    await t.checking(X); // unchanged: no new row
    expect(rows).toHaveLength(2);
    expect(queue(rows, T0)[0]).toMatchObject({ who: 'b on hub', checking: X });
    expect(t.inBatch).toBe(false);
    await t.done(X);
    expect(pushingOf(rows, t.context)).toBe(X);
    expect(queue(rows, T0)).toEqual([]);
  });
});
