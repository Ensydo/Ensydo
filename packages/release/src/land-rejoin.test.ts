/**
 * A restarted dev/land keeps its place in the land queue (KdZwodY8: the watch landing
 * 1S9kNKki was killed by Bash's 2 h limit three times and went back to 7th). One test per way it
 * lost its place; each was red on the code before.
 */
import { describe, expect, it } from 'vitest';
import {
  BATCH_PREFIX,
  BEAT,
  canRejoin,
  DEAD,
  describe as describeTicket,
  idOf,
  LandTicket,
  MAX_HOLD,
  queue,
  REJOIN,
  ROOT,
  STAY,
  takeTurn,
  type Row,
} from './land-queue.ts';
import { PARK } from './land-logic.ts';

const T0 = Date.parse('2026-11-19T00:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
const sha = (c: string) => c.repeat(40).slice(0, 40);
const MIN = 60_000;

/** A fake Gitea keeping the status rows on ROOT (newest first, 50 a page), with its own clock. */
function fakeGitea() {
  const g = {
    clock: T0,
    rows: [] as Row[],
    write: async <T>(_m: string, path: string, data?: unknown) => {
      expect(path).toBe(`/statuses/${ROOT}`);
      const d = data as { state: string; context: string; description: string };
      const r: Row = {
        id: g.rows.length + 1,
        context: d.context,
        status: d.state,
        description: d.description,
        created_at: iso(g.clock),
      };
      g.rows.push(r);
      return r as T;
    },
    get: async <T>(path: string) => {
      const page = Number(/page=(\d+)/.exec(path)![1]);
      return [...g.rows].reverse().slice((page - 1) * 50, page * 50) as T;
    },
    /** A beat of a ticket we don't drive (another landing's dev/land), now. */
    beat: (t: LandTicket, since: number, who: string, came?: number) =>
      g.write('POST', `/statuses/${ROOT}`, {
        state: 'pending',
        context: t.context,
        description: describeTicket(
          iso(since),
          who,
          null,
          null,
          false,
          null,
          null,
          came === undefined ? null : iso(came),
        ),
      }),
  };
  return g;
}
type Fake = ReturnType<typeof fakeGitea>;

/** `n` other landings, each taking a ticket a minute after the last (from T0 + 1 min). */
async function others(g: Fake, n: number) {
  const out: { t: LandTicket; since: number; who: string }[] = [];
  for (let i = 0; i < n; i++) {
    g.clock += MIN;
    const t = new LandTicket(g, { sha: sha(String(i)), branch: `o${i}`, host: 'desktop' });
    await t.take();
    out.push({ t, since: g.clock, who: `o${i} on desktop` });
  }
  return out;
}

type Live = { t: LandTicket; since: number; who: string; came?: number };

/** `min` minutes pass; everyone in `live` beats once a minute meanwhile. */
async function pass(g: Fake, min: number, live: Live[]) {
  for (let m = 0; m < min; m++) {
    g.clock += MIN;
    for (const o of live) await g.beat(o.t, o.since, o.who, o.came);
  }
}

const order = (g: Fake) => queue(g.rows, g.clock).map((t) => t.who);

describe('a restarted dev/land keeps its place (KdZwodY8)', () => {
  it('finds its killed ticket among many beating tickets, its last beat 28 min old', async () => {
    const g = fakeGitea();
    const head = new LandTicket(g, { sha: sha('h'), branch: 'head', host: 'hub' });
    g.clock -= MIN;
    await head.take();
    g.clock += MIN;
    const killed = new LandTicket(g, { sha: sha('a'), branch: 'x', host: 'desktop' });
    await killed.take();
    const rest = await others(g, 8);
    // Bash killed x: no more beats. 20 min of 9 tickets beating = 180 rows, far past one page.
    await pass(g, 20, [{ t: head, since: T0 - MIN, who: 'head on hub' }, ...rest]);
    const log: string[] = [];
    const again = new LandTicket(g, {
      sha: sha('b'),
      branch: 'x',
      host: 'desktop',
      log: (l) => log.push(l),
    });
    await again.take();
    expect(log).toEqual([
      'land queue: back in our old place (a dev/land of x on desktop waiting since 2026-11-19T00:00:00Z)',
    ]);
    expect(order(g).slice(0, 3)).toEqual(['head on hub', 'x on desktop', 'o0 on desktop']);
    await again.done();
    await head.done();
    for (const o of rest) await o.t.done();
  });

  it('a landing killed three times (over MAX_HOLD since its place) stays in line: MAX_HOLD counts from this run', async () => {
    const g = fakeGitea();
    const first = new LandTicket(g, { sha: sha('a'), branch: 'x', host: 'desktop' });
    await first.take();
    let rest: Awaited<ReturnType<typeof others>> = [];
    let mine = first;
    let came: number | undefined;
    // killed by Bash's limit three times, each restart 3 min after the last beat (within DEAD,
    // so nobody took the turn meanwhile); two others came during the third run
    for (let k = 0; k < 3; k++) {
      if (k === 2) rest = await others(g, 2);
      await pass(g, 117, [...rest, { t: mine, since: T0, who: 'x on desktop', came }]);
      await pass(g, 3, rest);
      mine = new LandTicket(g, { sha: sha(String(k + 5)), branch: 'x', host: 'desktop' });
      came = g.clock;
      await mine.take();
    }
    expect(g.clock - T0).toBeGreaterThan(MAX_HOLD);
    expect(order(g)).toEqual(['x on desktop', 'o0 on desktop', 'o1 on desktop']);
    // a dev/land hung somewhere still drops out MAX_HOLD after its own run came
    await pass(g, MAX_HOLD / MIN + 1, [{ t: mine, since: T0, who: 'x on desktop', came }]);
    expect(order(g)).not.toContain('x on desktop');
    for (const t of [mine, ...rest.map((o) => o.t)]) await t.done();
  });

  it('goes right behind the head when its old place is ahead of it: the head may check already', async () => {
    const g = fakeGitea();
    // x was the head and got killed (while checking: `checking=`)
    const killed = new LandTicket(g, { sha: sha('a'), branch: 'x', host: 'desktop' });
    await killed.take();
    await killed.checking(sha('a'));
    const rest = await others(g, 3);
    // within DEAD it's still the head: the restart takes the head's place back
    await pass(g, 1, rest);
    const quick = new LandTicket(g, { sha: sha('b'), branch: 'x', host: 'desktop' });
    await quick.take();
    expect(order(g)).toEqual(['x on desktop', 'o0 on desktop', 'o1 on desktop', 'o2 on desktop']);
    // killed again; this time past DEAD: o0's turn came, so it may be checking now. A gate fix
    // jumped in right behind it.
    await pass(g, DEAD / MIN + 2, rest);
    const gate = new LandTicket(g, { sha: sha('c'), branch: 'fix', host: 'hub', gate: true });
    await gate.take();
    await pass(g, 2, rest);
    const log: string[] = [];
    const late = new LandTicket(g, {
      sha: sha('d'),
      branch: 'x',
      host: 'desktop',
      log: (l) => log.push(l),
    });
    await late.take();
    expect(order(g)).toEqual([
      'o0 on desktop',
      'fix on hub',
      'x on desktop',
      'o1 on desktop',
      'o2 on desktop',
    ]);
    expect(log).toEqual([
      'land queue: back, right behind the landing that checks now (our old place, since 2026-11-19T00:00:00Z, was ahead of it)',
    ]);
    for (const t of [late, gate, ...rest.map((o) => o.t)]) await t.done();
  });

  it('a gate fix that was killed keeps its place behind the head', async () => {
    const g = fakeGitea();
    const rest = await others(g, 3);
    g.clock += MIN;
    const killed = new LandTicket(g, { sha: sha('a'), branch: 'fix', host: 'hub', gate: true });
    await killed.take();
    expect(order(g)).toEqual(['o0 on desktop', 'fix on hub', 'o1 on desktop', 'o2 on desktop']);
    await pass(g, 12, rest);
    const again = new LandTicket(g, { sha: sha('b'), branch: 'fix', host: 'hub', gate: true });
    await again.take();
    expect(order(g)).toEqual(['o0 on desktop', 'fix on hub', 'o1 on desktop', 'o2 on desktop']);
    for (const t of [again, ...rest.map((o) => o.t)]) await t.done();
  });

  it("a batch that took the killed run lands the re-run too: the old ticket's word counts", async () => {
    const g = fakeGitea();
    const head = new LandTicket(g, { sha: sha('h'), branch: 'head', host: 'hub' });
    g.clock -= MIN;
    await head.take();
    g.clock += MIN;
    const killed = new LandTicket(g, {
      sha: sha('a'),
      branch: 'x',
      host: 'desktop',
      batch: true,
      tiny: true,
    });
    await killed.take();
    // the head took x into its batch just before Bash killed x
    const [member] = queue(g.rows, g.clock).filter((t) => t.context === killed.context);
    await head.lead([member!]);
    await pass(g, 8, [{ t: head, since: T0 - MIN, who: 'head on hub' }]);
    const again = new LandTicket(g, {
      sha: sha('b'),
      branch: 'x',
      host: 'desktop',
      batch: true,
      tiny: true,
      sleep: async () => {
        g.clock += MIN;
        await g.beat(head, T0 - MIN, 'head on hub');
        // the batch is green and on main: the head tells its member, by its old ticket
        if (g.clock - T0 > 60 * MIN) throw new Error('never heard of the batch');
        if (g.clock - T0 > 12 * MIN) await head.landed([member!], sha('e'), 'batch of 2');
      },
    });
    await again.take();
    const w = await again.wait(0);
    expect(w).toEqual({ go: false, landed: sha('e'), by: idOf(head.context), note: 'batch of 2' });
    expect(g.rows.some((r) => r.context === BATCH_PREFIX + idOf(again.context))).toBe(false);
    await again.done();
    await head.done();
  });
});

describe('dev/land parks before Bash kills it (KdZwodY8)', () => {
  it('parks before Bash’s 2 h limit, leaves the place held, and the restart takes it back', async () => {
    expect(PARK).toBeLessThan(120 * MIN - 15 * MIN);
    const g = fakeGitea();
    const rest = await others(g, 2);
    const started = Date.parse('2026-11-19T00:00:00Z');
    let local = started;
    const log: string[] = [];
    const t = new LandTicket(g, {
      sha: sha('a'),
      branch: 'x',
      host: 'desktop',
      parkAt: started + PARK,
      now: () => local,
      log: (l) => log.push(l),
      sleep: async () => {
        if (local - started > 2 * PARK) throw new Error('never parked');
        local += MIN;
        g.clock += MIN;
        for (const o of rest) await g.beat(o.t, o.since, o.who);
      },
    });
    // the box's precheck took 20 min before it queued
    local += 20 * MIN;
    await t.take();
    const turn = await takeTurn(t, {
      stack: () => Promise.reject(new Error('no batch')),
      check: () => Promise.reject(new Error('no batch')),
      probe: () => Promise.reject(new Error('no batch')),
    });
    expect(turn).toEqual({ kind: 'park', where: 'position 3 in the land queue' });
    expect(local - started).toBe(PARK);
    expect(log.at(-1)).toMatch(/^land queue: position 3, waiting for 2 landing/);
    await t.park();
    // a fresh pending row: the place holds for the others meanwhile (no gap opens)
    expect(g.rows.at(-1)).toMatchObject({ context: t.context, status: 'pending' });
    expect(order(g)).toEqual(['o0 on desktop', 'o1 on desktop', 'x on desktop']);
    // the restart (no precheck: canRejoin) a minute later
    g.clock += MIN;
    expect(await canRejoin(g, 'x on desktop', () => g.clock)).toBe(true);
    const again = new LandTicket(g, { sha: sha('b'), branch: 'x', host: 'desktop' });
    await again.take();
    expect(queue(g.rows, g.clock).map((x) => x.context)).toEqual([
      ...rest.map((o) => o.t.context),
      again.context,
    ]);
    for (const x of [again, ...rest.map((o) => o.t)]) await x.done();
  });

  it("doesn't park when its turn comes first, or without parkAt", async () => {
    const g = fakeGitea();
    let local = T0;
    const t = new LandTicket(g, {
      sha: sha('a'),
      branch: 'x',
      host: 'hub',
      parkAt: T0 + PARK,
      now: () => local,
    });
    await t.take();
    local += 3 * PARK;
    // first in line: our turn, never parked
    expect(await t.wait(0)).toEqual({ go: true });
    await t.done();
  });

  it('second in line with a check ahead running, it waits up to STAY longer before it parks', async () => {
    const g = fakeGitea();
    const rest = await others(g, 1);
    let local = T0;
    let turnAt = Infinity;
    const t = new LandTicket(g, {
      sha: sha('a'),
      branch: 'x',
      host: 'desktop',
      parkAt: T0 + PARK,
      now: () => local,
      sleep: async () => {
        local += MIN;
        g.clock += MIN;
        await g.beat(t, tSince, 'x on desktop');
        if (local < turnAt) for (const o of rest) await g.beat(o.t, o.since, o.who);
        else await rest[0]!.t.done();
      },
    });
    const tSince = g.clock;
    await t.take();
    t.stay = () => true;
    // the head's check ends 10 min after PARK: our turn, no park
    turnAt = T0 + PARK + 10 * MIN;
    expect(await t.wait(0)).toEqual({ go: true });
    await t.done();
    // it doesn't end: parked at PARK + STAY all the same
    const g2 = fakeGitea();
    const rest2 = await others(g2, 1);
    local = T0;
    const u = new LandTicket(g2, {
      sha: sha('a'),
      branch: 'x',
      host: 'desktop',
      parkAt: T0 + PARK,
      now: () => local,
      sleep: async () => {
        local += MIN;
        g2.clock += MIN;
        await g2.beat(u, uSince, 'x on desktop');
        for (const o of rest2) await g2.beat(o.t, o.since, o.who);
      },
    });
    const uSince = g2.clock;
    await u.take();
    u.stay = () => true;
    expect(await u.wait(0)).toMatchObject({ go: false, park: 'position 2 in the land queue' });
    expect(local).toBe(T0 + PARK + STAY);
    await u.park();
    await rest2[0]!.t.done();
  });

  it('canRejoin: only a pending ticket of the same branch and host within REJOIN', async () => {
    const g = fakeGitea();
    const t = new LandTicket(g, { sha: sha('a'), branch: 'x', host: 'hub' });
    await t.take();
    g.clock += REJOIN - BEAT;
    expect(await canRejoin(g, 'x on hub', () => g.clock)).toBe(true);
    expect(await canRejoin(g, 'x on desktop', () => g.clock)).toBe(false);
    // our clock counts when nobody posted for a while (Gitea's newest row is old)
    expect(await canRejoin(g, 'x on hub', () => g.clock + 2 * BEAT)).toBe(false);
    await t.done();
    expect(await canRejoin(g, 'x on hub', () => g.clock)).toBe(false);
    const broken = { get: () => Promise.reject(new Error('down')) };
    expect(await canRejoin(broken, 'x on hub')).toBe(false);
  });
});
