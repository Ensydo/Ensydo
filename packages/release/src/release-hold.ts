/**
 * The release hold (RLhold: hold releases until the maintainer says so). While it's on,
 * ensydo-ship starts no release and deploys nothing (exit HELD), on any dev box: a worker
 * that finished a change, the loop's release train and a session releasing by hand all stop.
 *
 * Shared state like the land queue (src/land-queue.ts): commit statuses on the repo's first commit
 * (ROOT), context CONTEXT. The newest row wins: `pending` = held, `success` = lifted, its
 * description says by whom, since when and why. Gitea's combined status lists each context's
 * newest row (by id, so Gitea's order, not the boxes' clocks); read page by page, since the land
 * queue's tickets put many contexts on ROOT.
 *
 * Fails closed: when Gitea can't be read, the hold counts as on (a release is never urgent). An
 * older local file (localHold, written by hand) counts as a hold too, until `ensydo-ship resume`
 * removes it; `ensydo-ship hold <why>` shares it with every box.
 *
 * `--ignore-hold` goes past it, only with the maintainer's explicit OK for that release.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import type { Gitea } from './gitea.ts';
import { ROOT, type Row } from './land-queue.ts';
import { loopFile } from './loop-state.ts';
import { Exit } from './ship-logic.ts';

export const CONTEXT = 'release-hold';
/** ensydo-ship's exit while the hold is on (or can't be read). */
export const HELD = 8;
/**
 * The local hold file from before the shared hold, in the todo-loop supervisor's
 * state directory (src/loop-state.ts).
 */
export const localHold = () => loopFile('release-hold');
export const IGNORE = '--ignore-hold';
const PAGE = 50;
/** Pages of contexts read at most (20 000 contexts); more counts as unreadable. */
const MAX_PAGES = 400;

/** Who sets or lifts it: `<user>@<box>`. */
export const whoAmI = () =>
  `${userInfo().username}@${process.env.AGENTBOX_PEER_NAME || hostname()}`;

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

/** A row's description: since when, by whom, why. */
export const describeHold = (verb: 'held' | 'lifted', who: string, at: number, why: string) =>
  `${verb} since ${iso(at)} by ${who}${why ? `: ${why}` : ''}`.slice(0, 250);

/** The newest CONTEXT row among `rows` (by id), or null. */
export function newest(rows: Row[]): Row | null {
  let out: Row | null = null;
  for (const r of rows) if (r.context === CONTEXT && (!out || r.id > out.id)) out = r;
  return out;
}

/** The newest CONTEXT row on ROOT, or null; throws when Gitea can't be read. */
export async function readHold(gitea: Pick<Gitea, 'get'>): Promise<Row | null> {
  const rows: Row[] = [];
  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) throw new Error(`more than ${MAX_PAGES * PAGE} contexts on ${ROOT}`);
    const { statuses } = await gitea.get<{ statuses: Row[] | null }>(
      `/commits/${ROOT}/status?limit=${PAGE}&page=${page}`,
    );
    rows.push(...(statuses ?? []));
    if ((statuses?.length ?? 0) < PAGE) return newest(rows);
  }
}

export interface HoldDeps {
  gitea: Pick<Gitea, 'get' | 'write'>;
  /** The local hold file (default localHold()). */
  local?: string;
  log?: (line: string) => void;
  /** DRY: show, write nothing. */
  dry?: boolean;
  who?: string;
  now?: () => number;
}

/** What holds the release now: one line per hold (shared, local file, Gitea unreadable). */
export async function holds(d: Pick<HoldDeps, 'gitea' | 'local'>): Promise<string[]> {
  const out: string[] = [];
  const local = d.local ?? localHold();
  if (existsSync(local))
    out.push(
      `RELEASE HOLD (local hold file ${local}; run \`ensydo-ship hold <why>\` to share it): ${readFileSync(local, 'utf8').trim() || '(empty)'}`,
    );
  try {
    const row = await readHold(d.gitea);
    if (row?.status === 'pending')
      out.push(`RELEASE HOLD (shared, set ${row.created_at}): ${row.description}`);
  } catch (err) {
    out.push(
      `RELEASE HOLD unknown: can't read it from Gitea (${String(err).split('\n')[0]}), so not releasing (fails closed)`,
    );
  }
  return out;
}

/**
 * The hold check of every path that starts or continues a release (next, <commit>, deploy).
 * Nothing held: false. Held: throws Exit(HELD) with the holds and what to do (`then`: what is
 * left undone, e.g. a tagged release not deployed); with `ignore` it says so and goes on (false);
 * DRY says what a real run would do and returns true (ensydo-ship ends with HELD then).
 */
export async function gate(
  d: Pick<HoldDeps, 'gitea' | 'local' | 'log' | 'dry'> & { ignore?: boolean; then?: string },
): Promise<boolean> {
  const log = d.log ?? console.log;
  const lines = await holds(d);
  if (!lines.length) return false;
  if (d.ignore) {
    for (const l of lines) log(`IGNORING (${IGNORE}, the maintainer's explicit OK) ${l}`);
    return false;
  }
  const what = `not releasing (exit ${HELD})${d.then ? `; ${d.then}` : ''}. \`ensydo-ship resume\` lifts the hold once the maintainer says so; \`${IGNORE}\` only with their explicit OK.`;
  if (d.dry) {
    for (const l of lines) log(`DRY: ${l}`);
    log(`DRY: a real run stops here: ${what}`);
    return true;
  }
  throw new Exit(HELD, [...lines, `RELEASE HOLD: ${what}`].join('\n'));
}

/**
 * `ensydo-ship hold <why…>` sets the shared hold, `ensydo-ship hold` shows it (exit HELD while held
 * or unreadable, else 0), `ensydo-ship resume [<why…>]` lifts it and removes the local file.
 */
export async function holdCommand(argv: string[], d: HoldDeps): Promise<number> {
  const log = d.log ?? console.log;
  const local = d.local ?? localHold();
  const who = d.who ?? whoAmI();
  const now = (d.now ?? Date.now)();
  const [cmd, ...rest] = argv;
  const why = rest.join(' ').trim();
  const post = async (state: 'pending' | 'success', description: string) => {
    if (!d.dry)
      await d.gitea.write('POST', `/statuses/${ROOT}`, { state, context: CONTEXT, description });
    log(`${d.dry ? 'DRY: would set' : 'set'} ${CONTEXT} ${state}: ${description}`);
  };
  if (cmd === 'hold' && why) {
    await post('pending', describeHold('held', who, now, why));
    log(
      `RELEASE HOLD on for both boxes: ensydo-ship refuses releases until \`ensydo-ship resume\``,
    );
    return 0;
  }
  if (cmd === 'hold') {
    const lines = await holds({ gitea: d.gitea, local });
    if (!lines.length) {
      log('no release hold');
      return 0;
    }
    for (const l of lines) log(l);
    return HELD;
  }
  if (cmd === 'resume') {
    await post('success', describeHold('lifted', who, now, why));
    if (existsSync(local)) {
      if (d.dry) log(`DRY: would remove the local hold file ${local}`);
      else {
        rmSync(local);
        log(`removed the local hold file ${local}`);
      }
    }
    log('release hold lifted: ensydo-ship releases again');
    return 0;
  }
  throw new Exit(1, `not a hold command: ${cmd}`);
}

/** Whether ensydo-ship's arguments start or continue a release (next, <commit>, deploy). */
export const shipping = (argv: string[]) =>
  !['cli', 'main-red', 'hold', 'resume'].includes(argv[0] ?? 'next') && !argv[0]?.startsWith('-');
