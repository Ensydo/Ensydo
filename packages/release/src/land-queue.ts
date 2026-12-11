/**
 * dev/land's queue (dmO6DT9W): one landing's runner check at a time, across all dev boxes,
 * first come first served. Four landings checking at once
 * turned 8 of 11 dev-checks red on load and cost each 3-4 tries.
 *
 * The state lives in Gitea, the one place both boxes share that the bot can write: commit
 * statuses on the repo's first commit (ROOT; nothing else reads them there). A landing's ticket
 * is a context `land-queue/<id>`: `pending` while it waits or checks, posted again every BEAT
 * (its heartbeat), and `success` when it's done. The live tickets (latest row pending, beaten
 * within DEAD) in the order they first came are the queue; the first one checks, the others wait.
 * A ticket whose dev/land died (its box switched off, killed) stops beating and drops out after DEAD,
 * so nobody waits for it forever. Ages are measured on Gitea's clock (the newest row's time),
 * never the boxes' own. Releases preempt the checks as before (dev/remote-check waits for them
 * while holding the ticket: nobody else could check then anyway).
 *
 * Batches (laylMXvU: 8 landings waited ~2 h in line): a waiting ticket offers its
 * commit (`batch=<sha>` in its description; land/<sha12> is pushed already). When a ticket's turn
 * comes, it takes the offering tickets behind it (queue order, up to MAX_BATCH landings), stacks
 * their commits on origin/main behind its own and checks the stack in one dispatch. It tells each
 * member through a status `land-batch/<member's id>` on ROOT: `pending` (in the batch), `success`
 * (`landed=<main's sha>`: done, nothing left to check) or `failure` (land alone: it broke the batch,
 * the batch was red and its bisect couldn't tell, or its commits conflicted with the stack). A
 * member told to land alone stops offering and keeps its place. A `failure` reading `free: …`
 * (BZMQnkB9: the head's own commits broke the batch) keeps it offering: the next one in line leads
 * a batch of the rest. A member whose head left without a word (died) lands alone when its turn
 * comes. Old land.ts copies neither offer nor read these: they land alone, as before (a copy from
 * before the bisect reads `free: …` as "alone").
 *
 * A red batch (BZMQnkB9, land-bisect.ts) bisects its red parts over the stack's prefixes to find
 * who broke it, so one broken change costs the others a few probes of the red parts, not a whole
 * check each: takeTurn.
 *
 * Gate fixes jump the line (aT1LO9WT: fixes for a red main or a red release gate
 * always skip the queue): a `dev/land --gate-fix` ticket says `gate-fix` in its description and
 * takes the place right behind the queue's head (and behind gate fixes already there), by
 * writing a `since=` just after theirs: `gateSince`. The head's running check isn't preempted.
 * Old land.ts copies sort by `since=` too, so they see the same order. A gate fix never batches
 * (it offers nothing and leads no batch) and a batch's head takes nobody behind it: it's checked
 * alone. Its `gate-fix=<when it came>` keeps MAX_HOLD counting from its own arrival, not the
 * head's. A ticket that came in the same second as the head stays ahead of it (Gitea's times are
 * whole seconds: nothing fits between).
 *
 * Landing checks come first (laylMXvU): dev/remote-check waits while the queue has live tickets
 * (`landFirst`), and dev/land's own remote-checks skip that wait (DEV_LAND=1).
 *
 * Main's own suites yield to landings too (LQyield): after every push to main,
 * e2e-main.yaml (the whole e2e suite, 25-40 min) and motion.yaml (2 shards, ~12 min) took the
 * fastest runner beside the next landing's check, slowed it and turned it red on load alone. Their
 * push-time runs now wait in their small planning job (main-e2e.ts `plan`, steps.ts `needed
 * --newest`) while the land queue has a live ticket, at most YIELD_MAX, then decide again
 * (`afterLandings`): pushes during the wait coalesce into the newest commit's run as before. They
 * gate nothing at push time, so the delay only costs an early warning; the release's own gates
 * (e2e.yaml, visual.yaml's motion) never wait: the release goes first anyway.
 */
import { hostname } from 'node:os';
import type { Gitea } from './gitea.ts';
import { bisect, partsArgs, partsLine, redsOf, type Remote } from './land-bisect.ts';
import type { RedParts } from './land-logic.ts';

/** The repo's first commit: where the tickets live. */
export const ROOT = 'f25f5442894f17b00da2760f317c0236299a8ce8';
export const PREFIX = 'land-queue/';
export const BEAT = 60_000;
export const DEAD = 5 * 60_000;
/**
 * A dev/land that comes back this soon after its last beat (Bash's 2 h limit killed it while it
 * waited, or it parked: land-logic.ts PARK) takes its old ticket's place: same `who` (branch on host).
 *
 * Why restarts lost their place (KdZwodY8: the watch landing went back to 7th):
 * - the restart looked for its old ticket only among the rows of the last ~6 min (readRows' paging
 *   horizon: ~9 rows a minute with 8 tickets), so a ticket killed 10 min earlier wasn't found;
 * - MAX_HOLD counted from the old place's `since`, so a landing killed three times (6 h) dropped
 *   out of the queue: now it counts from this run's own arrival (`came=`);
 * - the restart ran the box's precheck (pnpm check + unit, minutes to half an hour behind the job queue)
 *   before taking its ticket, and came back 31 and 55 min after the last beat: a restart that can
 *   rejoin skips it now (the runners check all of it anyway), and dev/land parks by itself
 *   instead of being killed (land-logic.ts PARK), so the restart comes within a minute;
 * - a rejoin never goes ahead of the queue's current head (it may be checking already): it goes
 *   right behind it (and the gate fixes there) when its old place was further ahead.
 */
export const REJOIN = 30 * 60_000;

/**
 * How much longer than its parkAt a ticket waits while parking would throw work away (in a batch,
 * or second in line with the merge train's check ahead running): Bash's limit is 2 h.
 */
export const STAY = 15 * 60_000;
/** About how long one landing check holds the queue (the wait's ETA; ~13 min, DmdsSQ29). */
export const CHECK = 15 * 60_000;
/** While waiting, the position line comes again this often even when nothing changed. */
export const SHOW = 10 * 60_000;
/**
 * How big batches get (with today's red rate big batches are slower than single
 * checks). The one place to change it: raise MAX_BATCH to 3–4 once landing checks run mostly
 * green.
 * - MAX_BATCH: the most landings one batch takes (the head included); 1 = everyone alone, except
 * - TINY_PAIR: two tiny landings (`isTiny` in land-logic.ts: ≤ TINY_LINES changed lines, or
 *   tests and docs only) go together. Only tiny ones offer their commit then, and a tiny head
 *   takes one tiny ticket behind it.
 */
export const MAX_BATCH = 1;
export const TINY_PAIR = true;

/** How many joiners a head takes, and whether only tiny ones, by the settings above. */
export function batchRoom(
  headTiny: boolean,
  max = MAX_BATCH,
  pair = TINY_PAIR,
): { joiners: number; tinyOnly: boolean } {
  if (max > 1) return { joiners: max - 1, tinyOnly: false };
  return pair && headTiny ? { joiners: 1, tinyOnly: true } : { joiners: 0, tinyOnly: false };
}

/** Whether a ticket offers its commit to batches at all, by the same settings. */
export const offersToBatch = (tiny: boolean, max = MAX_BATCH, pair = TINY_PAIR) =>
  batchRoom(tiny, max, pair).joiners > 0;
export const BATCH_PREFIX = 'land-batch/';
/** How long a ticket stays, at most, without its landing finishing (a dev/land hung somewhere). */
export const MAX_HOLD = 6 * 3600_000;

/** A commit status row, as Gitea lists them. */
export interface Row {
  id: number;
  context: string;
  status: string;
  description: string;
  created_at: string;
}

export interface Ticket {
  context: string;
  /** When it first came (Gitea's clock, ms) */
  since: number;
  /** Its newest heartbeat (ms) */
  beat: number;
  /** Who: `<branch> on <host>` */
  who: string;
  /** The commit it offers to a batch (laylMXvU); none: it lands alone */
  batch?: string;
  /** A `dev/land --gate-fix` (aT1LO9WT): it took the place behind the head */
  gate?: true;
  /** A tiny landing (TINY_PAIR) */
  tiny?: true;
  /** The commit its runner check is on now (the merge train's base, land-train.ts; UWuoAdch) */
  checking?: string;
}

const SINCE = /^since=(\S+) /;
const BATCH = /^batch=([0-9a-f]{40}) /;
/** After batch=: the landing is tiny (TINY_PAIR); old land.ts copies show it as part of `who`. */
const TINY = /^tiny /;
/** After since= and batch=; old land.ts copies read it as part of `who` (only shown). */
const GATE = /^gate-fix(?:=(\S+))? /;
/** After gate-fix: the commit the head checks (UWuoAdch); old land.ts copies show it in `who`. */
const CHECKING = /^checking=([0-9a-f]{40}) /;
/**
 * After checking=: when this run came (KdZwodY8), on a ticket that took an older run's place: MAX_HOLD
 * counts from it, not from the old place's since=. Old land.ts copies show it in `who`.
 */
const CAME = /^came=(\S+) /;
/** After since= on a done (`success`) row: the commit it goes on to push to main (UWuoAdch). */
const PUSHING = /^pushing=([0-9a-f]{40}) /;
/** The done row of a ticket a re-run took over (LandTicket.take). */
const REPLACED = /^replaced by /;

/**
 * A ticket's description: when it came, the commit it offers to a batch, whether it's a gate fix,
 * who it is.
 */
export const describe = (
  since: string | null,
  who: string,
  batch?: string | null,
  /** A gate fix: when it came (MAX_HOLD counts from it), true before its first row */
  gate?: string | boolean | null,
  /** Tiny (TINY_PAIR); only with `batch` */
  tiny?: boolean,
  /** The commit its check is on now (UWuoAdch) */
  checking?: string | null,
  /** Done rows: the checked commit it pushes to main next (UWuoAdch) */
  pushing?: string | null,
  /** A rejoined ticket: when this run came (MAX_HOLD counts from it; KdZwodY8) */
  came?: string | null,
) =>
  `${since ? `since=${since} ` : ''}${pushing ? `pushing=${pushing} ` : ''}${batch ? `batch=${batch} ${tiny ? 'tiny ' : ''}` : ''}${gate ? `gate-fix${gate === true ? '' : `=${gate}`} ` : ''}${checking ? `checking=${checking} ` : ''}${came ? `came=${came} ` : ''}${who}`.slice(
    0,
    250,
  );

/**
 * The live tickets, oldest first: per context its newest row; live when that's `pending` and no
 * older than `dead` before `now` (Gitea's time), and it came less than MAX_HOLD ago.
 */
export function queue(rows: Row[], now: number, dead = DEAD): Ticket[] {
  const latest = new Map<string, Row>();
  const first = new Map<string, number>();
  for (const r of rows) {
    if (!r.context.startsWith(PREFIX)) continue;
    const t = Date.parse(r.created_at);
    const l = latest.get(r.context);
    if (!l || r.id > l.id) latest.set(r.context, r);
    first.set(r.context, Math.min(first.get(r.context) ?? t, t));
  }
  const out: Ticket[] = [];
  for (const [context, r] of latest) {
    if (r.status !== 'pending') continue;
    const beat = Date.parse(r.created_at);
    if (now - beat > dead) continue;
    const m = SINCE.exec(r.description);
    const since = (m && Date.parse(m[1]!)) || first.get(context)!;
    const rest = r.description.replace(SINCE, '');
    const b = BATCH.exec(rest);
    const afterBatch = rest.replace(BATCH, '');
    const tiny = !!b && TINY.test(afterBatch);
    const who = tiny ? afterBatch.replace(TINY, '') : afterBatch;
    const g = GATE.exec(who);
    const gate = !!g;
    const afterGate = who.replace(GATE, '');
    const c = CHECKING.exec(afterGate);
    const afterChecking = afterGate.replace(CHECKING, '');
    if (now - held(since, g?.[1], CAME.exec(afterChecking)?.[1]) > MAX_HOLD) continue;
    out.push({
      context,
      since,
      beat,
      who: afterChecking.replace(CAME, ''),
      ...(c ? { checking: c[1]! } : {}),
      ...(b ? { batch: b[1]! } : {}),
      ...(tiny ? { tiny: true as const } : {}),
      ...(gate ? { gate: true as const } : {}),
    });
  }
  return out.sort((a, b) => a.since - b.since || a.context.localeCompare(b.context));
}

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

/** Since when a ticket holds the queue, for MAX_HOLD: this run's arrival, not its place's. */
const held = (since: number, gate?: string, came?: string) =>
  (came && Date.parse(came)) || (gate && Date.parse(gate)) || since;

/** A description after since= and batch= (and `tiny`, which only comes with batch=). */
const after = (d: string) => {
  const rest = d.replace(SINCE, '');
  return BATCH.test(rest) ? rest.replace(BATCH, '').replace(TINY, '') : rest;
};

/**
 * What a ticket said last about pushing (UWuoAdch): null while its newest row is `pending` (or
 * there's none, or a re-run of it took its place), else the commit its done row says it pushes next ('' for none: its check was red,
 * or it stopped).
 */
export function pushingOf(rows: Row[], context: string): string | null {
  let r: Row | undefined;
  for (const x of rows) if (x.context === context && (!r || x.id > r.id)) r = x;
  // Replaced by its own re-run (rejoin): it's still in line, under another context.
  if (!r || r.status === 'pending' || REPLACED.test(r.description)) return null;
  return PUSHING.exec(r.description.replace(SINCE, ''))?.[1] ?? '';
}

/**
 * An earlier ticket of the same landing whose place a new ticket `me` takes: same `who`, its
 * newest row still `pending` (it never left: killed), beaten within REJOIN before `now`. The
 * oldest such, or null.
 */
export function rejoin(
  rows: Row[],
  who: string,
  me: string,
  now: number,
): { context: string; since: number } | null {
  const latest = new Map<string, Row>();
  const first = new Map<string, number>();
  for (const r of rows) {
    if (!r.context.startsWith(PREFIX) || r.context === me) continue;
    const t = Date.parse(r.created_at);
    const l = latest.get(r.context);
    if (!l || r.id > l.id) latest.set(r.context, r);
    first.set(r.context, Math.min(first.get(r.context) ?? t, t));
  }
  let best: { context: string; since: number } | null = null;
  for (const [context, r] of latest) {
    const g = GATE.exec(after(r.description));
    const rest = after(r.description).replace(GATE, '').replace(CHECKING, '');
    const came = CAME.exec(rest)?.[1];
    if (r.status !== 'pending' || rest.replace(CAME, '') !== who) continue;
    if (now - Date.parse(r.created_at) > REJOIN) continue;
    const m = SINCE.exec(r.description);
    const since = (m && Date.parse(m[1]!)) || first.get(context)!;
    if (now - held(since, g?.[1], came) > MAX_HOLD) continue;
    if (!best || since < best.since) best = { context, since };
  }
  return best;
}

/**
 * The place (`since`, ms) a re-run `me` takes for its killed run's ticket `old` (rejoin): the old
 * one, unless that's ahead of the queue's head now (the old ticket went DEAD and the next one took
 * the turn: it may be checking already, and two checks at once are what the queue is for): then
 * right behind the head and the gate fixes behind it (KdZwodY8).
 */
export function rejoinSince(
  rows: Row[],
  me: string,
  old: { context: string; since: number },
  now: number,
): number {
  const q = queue(rows, now).filter((t) => t.context !== me);
  if (!q.length || q[0]!.context === old.context) return old.since;
  let i = 0;
  while (i + 1 < q.length && q[i + 1]!.gate && q[i + 1]!.context !== old.context) i++;
  return Math.max(old.since, q[i]!.since + 1);
}

/** A ticket's `who`: `<branch> on <host>` (the box's name: AGENTBOX_PEER_NAME, else `hub`). */
export const whoOf = (branch: string, host = process.env.AGENTBOX_PEER_NAME || 'hub') =>
  `${branch} on ${host}`;

/**
 * Whether a dev/land of `who` starting now would take an earlier run's place (rejoin): then it
 * skips the box's precheck and takes its ticket at once (KdZwodY8: restarts that ran it first came
 * back 31 and 55 min after their last beat, too late). "Now" is the later of Gitea's newest row and
 * our clock, as in landFirst (nobody of ours just posted). Never throws (false).
 */
export async function canRejoin(
  gitea: Pick<Gitea, 'get'>,
  who: string,
  now: () => number = Date.now,
): Promise<boolean> {
  try {
    const rows = await readRows(gitea, REJOIN + BEAT);
    return rejoin(rows, who, '', Math.max(serverNow(rows), now())) !== null;
  } catch {
    return false;
  }
}

/**
 * Where a gate fix `me` goes (aT1LO9WT): the `since` (ms) that puts it right behind the queue's
 * head and the gate fixes already behind it: 1 ms after the last of them, so the head's running
 * check goes on and every other ticket comes after. null: nobody ahead to jump (the queue is
 * empty but for us, or we're second already).
 */
export function gateSince(rows: Row[], me: string, now: number): number | null {
  const q = queue(rows, now).filter((t) => t.context !== me);
  if (!q.length) return null;
  let i = 0;
  while (i + 1 < q.length && q[i + 1]!.gate) i++;
  if (i + 1 >= q.length) return null;
  const mine = queue(rows, now).find((t) => t.context === me);
  const since = q[i]!.since + 1;
  return mine && mine.since <= since ? null : since;
}

/** The waiting line: position, who's ahead, an ETA (CHECK per landing ahead). */
export function waitLine(ahead: Ticket[], now: number, batch: boolean): string {
  const line = ahead
    .map((t) => `${t.who} (${Math.round((now - t.since) / 60_000)} min)`)
    .join(', ');
  const eta = (ahead.length * CHECK) / 60_000;
  return `land queue: position ${ahead.length + 1}, waiting for ${ahead.length} landing(s) ahead: ${line || '…'}; ETA ~${eta} min${batch ? ' (less if a batch takes us)' : ''}`;
}

/** Whether `me` goes now, and who's ahead of it. A ticket not seen yet goes last. */
export function turn(rows: Row[], me: string, now: number): { go: boolean; ahead: Ticket[] } {
  const q = queue(rows, now);
  const i = q.findIndex((t) => t.context === me);
  const ahead = i < 0 ? q : q.slice(0, i);
  return { go: i === 0, ahead };
}

/**
 * The recent rows on ROOT (newest first, pages until they're older than `horizon` before the
 * newest: DEAD + BEAT for the live queue, REJOIN + BEAT to find a killed run's ticket).
 */
export async function readRows(gitea: Pick<Gitea, 'get'>, horizon = DEAD + BEAT): Promise<Row[]> {
  const out: Row[] = [];
  for (let page = 1; page <= 20; page++) {
    const rows = await gitea.get<Row[]>(
      `/statuses/${ROOT}?sort=recentupdate&limit=50&page=${page}`,
    );
    out.push(...rows);
    if (rows.length < 50) break;
    const oldest = Date.parse(rows[rows.length - 1]!.created_at);
    if (serverNow(out) - oldest > horizon) break;
  }
  return out;
}

/** A ticket's id: its context without the prefix (its batch status is `land-batch/<id>`). */
export const idOf = (context: string) => context.slice(PREFIX.length);

/** What a batch's head last told a member (its `land-batch/<id>` status). */
export type BatchWord = { id: number } & (
  | { state: 'pending'; by: string; who: string }
  | { state: 'landed'; main: string; by: string; note: string }
  | { state: 'alone'; why: string }
  /** Out of this batch through no fault of its own (its head broke it): may batch again */
  | { state: 'free'; why: string }
);

const BY = /^by=(\S+) /;
const LANDED = /^landed=([0-9a-f]{40}) by=(\S+) ?/;
/** A `failure` word that frees the member (BZMQnkB9); old land.ts copies read it as "alone". */
const FREE = /^free: /;

/** The newest word for ticket `me` (its context) among `rows`, or null. */
export function batchWord(rows: Row[], me: string): BatchWord | null {
  const ctx = BATCH_PREFIX + idOf(me);
  let r: Row | undefined;
  for (const x of rows) if (x.context === ctx && (!r || x.id > r.id)) r = x;
  if (!r) return null;
  if (r.status === 'pending') {
    const m = BY.exec(r.description);
    return { id: r.id, state: 'pending', by: m?.[1] ?? '', who: r.description.replace(BY, '') };
  }
  const m = r.status === 'success' && LANDED.exec(r.description);
  if (m)
    return {
      id: r.id,
      state: 'landed',
      main: m[1]!,
      by: m[2]!,
      note: r.description.replace(LANDED, ''),
    };
  if (FREE.test(r.description))
    return { id: r.id, state: 'free', why: r.description.replace(FREE, '') };
  return { id: r.id, state: 'alone', why: r.description };
}

/**
 * The tickets behind `me` that offer their commit to a batch, in queue order, at most `max` (only
 * tiny ones with `tinyOnly`: old land.ts copies offer whatever their size).
 */
export function joiners(
  rows: Row[],
  me: string,
  now: number,
  max = MAX_BATCH - 1,
  tinyOnly = false,
): Ticket[] {
  const q = queue(rows, now);
  const i = q.findIndex((t) => t.context === me);
  const rest = q.slice(i + 1);
  // Nobody from behind a gate fix (aT1LO9WT): it goes first.
  const g = rest.findIndex((t) => t.gate);
  return (g < 0 ? rest : rest.slice(0, g))
    .filter((t) => t.batch && (!tinyOnly || t.tiny))
    .slice(0, max);
}

/**
 * dev/remote-check's wait (laylMXvU, "landing checks first"): while the land queue has a live
 * ticket a landing's check is on the runners (or about to be), so ad-hoc dispatches wait for the
 * queue to empty, at most `max`. "Now" is the later of Gitea's newest row and our clock (nobody
 * of ours just posted, so the newest row can be old). Returns how long it waited (ms).
 */
export async function landFirst(
  gitea: Pick<Gitea, 'get'>,
  o: {
    log?: (line: string) => void;
    sleep?: (ms: number) => Promise<unknown>;
    now?: () => number;
    max?: number;
    poll?: number;
    /** Asked each round: a reason to stop waiting now ('' to go on waiting) */
    stop?: () => Promise<string>;
  } = {},
): Promise<number> {
  const log = o.log ?? ((l) => console.log(l));
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = o.now ?? Date.now;
  const max = o.max ?? 3 * 3600_000;
  const poll = o.poll ?? 30_000;
  const t0 = now();
  let shown = '';
  let shownAt = 0;
  for (;;) {
    const rows = await readRows(gitea);
    const q = queue(rows, Math.max(serverNow(rows), now()));
    if (!q.length) {
      if (shown) log(`land queue empty after ${Math.round((now() - t0) / 60_000)} min: going on`);
      return now() - t0;
    }
    if (now() - t0 >= max) {
      log(`landings still checking after ${Math.round(max / 60_000)} min: going on anyway`);
      return now() - t0;
    }
    const why = o.stop ? await o.stop().catch(() => '') : '';
    if (why) {
      log(`${why}: not waiting for the land queue any longer`);
      return now() - t0;
    }
    const names = q.map((t) => t.who).join(', ');
    // Again every SHOW when nothing changed: waiting, not stuck.
    if (names !== shown || now() - shownAt >= SHOW) {
      log(
        `waiting for ${q.length} landing(s) to check first (land queue, ${Math.round((now() - t0) / 60_000)} min so far): ${names}`,
      );
      shown = names;
      shownAt = now();
    }
    await sleep(poll);
  }
}

/**
 * The longest main's run waits for landings before it goes anyway (so it can't starve). 30 min
 * (was an hour): about two landing checks; an hour of it held releases back.
 */
export const YIELD_MAX = 30 * 60_000;
/** How often the waiting run reads the queue (tickets beat every BEAT). */
export const YIELD_POLL = 30_000;
/**
 * The runners a waiting job may hold a slot on: the fastest runner (`desktop`) has 4. The
 * one-slot `large` runner and the small runner have one each: a job waiting there would hold the
 * very slot the landing's check (the one-slot `large` runner) or CI's small jobs need, and on one slot a main run can't
 * run beside a landing anyway. An unknown runner (no name) waits.
 */
export const YIELD_ON = ['desktop'];

/**
 * The runner a job of this run is on: `runner_name` of the in-progress job named `job` in run
 * `runId`, from Gitea's jobs API. Gitea leaves `${{ runner.name }}` empty (every plan job's log
 * read `RUNNER: `), so yieldToLandings never knew a one-slot runner and plan/needed held
 * the one-slot runners' only slot up to 30 min, ~24 runner-hours in a week.
 * '' when it can't tell (no run id, the API fails, no or several such jobs): the job waits then.
 */
export async function ownRunner(
  gitea: Pick<Gitea, 'get'>,
  runId: string | undefined,
  job: string,
): Promise<string> {
  if (!runId) return '';
  try {
    const r = await gitea.get<{
      jobs: { name: string; status: string; runner_name?: string }[] | null;
    }>(`/actions/runs/${runId}/jobs`);
    const mine = (r.jobs ?? []).filter((j) => j.name === job && j.status === 'in_progress');
    return mine.length === 1 ? (mine[0]!.runner_name ?? '') : '';
  } catch {
    return '';
  }
}

export interface Yielded {
  /** How long it waited (ms) */
  waited: number;
  /** It waited the whole YIELD_MAX: the run goes now even when main moved on meanwhile */
  late: boolean;
}

/**
 * Waits while the land queue has live tickets (`landFirst`), at most `max` (YIELD_MAX), unless
 * the job runs on a one-slot runner (YIELD_ON). Never throws: a queue it can't read doesn't hold
 * main's runs (it goes on, as if empty).
 */
export async function yieldToLandings(
  gitea: Pick<Gitea, 'get'>,
  o: {
    log?: (line: string) => void;
    sleep?: (ms: number) => Promise<unknown>;
    now?: () => number;
    max?: number;
    poll?: number;
    /** The runner this job runs on (`runner.name`) */
    runner?: string;
    /**
     * The release runs queued or running ('' for none): a release ends the wait at once. While it
     * runs, landings sit in the queue (the freeze), and a push-time motion run waiting meanwhile
     * would hold the `motion` concurrency group and the push's run the release's visual gate waits
     * for (visual.yaml); e2e-main stands down for a release anyway when it decides again.
     */
    release?: () => Promise<string>;
  } = {},
): Promise<Yielded> {
  const log = o.log ?? ((l) => console.log(l));
  const now = o.now ?? Date.now;
  const max = o.max ?? YIELD_MAX;
  if (o.runner && !YIELD_ON.includes(o.runner)) {
    log(`(on ${o.runner}, a one-slot runner: not holding it for the land queue)`);
    return { waited: 0, late: false };
  }
  const t0 = now();
  try {
    const release = o.release;
    const waited = await landFirst(gitea, {
      ...o,
      log,
      now,
      max,
      poll: o.poll ?? YIELD_POLL,
      stop:
        release &&
        (async () => {
          const r = await release();
          return r ? `a release runs (${r})` : '';
        }),
    });
    return { waited, late: waited >= max };
  } catch (e) {
    log(
      `(land queue: couldn't read it, not waiting for it: ${e instanceof Error ? e.message : String(e)})`,
    );
    return { waited: now() - t0, late: false };
  }
}

/**
 * A main run's decision around the wait (LQyield): `decide(false)`; when it would run, wait for the
 * landings (`wait`, yieldToLandings), and after a wait `decide` again, so what changed meanwhile
 * counts (main moved on, a release came, a result came). `late` (it waited the whole YIELD_MAX):
 * main having moved on doesn't send it home then, or a steady stream of landings would keep
 * pushing past every run and main's suite would never run.
 */
export async function afterLandings<D extends { run: boolean | null }>(
  decide: (late: boolean) => Promise<D>,
  wait: () => Promise<Yielded>,
): Promise<D> {
  const d = await decide(false);
  if (!d.run) return d;
  const y = await wait();
  return y.waited > 0 ? decide(y.late) : d;
}

/** What wait() ends with: our turn, a batch landed our commit, or time to park (PARK). */
export type Waited =
  | { go: true }
  | { go: false; landed: string; by: string; note: string }
  | { go: false; park: string };

/** Gitea's time: the newest row's (our own beat was just posted). */
export const serverNow = (rows: Row[]) =>
  Math.max(0, ...rows.map((r) => Date.parse(r.created_at) || 0));

/** A ticket in the queue: take(), wait() for its turn, keep beating, done(). */
export class LandTicket {
  readonly context: string;
  private since: string | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private gitea: Pick<Gitea, 'get' | 'write'>;
  private who: string;
  private log: (line: string) => void;
  private sleep: (ms: number) => Promise<unknown>;
  /** The commit offered to batches; null once told to land alone (or never offered). */
  private offer: string | null;
  /** The newest batch word seen (rows page out, so it's kept). */
  private word: BatchWord | null = null;
  /** A gate fix (aT1LO9WT): goes behind the head, never batches */
  private gate: boolean;
  /** When this ticket first came (its own first row), for a gate fix's MAX_HOLD */
  private came: string | null = null;
  /** A tiny landing (TINY_PAIR): it may pair with another tiny one */
  private tiny: boolean;
  /** The commit our runner check is on now (UWuoAdch: the next one checks on top of it) */
  private check: string | null = null;
  /** The killed runs' tickets whose place we took: their batch words are ours (KdZwodY8) */
  private was: string[] = [];
  /** Local time (ms) from which wait() parks instead of waiting on (land-logic.ts PARK); none: never */
  private parkAt: number | undefined;
  private now: () => number;
  /** Whether a check of ours runs ahead (the merge train): parking would stop it (STAY) */
  stay: () => boolean = () => false;

  constructor(
    gitea: Pick<Gitea, 'get' | 'write'>,
    o: {
      sha: string;
      branch: string;
      log?: (line: string) => void;
      sleep?: (ms: number) => Promise<unknown>;
      host?: string;
      /** Offer the commit to a batch led by an earlier ticket (laylMXvU) */
      batch?: boolean;
      /** A fix for a red main or gate (aT1LO9WT): jumps the line, never batches */
      gate?: boolean;
      /** Tiny (land-logic.ts isTiny): with MAX_BATCH 1 only tiny landings batch, in pairs */
      tiny?: boolean;
      /** Tests only: the batch settings instead of MAX_BATCH and TINY_PAIR */
      maxBatch?: number;
      tinyPair?: boolean;
      /** Local time (ms) from which wait() parks while it's not our turn yet (PARK) */
      parkAt?: number;
      /** The local clock (tests) */
      now?: () => number;
    },
  ) {
    this.gitea = gitea;
    this.context = `${PREFIX}${o.sha.slice(0, 12)}-${hostname().slice(0, 12)}-${process.pid}`;
    this.who = whoOf(o.branch, o.host);
    this.parkAt = o.parkAt;
    this.now = o.now ?? Date.now;
    this.log = o.log ?? ((l) => console.log(l));
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.gate = !!o.gate;
    this.tiny = !!o.tiny;
    this.maxBatch = o.maxBatch ?? MAX_BATCH;
    this.tinyPair = o.tinyPair ?? TINY_PAIR;
    this.offer =
      o.batch && !o.gate && offersToBatch(this.tiny, this.maxBatch, this.tinyPair) ? o.sha : null;
  }

  private maxBatch: number;
  private tinyPair: boolean;

  /** Whether it still takes part in batches (leading or joining). */
  get batches() {
    return this.offer !== null;
  }

  /** Whether a batch led by an earlier ticket has us in it (its newest word to us is `pending`). */
  get inBatch() {
    return this.word?.state === 'pending';
  }

  /**
   * Says which commit our runner check is on (null: none now), so the next in line can check on
   * top of it (the merge train, land-train.ts). Never throws.
   */
  async checking(sha: string | null) {
    if (this.check === sha) return;
    this.check = sha;
    await this.post('pending').catch((e: unknown) =>
      this.log(
        `(land queue: couldn't say what we check: ${e instanceof Error ? e.message : String(e)})`,
      ),
    );
  }

  private async post(state: 'pending' | 'success', pushing?: string | null) {
    const r = await this.gitea.write<Partial<Row>>('POST', `/statuses/${ROOT}`, {
      state,
      context: this.context,
      description: describe(
        this.since,
        this.who,
        state === 'pending' ? this.offer : null,
        state === 'pending' && this.gate ? (this.came ?? true) : null,
        this.tiny,
        state === 'pending' ? this.check : null,
        state === 'success' ? pushing : null,
        state === 'pending' && this.was.length ? this.came : null,
      ),
    });
    if (!this.since && r.created_at) this.since = r.created_at;
    if (!this.came && r.created_at) this.came = r.created_at;
  }

  /** The recent rows (newest first, pages until they're older than DEAD before the newest). */
  rows(): Promise<Row[]> {
    return readRows(this.gitea);
  }

  /** Joins the queue and beats until done(). */
  async take() {
    await this.post('pending');
    // Back after Bash's 2 h limit killed us in the queue, or after we parked: our old place (and
    // the old ticket goes). Rows back to REJOIN: the old ticket's last beat can be that old.
    try {
      const rows = await readRows(this.gitea, REJOIN + BEAT);
      const now = serverNow(rows);
      const old = rejoin(rows, this.who, this.context, now);
      if (old) {
        const since = rejoinSince(rows, this.context, old, now);
        this.since = new Date(since).toISOString();
        this.was.push(old.context);
        await this.post('pending');
        await this.gitea.write('POST', `/statuses/${ROOT}`, {
          state: 'success',
          context: old.context,
          description: `replaced by ${idOf(this.context)}`,
        });
        this.log(
          since === old.since
            ? `land queue: back in our old place (a dev/land of ${this.who} waiting since ${iso(old.since)})`
            : `land queue: back, right behind the landing that checks now (our old place, since ${iso(old.since)}, was ahead of it)`,
        );
      }
    } catch (e) {
      this.log(
        `(land queue: couldn't look for our old place: ${e instanceof Error ? e.message : String(e)})`,
      );
    }
    if (this.gate)
      await this.jump().catch((e: unknown) =>
        this.log(
          `(land queue: couldn't take a gate fix's place, waiting in line: ${e instanceof Error ? e.message : String(e)})`,
        ),
      );
    this.timer = setInterval(() => {
      this.post('pending').catch((e: unknown) =>
        this.log(`(land queue: heartbeat failed: ${e instanceof Error ? e.message : String(e)})`),
      );
    }, BEAT);
    this.timer.unref?.();
  }

  /** A gate fix's place: right behind the head (gateSince). */
  private async jump() {
    const rows = await this.rows();
    const since = gateSince(rows, this.context, serverNow(rows));
    if (since === null) return;
    this.since = new Date(since).toISOString();
    await this.post('pending');
    const after = await this.rows();
    const q = queue(after, serverNow(after));
    const i = q.findIndex((t) => t.context === this.context);
    const ahead = i < 0 ? [] : q.slice(0, i);
    this.log(
      `land queue: a gate fix, position ${i + 1}, behind ${ahead.map((t) => t.who).join(', ') || 'nobody'} (the check that runs goes on)`,
    );
  }

  /**
   * Waits until this ticket is the queue's first, printing who's ahead when that changes, or until
   * a batch landed its commit.
   */
  async wait(poll = 30_000): Promise<Waited> {
    let shown = '';
    let shownAt = 0;
    for (;;) {
      const rows = await this.rows();
      // A batch may have taken the run whose place we took (its ticket): its word is ours.
      const w = [this.context, ...this.was]
        .map((c) => batchWord(rows, c))
        .reduce<BatchWord | null>((a, b) => (b && (!a || b.id > a.id) ? b : a), null);
      if (w && (!this.word || w.id > this.word.id)) {
        this.word = w;
        if (w.state === 'landed') return { go: false, landed: w.main, by: w.by, note: w.note };
        if (w.state === 'pending') this.log(`land queue: in the batch of ${w.who}`);
        else if (w.state === 'free')
          this.log(`land queue: out of the batch, still offering to the next one (${w.why})`);
        else {
          this.log(`land queue: out of the batch, landing alone (${w.why})`);
          await this.alone();
        }
      }
      const { go, ahead } = turn(rows, this.context, serverNow(rows));
      if (go) {
        if (this.word?.state === 'pending') {
          this.log("land queue: the batch's head left without a word; landing alone");
          await this.alone();
        }
        if (shown) this.log('land queue: our turn');
        return { go: true };
      }
      const now = serverNow(rows);
      // Bash's 2 h limit would kill us before our turn: park, the restart takes this place back.
      const t = this.now();
      const busy = this.inBatch || (ahead.length === 1 && this.stay());
      if (this.parkAt !== undefined && t >= this.parkAt && (!busy || t >= this.parkAt + STAY)) {
        this.log(waitLine(ahead, now, this.batches));
        return { go: false, park: `position ${ahead.length + 1} in the land queue` };
      }
      const names = ahead.map((t) => t.context).join();
      // Again every SHOW when nothing changed: waiting, not stuck.
      if (names !== shown || now - shownAt >= SHOW) {
        this.log(waitLine(ahead, now, this.batches));
        shown = names;
        shownAt = now;
      }
      await this.sleep(poll);
    }
  }

  /**
   * Stops beating and leaves the ticket `pending` with a fresh row, so a dev/land of the same branch
   * started within REJOIN takes its place (PARK, KdZwodY8). Until then (DEAD) the ticket still
   * holds its place for the others too. Never throws.
   */
  async park() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.check = null;
    await this.post('pending').catch((e: unknown) =>
      this.log(
        `(land queue: couldn't post our last beat, a restart soon still keeps the place: ${e instanceof Error ? e.message : String(e)})`,
      ),
    );
  }

  /** Stops offering the commit to batches (keeps its place in the queue). */
  async alone() {
    if (this.offer === null) return;
    this.offer = null;
    await this.post('pending');
  }

  /** The tickets that could join our batch now (call when it's our turn). */
  async joiners(): Promise<Ticket[]> {
    if (!this.batches) return [];
    const room = batchRoom(this.tiny, this.maxBatch, this.tinyPair);
    if (!room.joiners) return [];
    const rows = await this.rows();
    return joiners(rows, this.context, serverNow(rows), room.joiners, room.tinyOnly);
  }

  private async tell(t: Ticket, state: 'pending' | 'success' | 'failure', description: string) {
    await this.gitea.write('POST', `/statuses/${ROOT}`, {
      state,
      context: BATCH_PREFIX + idOf(t.context),
      description: description.slice(0, 250),
    });
  }

  /** Tells `members` they're in our batch (they keep waiting, behind us). */
  async lead(members: Ticket[]) {
    for (const t of members) await this.tell(t, 'pending', `by=${idOf(this.context)} ${this.who}`);
  }

  /** Tells `members` the batch put their commits on main at `main`. Never throws. */
  async landed(members: Ticket[], main: string, note: string) {
    for (const t of members)
      await this.tell(t, 'success', `landed=${main} by=${idOf(this.context)} ${note}`).catch(
        (e: unknown) =>
          this.log(
            `(land queue: couldn't tell ${t.who} it landed; it lands alone, finding its commit on main: ${e instanceof Error ? e.message : String(e)})`,
          ),
      );
  }

  /** Tells `members` to land alone (they keep their places). Never throws. */
  async dismiss(members: Ticket[], why: string) {
    for (const t of members)
      await this.tell(t, 'failure', why).catch((e: unknown) =>
        this.log(
          `(land queue: couldn't tell ${t.who} to land alone; it does once we're gone: ${e instanceof Error ? e.message : String(e)})`,
        ),
      );
  }

  /**
   * Tells `members` they're out of our batch through no fault of theirs (our commits broke it,
   * BZMQnkB9): they keep their places and keep offering, so the next one leads a batch of the
   * rest. Old land.ts copies read it as "land alone". Never throws.
   */
  async free(members: Ticket[], why: string) {
    for (const t of members)
      await this.tell(t, 'failure', `free: ${why}`).catch((e: unknown) =>
        this.log(
          `(land queue: couldn't tell ${t.who} it's free; it lands alone once we're gone: ${e instanceof Error ? e.message : String(e)})`,
        ),
      );
  }

  /**
   * Leaves the queue (the next one goes). `pushing`: our check was green on that commit and we push
   * it to main next (the merge train's follower waits for it on main). Never throws.
   */
  async done(pushing?: string) {
    clearInterval(this.timer);
    this.timer = undefined;
    this.check = null;
    await this.post('success', pushing).catch((e: unknown) =>
      this.log(
        `(land queue: couldn't leave, the ticket drops out after ${DEAD / 60_000} min: ${e instanceof Error ? e.message : String(e)})`,
      ),
    );
  }
}

/** How a turn in the queue ended (takeTurn). `note`: a line for dev/land's summary. */
export type Turn =
  /** A batch led by an earlier ticket put our commit on main */
  | { kind: 'landed'; main: string; by: string; note: string }
  /**
   * Our stack (ours + `members`) is green: push `sha` to main, then ticket.landed(members). With
   * a `note` it was green only after the red batch's bisect (BZMQnkB9).
   */
  | { kind: 'batch'; sha: string; members: Ticket[]; note?: string }
  /** Check our own commit, as before batches */
  | { kind: 'alone'; note?: string }
  /** Our commits broke the batch (its bisect, BZMQnkB9): dev/land stops red with `why` */
  | { kind: 'red'; why: string }
  /** Ran too long before its turn (PARK): ticket.park(), dev/land ends `LAND WAITING` */
  | { kind: 'park'; where: string };

/** A stack: its commit, its prefixes, who's in it. */
export interface Stack {
  /** The whole stack's commit */
  sha: string;
  /** main's commit it's on */
  base: string;
  /** The commit after ours, after the first member in `in`, …: the last is `sha` (BZMQnkB9) */
  prefixes: string[];
  in: Ticket[];
  /** Members whose commits don't apply on it */
  out: Ticket[];
}

/** The batch's check: green, or red with what was red (null: an error, a timeout, no results). */
export type BatchCheck = { green: true } | { green: false; why: string; red: RedParts | null };

/** What takeTurn needs from dev/land: the stack, its check, and a probe for a red one's bisect. */
export interface Batcher {
  /**
   * Our commits on origin/main with the members' behind them (queue order); members whose commits
   * don't apply go to `out`. null when ours don't apply (then no batch).
   */
  stack(members: Ticket[]): Promise<Stack | null>;
  /** The runner check of the stack, one dispatch (throws: couldn't run). */
  check(sha: string, members: Ticket[]): Promise<BatchCheck>;
  /** One dev/remote-check dispatch of `args` on `sha` (BZMQnkB9; throws: couldn't run). */
  probe(sha: string, args: string[]): Promise<Remote>;
}

/**
 * A taken ticket's turn (laylMXvU): waits; landed by a batch → done; our turn → lead a batch of the
 * offering tickets behind us when there are any. A red batch bisects its red parts over the stack's
 * prefixes (BZMQnkB9, land-bisect.ts): a member that broke it lands alone and the rest land as a
 * batch without it (once its red parts are green on that stack); our own commits broke it → we
 * stop red and the members go back to the queue free to batch again; flaky or main's own → the
 * batch is green. When the bisect can't tell, or the stack without the culprit is red again,
 * everyone in it (us too) lands alone, in queue order, as before.
 */
export async function takeTurn(
  ticket: LandTicket,
  batcher: Batcher,
  log: (line: string) => void = (l) => console.log(l),
): Promise<Turn> {
  const w = await ticket.wait();
  if (!w.go)
    return 'park' in w
      ? { kind: 'park', where: w.park }
      : { kind: 'landed', main: w.landed, by: w.by, note: w.note };
  const members = await ticket.joiners().catch((e: unknown) => {
    log(`(land queue: couldn't read who waits: ${e instanceof Error ? e.message : String(e)})`);
    return [];
  });
  if (!members.length) return { kind: 'alone' };
  const s = await batcher.stack(members).catch((e: unknown) => {
    log(`(couldn't stack the batch: ${e instanceof Error ? e.message : String(e)})`);
    return null;
  });
  if (!s) return { kind: 'alone' };
  if (s.out.length) {
    log(
      `not in the batch (their commits don't apply on the stack): ${s.out.map((t) => t.who).join(', ')}`,
    );
    await ticket.dismiss(s.out, "its commits conflict with the batch's stack");
  }
  if (!s.in.length) return { kind: 'alone' };
  log(`land queue: batch of ${s.in.length + 1}: ours, ${s.in.map((t) => t.who).join(', ')}`);
  await ticket.lead(s.in);
  let c: BatchCheck;
  try {
    c = await batcher.check(s.sha, s.in);
  } catch (e) {
    await ticket.dismiss(s.in, "the batch's check couldn't run");
    throw e;
  }
  if (c.green) return { kind: 'batch', sha: s.sha, members: s.in };
  const names = s.in.map((t) => t.who);
  const alone = async (why: string, members = s.in): Promise<Turn> => {
    log(`the batch is red (${why}): everyone in it lands alone, in queue order`);
    await ticket.dismiss(members, "the batch's check was red");
    await ticket.alone();
    return {
      kind: 'alone',
      note: `the batch with ${names.join(', ')} was red (${c.why}); ${why}; each of us checked alone after`,
    };
  };
  if (!c.red) return alone('nothing to bisect: an error, a timeout or no results');
  // What lands as a batch: first the e2e a red check stopped (--fail-fast, 8uF9nDYe), on the
  // stack that lands: its tests never ran there.
  const unchecked = c.red.unchecked;
  const land = async (sha: string, members: Ticket[], note?: string): Promise<Turn> => {
    if (!unchecked) return { kind: 'batch', sha, members, ...(note ? { note } : {}) };
    let r: Remote | null = null;
    try {
      r = await batcher.probe(sha, [unchecked]);
    } catch (e) {
      log(`(the e2e probe couldn't run: ${e instanceof Error ? e.message : String(e)})`);
    }
    const green = r?.code === 0;
    log(
      `the e2e the red check stopped, on what lands: ${green ? 'green' : 'not green'}, ${r?.url || 'no run'}`,
    );
    if (green) return { kind: 'batch', sha, members, ...(note ? { note } : {}) };
    return alone(
      `the e2e the red check stopped wasn't green on what would land (${r?.url || 'no run'})`,
      members,
    );
  };
  log(`the batch is red: bisecting ${partsLine(c.red)} over its ${s.in.length + 1} prefixes`);
  const v = await bisect({
    prefixes: s.prefixes,
    base: s.base,
    names,
    parts: c.red,
    probe: (sha, args) => batcher.probe(sha, args),
    log,
  });
  if (v.kind === 'unknown') return alone(`the bisect couldn't tell: ${v.why}`);
  if (v.kind === 'flaky' || v.kind === 'main') {
    log(`bisect: ${v.note}; the batch is green${unchecked ? ' on its red parts' : ''}`);
    return land(s.sha, s.in, v.note);
  }
  if (v.kind === 'leader') {
    log(`bisect: ${v.why}; the others go back to the queue`);
    await ticket.free(s.in, `the batch's head broke it: ${partsLine(v.reds)}`);
    return { kind: 'red', why: v.why };
  }
  const bad = s.in[v.index]!;
  log(`bisect: ${bad.who} broke the batch; it lands alone, the rest without it`);
  await ticket.dismiss([bad], v.why);
  const rest = s.in.filter((t) => t !== bad);
  const note = `${bad.who} broke the batch and checks alone: ${v.why}`;
  // The last member: the stack before it is green on the red parts already.
  if (v.index === s.in.length - 1) return land(v.green, rest, note);
  const t = await batcher.stack(rest).catch((e: unknown) => {
    log(`(couldn't stack the batch again: ${e instanceof Error ? e.message : String(e)})`);
    return null;
  });
  if (!t) return alone(`${bad.who} broke it, but the rest couldn't be stacked again`, rest);
  if (t.out.length) {
    log(
      `not in the batch (their commits don't apply without ${bad.who}): ${t.out.map((m) => m.who).join(', ')}`,
    );
    await ticket.dismiss(t.out, `its commits don't apply on the batch's stack without ${bad.who}`);
  }
  let r: Remote | null = null;
  try {
    r = await batcher.probe(t.sha, partsArgs(v.parts));
  } catch (e) {
    log(`(the probe couldn't run: ${e instanceof Error ? e.message : String(e)})`);
  }
  const reds = r && redsOf(r, v.parts);
  const what = reds ? (partsLine(reds) ? 'red' : 'green') : "couldn't tell";
  log(
    `bisect: again without ${bad.who} (ours + ${t.in.map((m) => m.who).join(', ') || 'none'}): ${what}, ${r?.url || 'no run'}`,
  );
  if (reds && !partsLine(reds)) return land(t.sha, t.in, note);
  return alone(`${bad.who} broke it, and without it the stack was ${what} (${r?.url})`, t.in);
}
