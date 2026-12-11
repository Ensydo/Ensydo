/**
 * The land queue's merge train (UWuoAdch: the queue landed ~1 landing an hour with 7–8
 * waiting, and the runners have room for two checks side by side). While the queue's head checks its commit X on the runners, the landing second in line
 * checks its own commits picked onto X (a speculative check), on a free runner. The head's check
 * green and X on main: that check was of exactly what we push (a fast-forward of main), so we push
 * without a check of our own. Anything else (the head red or stopped, main somewhere else than X,
 * our check not green): we drop it and check as before, on main.
 *
 * Only the second in line checks ahead, so there's at most one speculative check at a time; a head
 * whose red already cost us one (a gate fix that comes back red, say) gets no second one from us.
 * The head says which commit it checks in its ticket (`checking=<sha>`, LandTicket.checking) and,
 * when it leaves green, which commit it pushes next (`pushing=<sha>`, LandTicket.done).
 *
 * TRAIN is the off switch (or LAND_TRAIN=0 in dev/land's environment): without it nobody checks
 * ahead, and dev/land works as it did before.
 *
 * The decisions are here, tested (land-train.test.ts); land.ts gives the git and runner parts.
 */
import { pushingOf, queue, serverNow, type Row, type Ticket } from './land-queue.ts';

/** The merge train's off switch (UWuoAdch): false, and every landing checks only at its turn. */
export const TRAIN = true;
export const trainOn = (env: Record<string, string | undefined> = process.env) =>
  TRAIN && env.LAND_TRAIN !== '0';

/** How often the follower looks at the queue (tickets beat every minute). */
export const POLL = 30_000;
/**
 * How long, at our turn, we wait for the head's green commit to show on main (it pushes within a
 * minute). While the release freeze is on we don't wait at all: we'd hold the queue's head, and a
 * gate fix (the one that ends the freeze) waits behind us.
 */
export const SETTLE = 10 * 60_000;

/** What the follower does now (trainMove). */
export type Move = { kind: 'start'; head: Ticket } | { kind: 'stop'; why: string } | null;

/** The check we run ahead: on top of `head`'s commit `base`. */
export interface Spec {
  /** The head's ticket context and who it is */
  head: string;
  who: string;
  /** The head's commit we're on */
  base: string;
  /** Our commits on it (null: they don't apply there, or `base` couldn't be fetched) */
  sha: string | null;
  /** Our branch's commit they were picked from (HEAD then) */
  from: string;
  /** Its check's exit (0 green), once known */
  code?: number;
  done: Promise<number>;
  abort?: AbortController;
}

/**
 * The follower's decision (pure): start a check on top of the head, stop the one running, or
 * nothing (null). `me` is our ticket's context; `spec` the check running (or done) ahead, if any;
 * `dropped` the heads (`who`) whose red cost us a check already; `inBatch`: a batch has us in it.
 */
export function trainMove(
  q: Ticket[],
  me: string,
  spec: Pick<Spec, 'head' | 'base'> | null,
  dropped: ReadonlySet<string>,
  inBatch: boolean,
): Move {
  const stop = (why: string): Move => (spec ? { kind: 'stop', why } : null);
  if (inBatch) return stop('a batch took us');
  const i = q.findIndex((t) => t.context === me);
  // Our turn: what we have stays for settle().
  if (i === 0) return null;
  if (i !== 1) return stop(i < 0 ? 'out of the queue' : 'no longer next in line');
  const head = q[0]!;
  if (!head.checking) return stop(`${head.who} checks nothing now`);
  if (dropped.has(head.who)) return stop(`${head.who} was red under our check before`);
  if (spec && spec.head === head.context && spec.base === head.checking) return null;
  return { kind: 'start', head };
}

/** What the train needs from dev/land (land.ts; fakes in land-train.test.ts). */
export interface TrainWorld {
  /** The land queue's recent rows (LandTicket.rows) */
  rows(): Promise<Row[]>;
  /** Our commits picked onto `base` (fetched from land/<base12>): the commit, or null */
  stack(base: string): Promise<string | null>;
  /** Our branch's HEAD, or null while the worktree isn't clean */
  ours(): string | null;
  /** The landing check of `sha` (on `base`) on the runners: dev/remote-check's exit, 0 green */
  check(sha: string, base: string, signal: AbortSignal): Promise<number>;
  /** origin/main, fetched */
  main(): string;
  /** Whether `a` is an ancestor of (or is) `b` */
  isAncestor(a: string, b: string): boolean;
  /** Whether the release freeze is on */
  frozen(): boolean;
  /** Whether a batch led by an earlier ticket has us in it */
  inBatch(): boolean;
  now(): number;
  sleep(ms: number): Promise<unknown>;
  log(line: string): void;
}

const short = (sha: string) => sha.slice(0, 8);
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The follower's side of the merge train for one ticket: start(), then settle() or stop(). */
export class Train {
  private spec: Spec | null = null;
  private dropped = new Set<string>();
  /** settle() or stop() came: nothing starts any more */
  private stopped = false;
  /** How many checks it started ahead (for the summary and tests) */
  started = 0;
  private me: string;
  private w: TrainWorld;

  constructor(me: string, w: TrainWorld) {
    this.me = me;
    this.w = w;
  }

  /** The commit we check ahead (our commits on the head's), if any and not red already. */
  get ahead(): { sha: string; who: string } | null {
    const s = this.spec;
    if (!s?.sha || (s.code !== undefined && s.code !== 0)) return null;
    return { sha: s.sha, who: s.who };
  }

  /** Starts watching the queue in the background (until settle() or stop()). */
  start() {
    void this.loop();
  }

  private async loop() {
    while (!this.stopped) {
      await this.tick().catch((e: unknown) => this.w.log(`(merge train: ${msg(e)})`));
      if (this.stopped) return;
      await this.w.sleep(POLL);
    }
  }

  /** One look at the queue: start, keep or stop the check ahead. */
  async tick() {
    if (this.stopped) return;
    const rows = await this.w.rows();
    if (this.stopped) return;
    const q = queue(rows, serverNow(rows));
    const s = this.spec;
    // The head we check on left without saying it pushes our base: it was red (or stopped).
    if (s && !q.some((t) => t.context === s.head)) {
      const p = pushingOf(rows, s.head);
      if (p !== null && p !== s.base) {
        this.drop(`${s.who} left without pushing ${short(s.base)}`, true);
        return;
      }
    }
    const m = trainMove(q, this.me, this.spec, this.dropped, this.w.inBatch());
    if (m?.kind === 'stop') this.drop(m.why);
    else if (m?.kind === 'start') await this.begin(m.head);
  }

  private async begin(head: Ticket) {
    this.drop(`${head.who} checks another commit now`);
    const base = head.checking!;
    const from = this.w.ours() ?? '';
    this.w.log(
      `merge train: checking ours on top of ${head.who} (${short(base)}) while its check runs`,
    );
    const sha = await this.w.stack(base).catch((e: unknown) => {
      this.w.log(`(merge train: couldn't stack ours on ${short(base)}: ${msg(e)})`);
      return null;
    });
    // Kept even when it failed, so the same head and commit aren't tried again each round.
    const s: Spec = {
      head: head.context,
      who: head.who,
      base,
      sha: from ? sha : null,
      from,
      done: Promise.resolve(-1),
    };
    if (!s.sha) {
      s.code = -1;
      this.w.log(`merge train: ours don't go on ${short(base)}; checking at our turn instead`);
    } else if (this.stopped) {
      return;
    } else {
      const abort = new AbortController();
      s.abort = abort;
      this.started++;
      s.done = this.w
        .check(s.sha, base, abort.signal)
        .catch((e: unknown) => {
          this.w.log(`(merge train: the check couldn't run: ${msg(e)})`);
          return -1;
        })
        .then((code) => {
          s.code = code;
          if (!abort.signal.aborted)
            this.w.log(
              `merge train: ours on top of ${head.who} ${code === 0 ? 'green' : `not green (exit ${code})`}`,
            );
          return code;
        });
    }
    this.spec = s;
  }

  /** Drops the check ahead (and stops its run); `red`: the head's red cost it. */
  private drop(why: string, red = false) {
    const s = this.spec;
    if (!s) return;
    this.spec = null;
    if (red) this.dropped.add(s.who);
    if (s.abort && s.code === undefined) s.abort.abort();
    if (s.sha) this.w.log(`merge train: dropped our check on top of ${s.who}: ${why}`);
  }

  /** Stops watching and drops what runs ahead. */
  stop(why = 'not needed') {
    this.stopped = true;
    this.drop(why);
  }

  /**
   * Our turn came: the commit to push without a check of our own (green on top of the head's,
   * and that is main now, and our branch is still what we picked from), or null (dropped: check
   * as before). Waits for the head's push to show on main (SETTLE; not while frozen) and for our
   * check ahead to end.
   */
  async settle(): Promise<{ sha: string; base: string; who: string } | null> {
    this.stopped = true;
    const s = this.spec;
    if (!s?.sha) {
      this.drop('nothing checked ahead');
      return null;
    }
    if (s.code !== undefined && s.code !== 0) {
      this.drop(`it wasn't green (exit ${s.code})`);
      return null;
    }
    // Committed (or edited) since we picked ours: what we checked isn't the branch any more.
    if (this.w.ours() !== s.from) {
      this.drop('the branch changed since (a new commit, or edits)');
      return null;
    }
    const t0 = this.w.now();
    let said = false;
    for (;;) {
      const main = this.w.main();
      if (main === s.base) break;
      if (!this.w.isAncestor(main, s.base)) {
        this.drop(`main is at ${short(main)}, not on ${short(s.base)}`);
        return null;
      }
      const p = pushingOf(await this.w.rows(), s.head);
      if (p !== s.base) {
        this.drop(
          p === null ? `${s.who} left without a word` : `${s.who} doesn't push ${short(s.base)}`,
          p !== null,
        );
        return null;
      }
      if (this.w.frozen()) {
        this.drop(`the release freeze holds ${short(s.base)} back`);
        return null;
      }
      const waited = this.w.now() - t0;
      if (waited >= SETTLE) {
        this.drop(`${short(s.base)} isn't on main after ${Math.round(waited / 60_000)} min`);
        return null;
      }
      if (!said) this.w.log(`merge train: waiting for ${s.who} to push ${short(s.base)} to main`);
      said = true;
      await this.w.sleep(POLL);
    }
    if (s.code === undefined)
      this.w.log(`merge train: ${short(s.base)} is on main; waiting for our check on top of it`);
    const code = await s.done;
    if (code !== 0) {
      this.drop(`it wasn't green (exit ${code})`);
      return null;
    }
    this.spec = null;
    this.w.log(
      `merge train: green on top of ${s.who}, which is on main now: pushing ${short(s.sha)} without another check`,
    );
    return { sha: s.sha, base: s.base, who: s.who };
  }
}
