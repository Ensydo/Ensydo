import { describe, expect, it } from 'vitest';
import {
  BATCH_PREFIX,
  DEAD,
  batchWord,
  describe as describeTicket,
  idOf,
  afterLandings,
  landFirst,
  LandTicket,
  PREFIX,
  queue,
  REJOIN,
  rejoin,
  waitLine,
  ROOT,
  takeTurn,
  YIELD_MAX,
  ownRunner,
  yieldToLandings,
  type BatchCheck,
  type Batcher,
  type Row,
  type Ticket,
  MAX_BATCH,
  TINY_PAIR,
  batchRoom,
  offersToBatch,
} from './land-queue.ts';
import { maxProbes, type Remote } from './land-bisect.ts';

const T0 = Date.parse('2026-11-10T14:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
const sha = (c: string) => c.repeat(40).slice(0, 40);

/** A fake Gitea keeping the status rows on ROOT, with its own clock. */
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
  };
  return g;
}

/** A commit of the fake world: a stack's prefix (`f…1`, `f…2`, …). */
const stackSha = (n: number) => n.toString(16).padStart(40, 'f');

/**
 * Landings on both boxes sharing one fake Gitea, each a dev/land as land.ts runs it: take a ticket,
 * takeTurn, then land alone (one dispatch of its own), lead a batch to main, or find itself landed.
 * `red` names the landings whose commits break the check, with what they break (default an e2e
 * test of their own): `check`, `unit` or e2e tests `file:line title`.
 */
function world(
  red: string[] | Record<string, string[]> = [],
  conflicts: string[] = [],
  o: {
    /** Red on main's commit too (and so on every stack) */
    mainRed?: string[];
    /** The recheck couldn't run on main's commit: main's reds count as the batch's */
    mainUnknown?: boolean;
    /** Red in the batch's first check only */
    flakyOnce?: string[];
    /** The probes from this one on (1-based) can't run */
    probesFail?: number;
    /** The probes from this one on (1-based) throw instead (pushing the ref failed) */
    probesThrow?: number;
    /** Landings whose commits apply only on another's (member → the one it needs) */
    needs?: Record<string, string>;
    /** Stacking again (without a culprit) throws */
    restackThrows?: boolean;
    /** The batch's check is red without saying what (an error, a timeout) */
    noParts?: boolean;
    /** The batch size (MAX_BATCH; these tests default to the old 8) and TINY_PAIR */
    maxBatch?: number;
    tinyPair?: boolean;
    /** Landings that are tiny (land-logic.ts isTiny) */
    tiny?: string[];
    /**
     * The batch's check runs with --fail-fast and this e2e arg: a red check kind stops it, so its
     * red parts are the check kinds alone, with this as `unchecked` (8uF9nDYe)
     */
    failFast?: string;
  } = {},
) {
  const breaks: Record<string, string[]> = Array.isArray(red)
    ? Object.fromEntries(red.map((n) => [n, [`${n}.spec.ts:7 ${n} works`]]))
    : red;
  const gitea = fakeGitea();
  const log: string[] = [];
  const dispatches: string[][] = [];
  const probes: string[] = [];
  const main: string[] = [];
  const names = new Map<string, string>();
  const commits = new Map<string, string[]>([[sha('0'), []]]);
  let flaky = o.flakyOnce ?? [];
  // One real macrotask per poll, so the other landings get their turn; Gitea's clock moves 1 s.
  // Gitea's clock is its newest row's: a status from someone else every poll moves it.
  const sleep = async () => {
    gitea.clock += 1000;
    await gitea.write('POST', `/statuses/${ROOT}`, {
      state: 'success',
      context: 'CI',
      description: '',
    });
    await new Promise((r) => setTimeout(r, 0));
  };
  /** What's red on a commit holding these landings (main's own reds too). */
  const redOn = (landings: string[]) => [
    ...new Set([...(o.mainRed ?? []), ...landings.flatMap((l) => breaks[l] ?? [])]),
  ];
  const check = (landings: string[]) => {
    dispatches.push(landings);
    return !landings.some((l) => breaks[l]) && !o.mainRed?.length;
  };
  const nameOf = (t: Ticket) => names.get(t.batch!)!;
  const isCheck = (p: string) => !p.includes('.spec.ts');
  /** The batch's check, as land.ts's checkBatch answers: e2e reds after the recheck (vs main). */
  const checkStack = (s: string): BatchCheck => {
    const landings = commits.get(s)!;
    dispatches.push(landings);
    const all = [...redOn(landings), ...flaky];
    flaky = [];
    const reds = all.filter((p) => o.mainUnknown || isCheck(p) || !o.mainRed?.includes(p));
    if (!reds.length) return { green: true };
    if (o.noParts) return { green: false, why: 'a check failed without a red test', red: null };
    if (o.failFast && reds.some(isCheck))
      return {
        green: false,
        why: `red: ${reds.filter(isCheck).join('; ')}`,
        red: {
          checks: reds.filter(isCheck),
          tests: [],
          again: false,
          mainGreen: false,
          urls: [`run/${dispatches.length}`],
          unchecked: o.failFast,
        },
      };
    return {
      green: false,
      why: `red: ${reds.join('; ')}`,
      red: {
        checks: reds.filter(isCheck),
        tests: reds.filter((p) => !isCheck(p)),
        again: true,
        mainGreen: !o.mainUnknown,
        urls: [`run/${dispatches.length}`],
      },
    };
  };
  /** dev/remote-check of `args` on a commit: the red parts' results. */
  const probe = async (s: string, args: string[]): Promise<Remote> => {
    probes.push(`${commits.get(s)!.join('+') || 'main'}: ${args.join(' ')}`);
    const url = `run/probe-${probes.length}`;
    if (o.probesThrow && probes.length >= o.probesThrow)
      throw new Error('pushing land/ffff failed');
    if (o.probesFail && probes.length >= o.probesFail) return { code: 3, results: [], url };
    const reds = redOn(commits.get(s)!);
    const results: Remote['results'] = [];
    for (const a of args) {
      if (!a.startsWith('e2e:')) {
        results.push({ label: 'after', check: a, result: reds.includes(a) ? 'red' : 'green' });
        continue;
      }
      const specs = a.slice(4).split(',');
      const failures = reds.filter((p) => specs.includes(`e2e/${p.replace(/:.*$/, '')}`));
      results.push({
        label: 'after',
        check: 'e2e',
        result: failures.length ? 'red' : 'green',
        failures,
      });
    }
    return { code: results.some((r) => r.result === 'red') ? 1 : 0, results, url };
  };

  function lander(name: string, c: string, host = 'hub', batch = true) {
    names.set(sha(c), name);
    const ticket = new LandTicket(gitea, {
      sha: sha(c),
      branch: name,
      host,
      sleep,
      batch,
      // The batch machinery at the old size unless a test says (MAX_BATCH is 1 now).
      maxBatch: o.maxBatch ?? 8,
      ...(o.tinyPair !== undefined ? { tinyPair: o.tinyPair } : {}),
      tiny: !!o.tiny?.includes(name),
      log: (l) => log.push(`${name}: ${l}`),
    });
    const batcher: Batcher = {
      stack: async (members) => {
        if (o.restackThrows && commits.size > 1) throw new Error('git fetch failed');
        const have = new Set([name]);
        const taken = members.filter((m) => {
          const n = nameOf(m);
          if (conflicts.includes(n) || (o.needs?.[n] && !have.has(o.needs[n]!))) return false;
          have.add(n);
          return true;
        });
        const prefixes = [name, ...taken.map(nameOf)].map((_, i, all) => {
          const s = stackSha(commits.size);
          commits.set(s, all.slice(0, i + 1));
          return s;
        });
        return {
          sha: prefixes.at(-1)!,
          base: sha('0'),
          prefixes,
          in: taken,
          out: members.filter((m) => !taken.includes(m)),
        };
      },
      // The runners take a while: the members see they're in the batch meanwhile.
      check: async (s) => {
        for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
        return checkStack(s);
      },
      probe: async (s, args) => {
        for (let i = 0; i < 2; i++) await new Promise((r) => setTimeout(r, 0));
        return probe(s, args);
      },
    };
    return {
      ticket,
      /** The rest of the landing once its ticket is taken: its outcome. */
      async run(): Promise<string> {
        const t = await takeTurn(ticket, batcher, (l) => log.push(`${name}: ${l}`));
        if (t.kind === 'landed') {
          await ticket.done();
          return `landed by batch at ${t.main.slice(0, 4)}`;
        }
        if (t.kind === 'red') {
          await ticket.done();
          return `red: ${t.why}`;
        }
        if (t.kind === 'batch') {
          main.push(...commits.get(t.sha)!);
          await ticket.landed(t.members, t.sha, `batch led by ${name}`);
          await ticket.done();
          return `led batch ${t.sha.slice(-1)}`;
        }
        const ok = check([name]);
        if (ok) main.push(name);
        await ticket.done();
        return ok ? 'landed alone' : 'red alone';
      },
    };
  }
  return { gitea, log, dispatches, probes, main, lander };
}

/** Takes a ticket for each, in order, then runs them all at once: their outcomes. */
async function landAll(w: ReturnType<typeof world>, ...names: string[]) {
  const ls = names.map((n) => w.lander(n, n));
  for (const l of ls) await l.ticket.take();
  return Promise.all(ls.map((l) => l.run()));
}

describe('batch statuses (laylMXvU)', () => {
  it('a ticket offering its commit says so in its description; old ones offer nothing', () => {
    const rows: Row[] = [
      {
        id: 1,
        context: PREFIX + 'a',
        status: 'pending',
        description: describeTicket(iso(T0), 'one on hub', sha('a')),
        created_at: iso(T0),
      },
      {
        id: 2,
        context: PREFIX + 'old',
        status: 'pending',
        description: describeTicket(iso(T0 + 1000), 'old on desktop'),
        created_at: iso(T0 + 1000),
      },
    ];
    expect(queue(rows, T0 + 1000)).toMatchObject([
      { who: 'one on hub', batch: sha('a') },
      { who: 'old on desktop' },
    ]);
    expect(queue(rows, T0 + 1000)[1]).not.toHaveProperty('batch');
  });

  it("reads the newest word of a ticket's batch status", () => {
    const row = (id: number, status: string, description: string): Row => ({
      id,
      context: BATCH_PREFIX + 'x-1',
      status,
      description,
      created_at: iso(T0),
    });
    const me = PREFIX + 'x-1';
    expect(batchWord([], me)).toBeNull();
    expect(batchWord([row(1, 'pending', 'by=h-2 lead on hub')], me)).toMatchObject({
      state: 'pending',
      by: 'h-2',
      who: 'lead on hub',
    });
    expect(
      batchWord(
        [row(1, 'pending', 'by=h-2 lead'), row(3, 'success', `landed=${sha('f')} by=h-2 a, b`)],
        me,
      ),
    ).toMatchObject({ state: 'landed', main: sha('f'), note: 'a, b' });
    expect(batchWord([row(4, 'failure', 'red'), row(3, 'pending', 'by=h x')], me)).toMatchObject({
      state: 'alone',
      why: 'red',
    });
    // freed by a head that broke its own batch (BZMQnkB9): it may batch again
    expect(batchWord([row(5, 'failure', "free: the batch's head broke it: x")], me)).toMatchObject({
      state: 'free',
      why: "the batch's head broke it: x",
    });
  });
});

describe('LandTicket.free (BZMQnkB9)', () => {
  it("never throws: a member it couldn't tell lands alone once we're gone", async () => {
    const log: string[] = [];
    const g = fakeGitea();
    g.write = async () => {
      throw new Error('POST /statuses: 502');
    };
    const t = new LandTicket(g, {
      sha: sha('a'),
      branch: 'a',
      host: 'hub',
      log: (l) => log.push(l),
    });
    const member: Ticket = { context: PREFIX + 'b-1', since: T0, beat: T0, who: 'b on hub' };
    await t.free([member], 'x');
    expect(log).toEqual([
      "(land queue: couldn't tell b on hub it's free; it lands alone once we're gone: POST /statuses: 502)",
    ]);
  });
});

describe('batched landings (laylMXvU)', () => {
  it('3 waiting landings, on both boxes: one dispatch, all land', async () => {
    const w = world();
    const a = w.lander('a', 'a', 'hub');
    const b = w.lander('b', 'b', 'desktop');
    const c = w.lander('c', 'c', 'hub');
    await a.ticket.take();
    await b.ticket.take();
    await c.ticket.take();
    const out = await Promise.all([a.run(), b.run(), c.run()]);
    expect(w.dispatches).toEqual([['a', 'b', 'c']]);
    expect(w.main).toEqual(['a', 'b', 'c']);
    expect(out[0]).toMatch(/^led batch/);
    expect(out[1]).toMatch(/^landed by batch/);
    expect(out[2]).toMatch(/^landed by batch/);
    expect(w.log).toContain('b: land queue: in the batch of a on hub');
    expect(queue(w.gitea.rows, w.gitea.clock)).toEqual([]);
  });

  it('a red batch only sends its own culprit alone: later landings batch again', async () => {
    const w = world(['b']);
    const [a, b] = ['a', 'b'].map((n) => w.lander(n, n));
    await a!.ticket.take();
    await b!.ticket.take();
    const first = Promise.all([a!.run(), b!.run()]);
    // c and d come while a bisects the red batch
    await new Promise((r) => setTimeout(r, 0));
    const [c, d] = ['c', 'd'].map((n) => w.lander(n, n));
    await c!.ticket.take();
    await d!.ticket.take();
    await Promise.all([first, c!.run(), d!.run()]);
    expect(w.dispatches).toEqual([['a', 'b'], ['b'], ['c', 'd']]);
    expect(w.main).toEqual(['a', 'c', 'd']);
  });
  it("a member whose commits don't apply on the stack lands alone; the rest batch", async () => {
    const w = world([], ['b']);
    const ls = ['a', 'b', 'c'].map((n) => w.lander(n, n));
    for (const l of ls) await l.ticket.take();
    const out = await Promise.all(ls.map((l) => l.run()));
    expect(w.dispatches).toEqual([['a', 'c'], ['b']]);
    expect(out).toEqual([
      expect.stringMatching(/^led/),
      'landed alone',
      expect.stringMatching(/^landed by/),
    ]);
  });

  it("an old land.ts's ticket (offers nothing) isn't taken into a batch", async () => {
    const w = world();
    const a = w.lander('a', 'a');
    const old = w.lander('old', 'o', 'desktop', false);
    const c = w.lander('c', 'c');
    for (const l of [a, old, c]) await l.ticket.take();
    await Promise.all([a.run(), old.run(), c.run()]);
    expect(w.dispatches).toEqual([['a', 'c'], ['old']]);
  });

  it("a member whose batch's head died lands alone when its turn comes", async () => {
    const w = world();
    const b = w.lander('b', 'b');
    await b.ticket.take();
    // A head ahead of b that told b it's in its batch, then stopped beating (its last beat 10 s
    // short of DEAD ago).
    w.gitea.clock = T0 - DEAD + 10_000;
    await w.gitea.write('POST', `/statuses/${ROOT}`, {
      state: 'pending',
      context: PREFIX + 'dead',
      description: describeTicket(iso(T0 - DEAD), 'dead on desktop', sha('d')),
    });
    w.gitea.clock = T0;
    await w.gitea.write('POST', `/statuses/${ROOT}`, {
      state: 'pending',
      context: BATCH_PREFIX + idOf(b.ticket.context),
      description: 'by=dead dead on desktop',
    });
    expect(queue(w.gitea.rows, T0).map((t) => t.who)).toEqual(['dead on desktop', 'b on hub']);
    expect(await b.run()).toBe('landed alone');
    expect(w.log).toContain("b: land queue: the batch's head left without a word; landing alone");
    expect(w.log).toContain('b: land queue: in the batch of dead on desktop');
  });
});

describe('a red batch bisects its red parts (BZMQnkB9)', () => {
  it('culprit in the middle: it alone lands alone, the rest land as a batch without it', async () => {
    const w = world(['c']);
    const out = await landAll(w, 'a', 'b', 'c', 'd', 'e');
    expect(w.probes).toEqual([
      'a+b: e2e:e2e/c.spec.ts',
      'a+b+c: e2e:e2e/c.spec.ts',
      'a+b+d+e: e2e:e2e/c.spec.ts',
    ]);
    expect(w.dispatches).toEqual([['a', 'b', 'c', 'd', 'e'], ['c']]);
    expect(w.main).toEqual(['a', 'b', 'd', 'e']);
    expect(out).toEqual([
      expect.stringMatching(/^led batch/),
      expect.stringMatching(/^landed by batch/),
      'red alone',
      expect.stringMatching(/^landed by batch/),
      expect.stringMatching(/^landed by batch/),
    ]);
    expect(w.log).toEqual(
      expect.arrayContaining([
        'a: bisect: 1 of 4 (ours + b on hub): green, run/probe-1',
        'a: bisect: 2 of 4 (ours + b on hub, c on hub): red, run/probe-2',
        'a: bisect: again without c on hub (ours + b on hub, d on hub, e on hub): green, run/probe-3',
        'c: land queue: out of the batch, landing alone (the batch was red with c on hub (run/probe-2), green before it (run/probe-1): c.spec.ts:7 c works)',
      ]),
    );
  });

  it('culprit last: the stack before it is green already, no probe more', async () => {
    const w = world(['d']);
    const out = await landAll(w, 'a', 'b', 'c', 'd');
    expect(w.probes).toEqual(['a+b: e2e:e2e/d.spec.ts', 'a+b+c: e2e:e2e/d.spec.ts']);
    expect(w.dispatches).toEqual([['a', 'b', 'c', 'd'], ['d']]);
    expect(w.main).toEqual(['a', 'b', 'c']);
    expect(out[3]).toBe('red alone');
  });

  it('culprit = the leader: it stops red, the members go back to the queue and batch again', async () => {
    const w = world(['a']);
    const out = await landAll(w, 'a', 'b', 'c', 'd');
    expect(w.probes).toEqual(['a+b: e2e:e2e/a.spec.ts', 'a: e2e:e2e/a.spec.ts']);
    expect(out[0]).toBe(
      'red: our commits broke the batch: red on ours alone (run/probe-2), not on main (the recheck): a.spec.ts:7 a works',
    );
    // b leads the next batch with c and d: one dispatch for the three
    expect(w.dispatches).toEqual([
      ['a', 'b', 'c', 'd'],
      ['b', 'c', 'd'],
    ]);
    expect(w.main).toEqual(['b', 'c', 'd']);
    expect(out.slice(1)).toEqual([
      expect.stringMatching(/^led batch/),
      expect.stringMatching(/^landed by batch/),
      expect.stringMatching(/^landed by batch/),
    ]);
    expect(w.log).toContain(
      "b: land queue: out of the batch, still offering to the next one (the batch's head broke it: a.spec.ts:7 a works)",
    );
  });

  it('culprit = the leader on a check kind: main is probed (unknown there), green', async () => {
    const w = world({ a: ['unit'] });
    const out = await landAll(w, 'a', 'b', 'c');
    expect(w.probes).toEqual(['a: unit', 'main: unit']);
    expect(out[0]).toMatch(
      /^red: our commits broke the batch: .* not on main \(run\/probe-2\): unit$/,
    );
    expect(w.dispatches).toEqual([
      ['a', 'b', 'c'],
      ['b', 'c'],
    ]);
  });

  it('two culprits: red again without the first, so everyone lands alone', async () => {
    const w = world(['b', 'd']);
    const out = await landAll(w, 'a', 'b', 'c', 'd', 'e');
    expect(w.probes).toEqual([
      'a+b: e2e:e2e/b.spec.ts,e2e/d.spec.ts',
      'a: e2e:e2e/b.spec.ts,e2e/d.spec.ts',
      'a+c+d+e: e2e:e2e/b.spec.ts,e2e/d.spec.ts',
    ]);
    expect(w.dispatches).toEqual([['a', 'b', 'c', 'd', 'e'], ['a'], ['b'], ['c'], ['d'], ['e']]);
    expect(out).toEqual(['landed alone', 'red alone', 'landed alone', 'red alone', 'landed alone']);
    expect(w.log).toContain(
      "c: land queue: out of the batch, landing alone (the batch's check was red)",
    );
  });

  it("red on main's commit too: main's own, the whole stack lands", async () => {
    const w = world([], [], { mainRed: ['m.spec.ts:3 main is red'], mainUnknown: true });
    const out = await landAll(w, 'a', 'b', 'c');
    expect(w.probes).toEqual(['a: e2e:e2e/m.spec.ts', 'main: e2e:e2e/m.spec.ts']);
    expect(w.dispatches).toEqual([['a', 'b', 'c']]);
    expect(w.main).toEqual(['a', 'b', 'c']);
    expect(out[0]).toMatch(/^led batch/);
    expect(w.log).toContain(
      "a: bisect: red on main too, not the batch's: m.spec.ts:3 main is red (run/probe-2); the batch is green",
    );
  });

  it("a check kind red on main's commit too: everyone alone, as a single landing would stop", async () => {
    const w = world([], [], { mainRed: ['check'], mainUnknown: true });
    const out = await landAll(w, 'a', 'b', 'c');
    expect(w.probes).toEqual(['a: check', 'main: check']);
    expect(out).toEqual(['red alone', 'red alone', 'red alone']);
  });

  it('flaky: no prefix red and the whole stack green again, so the batch is green', async () => {
    const w = world([], [], { flakyOnce: ['unit'] });
    const out = await landAll(w, 'a', 'b', 'c');
    expect(w.probes).toEqual(['a: unit', 'a+b: unit', 'a+b+c: unit']);
    expect(w.dispatches).toEqual([['a', 'b', 'c']]);
    expect(w.main).toEqual(['a', 'b', 'c']);
    expect(out[0]).toMatch(/^led batch/);
    expect(w.log).toContain(
      "a: bisect: the batch's red (unit) was green on the whole stack again (flaky, runner load?): run/probe-3; the batch is green",
    );
  });

  it('a red unit run is bisected like e2e tests', async () => {
    const w = world({ c: ['unit'] });
    const out = await landAll(w, 'a', 'b', 'c', 'd');
    expect(w.probes).toEqual(['a+b: unit', 'a+b+c: unit', 'a+b+d: unit']);
    expect(w.main).toEqual(['a', 'b', 'd']);
    expect(out[2]).toBe('red alone');
  });

  it("a probe that can't run (preempted, an error): everyone lands alone, as before", async () => {
    const w = world(['c'], [], { probesFail: 2 });
    const out = await landAll(w, 'a', 'b', 'c');
    expect(w.probes).toHaveLength(2);
    expect(w.dispatches).toEqual([['a', 'b', 'c'], ['a'], ['b'], ['c']]);
    expect(out).toEqual(['landed alone', 'landed alone', 'red alone']);
    expect(w.log).toContain(
      "a: bisect: 1 of 2 (ours + b on hub): couldn't tell (remote-check exit 3), run/probe-2",
    );
    const t = world(['c'], [], { probesThrow: 1 });
    expect(await landAll(t, 'a', 'b', 'c')).toEqual(['landed alone', 'landed alone', 'red alone']);
    expect(t.log).toContain(
      "a: bisect: 0 of 2 (ours): couldn't tell (pushing land/ffff failed), no run",
    );
  });

  it("the stack without the culprit can't be checked: the rest land alone", async () => {
    const w = world(['b'], [], { probesFail: 3 });
    const out = await landAll(w, 'a', 'b', 'c', 'd');
    expect(w.probes).toEqual([
      'a+b: e2e:e2e/b.spec.ts',
      'a: e2e:e2e/b.spec.ts',
      'a+c+d: e2e:e2e/b.spec.ts',
    ]);
    expect(out).toEqual(['landed alone', 'red alone', 'landed alone', 'landed alone']);
    expect(w.log).toContain(
      "a: bisect: again without b on hub (ours + c on hub, d on hub): couldn't tell, run/probe-3",
    );
  });

  it("a member that applies only on the culprit's commits lands alone too", async () => {
    const w = world(['c'], [], { needs: { d: 'c' } });
    const out = await landAll(w, 'a', 'b', 'c', 'd', 'e');
    expect(w.probes.at(-1)).toBe('a+b+e: e2e:e2e/c.spec.ts');
    expect(w.main).toEqual(['a', 'b', 'e', 'd']);
    expect(out).toEqual([
      expect.stringMatching(/^led batch/),
      expect.stringMatching(/^landed by batch/),
      'red alone',
      'landed alone',
      expect.stringMatching(/^landed by batch/),
    ]);
    expect(w.log).toContain(
      "a: not in the batch (their commits don't apply without c on hub): d on hub",
    );
    // nobody left beside ours: ours alone on main, checked on the red parts
    const v = world(['b'], [], { needs: { c: 'b' } });
    await landAll(v, 'a', 'b', 'c');
    expect(v.main).toEqual(['a', 'c']);
    expect(v.log).toContain('a: bisect: again without b on hub (ours + none): green, run/probe-3');
  });

  it("the rest can't be stacked again or probed: they land alone", async () => {
    const w = world(['b'], [], { restackThrows: true });
    expect(await landAll(w, 'a', 'b', 'c')).toEqual(['landed alone', 'red alone', 'landed alone']);
    expect(w.log).toContain("a: (couldn't stack the batch again: git fetch failed)");
    const v = world(['b'], [], { probesThrow: 3 });
    expect(await landAll(v, 'a', 'b', 'c')).toEqual(['landed alone', 'red alone', 'landed alone']);
    expect(v.log).toContain("a: (the probe couldn't run: pushing land/ffff failed)");
    expect(v.log).toContain(
      "a: bisect: again without b on hub (ours + c on hub): couldn't tell, no run",
    );
  });

  it('a red batch check without its red parts (an error, a timeout): everyone alone', async () => {
    const w = world(['b'], [], { noParts: true });
    expect(await landAll(w, 'a', 'b', 'c')).toEqual(['landed alone', 'red alone', 'landed alone']);
    expect(w.probes).toEqual([]);
    expect(w.log).toContain(
      'a: the batch is red (nothing to bisect: an error, a timeout or no results): everyone in it lands alone, in queue order',
    );
  });

  // 70 simulated landings, ~1 s: room for a busy host past vitest's 5 s (ubNAW92x).
  it(
    'never more probes than maxProbes, wherever the culprit is (batches of 2 to 8)',
    {
      timeout: 30_000,
    },
    async () => {
      const most = new Map<number, number>();
      for (let n = 2; n <= 8; n++)
        for (let bad = 0; bad < n; bad++)
          for (const part of ['e2e', 'unit']) {
            const names = [...'abcdefgh'].slice(0, n);
            const w = world({ [names[bad]!]: [part === 'e2e' ? 'x.spec.ts:1 x' : 'unit'] });
            await landAll(w, ...names);
            most.set(n, Math.max(most.get(n) ?? 0, w.probes.length));
            expect(w.main).toEqual(names.filter((_, i) => i !== bad));
          }
      expect(Object.fromEntries(most)).toEqual({ 2: 2, 3: 3, 4: 3, 5: 4, 6: 4, 7: 4, 8: 4 });
      for (const [n, m] of most) expect(m).toBeLessThanOrEqual(maxProbes(n));
    },
  );
});

describe('landing checks first (laylMXvU)', () => {
  it('dev/remote-check waits while a landing holds the runners, then goes', async () => {
    const g = fakeGitea();
    const t = new LandTicket(g, { sha: sha('a'), branch: 'one', host: 'hub', batch: true });
    await t.take();
    const log: string[] = [];
    let polls = 0;
    const waited = landFirst(g, {
      log: (l) => log.push(l),
      now: () => g.clock,
      sleep: async () => {
        g.clock += 30_000;
        if (++polls === 3) await t.done();
      },
    });
    expect(await waited).toBe(90_000);
    expect(log).toEqual([
      'waiting for 1 landing(s) to check first (land queue, 0 min so far): one on hub',
      'land queue empty after 2 min: going on',
    ]);
  });

  it("doesn't wait with an empty queue, nor longer than max", async () => {
    const g = fakeGitea();
    expect(await landFirst(g, { now: () => g.clock, log: () => {} })).toBe(0);
    const t = new LandTicket(g, { sha: sha('a'), branch: 'one', host: 'hub' });
    await t.take();
    const log: string[] = [];
    let now = g.clock;
    const waited = await landFirst(g, {
      now: () => now,
      max: 60_000,
      log: (l) => log.push(l),
      sleep: async () => {
        now += 30_000;
        // the ticket keeps beating
        g.clock = now;
        await g.write('POST', `/statuses/${ROOT}`, {
          state: 'pending',
          context: t.context,
          description: 'one on hub',
        });
      },
    });
    expect(waited).toBe(60_000);
    expect(log.at(-1)).toMatch(/still checking after 1 min: going on anyway/);
  });
});

describe("main's runs yield to landings (LQyield)", () => {
  /**
   * A landing holding the queue for `minutes` (beating every minute on Gitea's clock), and the wait
   * of main's run beside it: its sleep moves both clocks by the poll and yields a real macrotask.
   */
  async function beside(
    minutes: number,
    o: { runner?: string; max?: number; release?: () => Promise<string> } = {},
  ) {
    const g = fakeGitea();
    const t = new LandTicket(g, { sha: sha('a'), branch: 'one', host: 'hub', batch: true });
    await t.take();
    const log: string[] = [];
    const t0 = g.clock;
    const y = await yieldToLandings(g, {
      ...o,
      log: (l) => log.push(l),
      now: () => g.clock,
      poll: 60_000,
      sleep: async (ms) => {
        g.clock += ms;
        if (g.clock - t0 >= minutes * 60_000) await t.done();
        else
          await g.write('POST', `/statuses/${ROOT}`, {
            state: 'pending',
            context: t.context,
            description: 'one on hub',
          });
        await new Promise((r) => setTimeout(r, 0));
      },
    });
    await t.done();
    return { y, log };
  }

  it('waits while a landing checks, and goes once the queue is empty', async () => {
    const { y, log } = await beside(12);
    expect(y).toEqual({ waited: 12 * 60_000, late: false });
    expect(log[0]).toBe(
      'waiting for 1 landing(s) to check first (land queue, 0 min so far): one on hub',
    );
    // again every 10 min while nothing changes: waiting, not stuck
    expect(log[1]).toBe(
      'waiting for 1 landing(s) to check first (land queue, 10 min so far): one on hub',
    );
    expect(log.at(-1)).toBe('land queue empty after 12 min: going on');
  });

  it("goes after YIELD_MAX however long the landings take, and says it's late", async () => {
    const { y, log } = await beside(3 * 60);
    expect(y).toEqual({ waited: YIELD_MAX, late: true });
    expect(log.at(-1)).toBe('landings still checking after 30 min: going on anyway');
  });

  it('stops waiting once a release runs (its visual gate waits for the push-time motion run)', async () => {
    let asked = 0;
    const { y, log } = await beside(3 * 60, {
      // no release for the first 3 rounds, then release.yaml's run
      release: async () => (++asked > 3 ? 'run 7001 (release.yaml)' : ''),
    });
    expect(y).toEqual({ waited: 3 * 60_000, late: false });
    expect(log.at(-1)).toBe(
      'a release runs (run 7001 (release.yaml)): not waiting for the land queue any longer',
    );
  });

  it("keeps waiting when it can't ask about releases", async () => {
    const { y } = await beside(12, {
      release: async () => {
        throw new Error('GET /actions/runs: 502');
      },
    });
    expect(y).toEqual({ waited: 12 * 60_000, late: false });
  });

  it("doesn't wait with an empty queue", async () => {
    const g = fakeGitea();
    const log: string[] = [];
    expect(await yieldToLandings(g, { now: () => g.clock, log: (l) => log.push(l) })).toEqual({
      waited: 0,
      late: false,
    });
    expect(log).toEqual([]);
  });

  it("doesn't wait when the queue can't be read", async () => {
    const log: string[] = [];
    const g = {
      get: async () => {
        throw new Error('GET /statuses: 502');
      },
    };
    expect(await yieldToLandings(g, { now: () => T0, log: (l) => log.push(l) })).toEqual({
      waited: 0,
      late: false,
    });
    expect(log).toEqual(["(land queue: couldn't read it, not waiting for it: GET /statuses: 502)"]);
  });

  it("doesn't hold a one-slot runner's slot; desktop and an unknown runner wait", async () => {
    const roci = await beside(12, { runner: 'runner-a' });
    expect(roci.y).toEqual({ waited: 0, late: false });
    expect(roci.log).toEqual([
      '(on runner-a, a one-slot runner: not holding it for the land queue)',
    ]);
    expect((await beside(12, { runner: 'desktop' })).y.waited).toBe(12 * 60_000);
    expect((await beside(12, { runner: '' })).y.waited).toBe(12 * 60_000);
  });

  describe('ownRunner (Gitea leaves `runner.name` empty)', () => {
    const jobs = (list: unknown) => {
      const asked: string[] = [];
      const g = {
        get: async <T>(path: string) => {
          asked.push(path);
          if (list instanceof Error) throw list;
          return { jobs: list } as T;
        },
      };
      return { g, asked };
    };

    it("reads the in-progress job's runner from the run's jobs", async () => {
      const { g, asked } = jobs([
        { name: 'plan', status: 'in_progress', runner_name: 'runner-b' },
        { name: 'e2e', status: 'waiting' },
      ]);
      expect(await ownRunner(g, '7695', 'plan')).toBe('runner-b');
      expect(asked).toEqual(['/actions/runs/7695/jobs']);
    });

    it("is '' (so the job waits, as before) when it can't tell", async () => {
      expect(await ownRunner(jobs([]).g, undefined, 'plan')).toBe('');
      expect(await ownRunner(jobs(new Error('GET /jobs: 502')).g, '1', 'plan')).toBe('');
      expect(await ownRunner(jobs(null).g, '1', 'plan')).toBe('');
      expect(
        await ownRunner(
          jobs([{ name: 'plan', status: 'completed', runner_name: 'x' }]).g,
          '1',
          'plan',
        ),
      ).toBe('');
    });
  });

  describe('afterLandings', () => {
    const run = (run: boolean, why = '') => ({ run, why });
    it("doesn't wait for a run that stands down anyway", async () => {
      let waits = 0;
      const d = await afterLandings(
        async () => run(false, 'passed already'),
        async () => (waits++, { waited: 0, late: false }),
      );
      expect(d).toEqual(run(false, 'passed already'));
      expect(waits).toBe(0);
    });

    it('decides again after a wait, with `late` when it waited the whole time', async () => {
      const calls: boolean[] = [];
      const decide = async (late: boolean) => (calls.push(late), run(calls.length === 1));
      expect((await afterLandings(decide, async () => ({ waited: 60_000, late: false }))).run).toBe(
        false,
      );
      expect(calls).toEqual([false, false]);
      calls.length = 0;
      await afterLandings(decide, async () => ({ waited: YIELD_MAX, late: true }));
      expect(calls).toEqual([false, true]);
      // no wait: the first decision stands
      calls.length = 0;
      expect((await afterLandings(decide, async () => ({ waited: 0, late: false }))).run).toBe(
        true,
      );
      expect(calls).toEqual([false]);
    });
  });
});

describe('a dev/land back after Bash killed it keeps its place (laylMXvU)', () => {
  const ticketRow = (
    id: number,
    ctx: string,
    min: number,
    status: string,
    who: string,
    since?: number,
  ): Row => ({
    id,
    context: PREFIX + ctx,
    status,
    description: describeTicket(since === undefined ? null : iso(T0 + since * 60_000), who),
    created_at: iso(T0 + min * 60_000),
  });

  it('finds the same branch on the same host that never left, beaten within REJOIN', () => {
    const rows = [
      ticketRow(1, 'old', 0, 'pending', 'x on hub'),
      ticketRow(2, 'old', 100, 'pending', 'x on hub', 0),
      ticketRow(3, 'other', 1, 'pending', 'y on hub'),
      ticketRow(4, 'done', 2, 'success', 'z on hub'),
    ];
    const at = (min: number) => T0 + min * 60_000;
    expect(rejoin(rows, 'x on hub', PREFIX + 'new', at(110))).toEqual({
      context: PREFIX + 'old',
      since: T0,
    });
    // another host's branch of the same name, a ticket that left, too long ago: no
    expect(rejoin(rows, 'x on desktop', PREFIX + 'new', at(110))).toBeNull();
    expect(rejoin(rows, 'z on hub', PREFIX + 'new', at(3))).toBeNull();
    expect(rejoin(rows, 'x on hub', PREFIX + 'new', at(100) + REJOIN + 1)).toBeNull();
  });

  it("a re-run takes the killed run's place in the queue, ahead of who came after it", async () => {
    const g = fakeGitea();
    const log: string[] = [];
    // the queue's head, checking all along
    const head = new LandTicket(g, { sha: sha('d'), branch: 'h', host: 'hub' });
    g.clock -= 60_000;
    await head.take();
    g.clock += 60_000;
    const killed = new LandTicket(g, { sha: sha('a'), branch: 'x', host: 'hub' });
    await killed.take(); // then Bash's 2 h limit kills it: no done(), no more beats
    g.clock += 60_000;
    const later = new LandTicket(g, { sha: sha('b'), branch: 'y', host: 'desktop' });
    await later.take();
    g.clock += 10 * 60_000;
    // `head` and `later` keep beating; the killed one's ticket is dead by now
    await g.write('POST', `/statuses/${ROOT}`, {
      state: 'pending',
      context: head.context,
      description: describeTicket(iso(T0 - 60_000), 'h on hub'),
    });
    await g.write('POST', `/statuses/${ROOT}`, {
      state: 'pending',
      context: later.context,
      description: describeTicket(iso(T0 + 60_000), 'y on desktop'),
    });
    const again = new LandTicket(g, {
      sha: sha('c'),
      branch: 'x',
      host: 'hub',
      log: (l) => log.push(l),
    });
    await again.take();
    expect(queue(g.rows, g.clock).map((t) => t.context)).toEqual([
      head.context,
      again.context,
      later.context,
    ]);
    expect(log).toEqual([
      'land queue: back in our old place (a dev/land of x on hub waiting since 2026-11-10T14:00:00Z)',
    ]);
    // the killed run's ticket is gone for good
    expect(g.rows.at(-1)).toMatchObject({ context: killed.context, status: 'success' });
    await again.done();
    await later.done();
    await head.done();
  });

  it('the waiting line gives the position and an ETA, and comes again while nothing changes', async () => {
    expect(waitLine([], T0, false)).toBe(
      'land queue: position 1, waiting for 0 landing(s) ahead: …; ETA ~0 min',
    );
    const g = fakeGitea();
    const head = new LandTicket(g, { sha: sha('a'), branch: 'h', host: 'hub' });
    await head.take();
    const log: string[] = [];
    let polls = 0;
    const me = new LandTicket(g, {
      sha: sha('b'),
      branch: 'me',
      host: 'hub',
      batch: true,
      maxBatch: 8,
      log: (l) => log.push(l),
      sleep: async () => {
        g.clock += 60_000;
        // both keep beating
        for (const [t, who] of [
          [head, 'h on hub'],
          [me, 'me on hub'],
        ] as const)
          await g.write('POST', `/statuses/${ROOT}`, {
            state: 'pending',
            context: t.context,
            description: describeTicket(iso(T0), who),
          });
        if (++polls === 12) await head.done();
      },
    });
    await me.take();
    await me.wait();
    expect(log.filter((l) => l.startsWith('land queue: position'))).toEqual([
      'land queue: position 2, waiting for 1 landing(s) ahead: h on hub (0 min); ETA ~15 min (less if a batch takes us)',
      'land queue: position 2, waiting for 1 landing(s) ahead: h on hub (10 min); ETA ~15 min (less if a batch takes us)',
    ]);
    await me.done();
  });
});

describe('one landing at a time, tiny ones in pairs (user, 2026-11-18)', () => {
  it('the settings: MAX_BATCH 1, TINY_PAIR on: a tiny head takes one tiny ticket, others none', () => {
    expect(MAX_BATCH).toBe(1);
    expect(TINY_PAIR).toBe(true);
    expect(batchRoom(true)).toEqual({ joiners: 1, tinyOnly: true });
    expect(batchRoom(false)).toEqual({ joiners: 0, tinyOnly: false });
    expect(offersToBatch(true)).toBe(true);
    expect(offersToBatch(false)).toBe(false);
    // Raised later (3–4 once landing checks run mostly green): anyone, as before.
    expect(batchRoom(false, 4)).toEqual({ joiners: 3, tinyOnly: false });
    expect(batchRoom(true, 1, false)).toEqual({ joiners: 0, tinyOnly: false });
  });

  it('with the real settings, three landings are each checked alone', async () => {
    const w = world([], [], { maxBatch: MAX_BATCH, tinyPair: TINY_PAIR });
    const out = await landAll(w, 'a', 'b', 'c');
    expect(w.dispatches).toEqual([['a'], ['b'], ['c']]);
    expect(out).toEqual(['landed alone', 'landed alone', 'landed alone']);
  });

  it('two tiny ones go together, never three, and never a big one with them', async () => {
    const w = world([], [], {
      maxBatch: MAX_BATCH,
      tinyPair: TINY_PAIR,
      tiny: ['a', 'b', 'd', 'e'],
    });
    await landAll(w, 'a', 'b', 'c', 'd', 'e');
    expect(w.dispatches).toEqual([['a', 'b'], ['c'], ['d', 'e']]);
    expect(w.main).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

describe('a batch whose e2e a red check stopped (8uF9nDYe)', () => {
  const e2e = 'e2e:e2e/d.spec.ts';
  it('bisects the check, then runs the stopped e2e on what lands: green, the rest lands', async () => {
    const w = world({ b: ['unit'] }, [], { failFast: e2e });
    const out = await landAll(w, 'a', 'b', 'c', 'd');
    expect(w.probes).toEqual(['a+b: unit', 'a: unit', 'a+c+d: unit', `a+c+d: ${e2e}`]);
    expect(w.main).toEqual(['a', 'c', 'd']);
    expect(out[1]).toBe('red alone');
  });

  it('a member that broke an e2e test the stop hid never lands with the batch', async () => {
    const w = world({ b: ['unit'], d: ['d.spec.ts:7 d works'] }, [], { failFast: e2e });
    const out = await landAll(w, 'a', 'b', 'c', 'd');
    expect(w.probes).toContain(`a+c+d: ${e2e}`);
    expect(w.main).not.toContain('d');
    expect(out[3]).toBe('red alone');
    expect(w.log).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^a: the e2e the red check stopped, on what lands: not green/),
      ]),
    );
  });

  it('culprit last or flaky: the stopped e2e still runs before the batch lands', async () => {
    const last = world({ c: ['check'] }, [], { failFast: e2e });
    await landAll(last, 'a', 'b', 'c');
    expect(last.probes.at(-1)).toBe(`a+b: ${e2e}`);
    expect(last.main).toEqual(['a', 'b']);
    const flaky = world([], [], { flakyOnce: ['unit'], failFast: e2e });
    await landAll(flaky, 'a', 'b');
    expect(flaky.probes.at(-1)).toBe(`a+b: ${e2e}`);
    expect(flaky.main).toEqual(['a', 'b']);
  });
});
