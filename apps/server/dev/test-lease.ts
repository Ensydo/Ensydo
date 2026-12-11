/**
 * The lease on a TEST_INSTANCE (test-instance.ts), without side effects, so a config can take it
 * only when it starts servers. The first process of a run that imports this (the vitest or Playwright config, or
 * dev/e2e-server.ts started on its own) takes an exclusive lease on its instance: a `flock` on
 * `~/.cache/ensydo-test-instances/<n>.lock`, held until that process exits (GY6USuFI). A second
 * run on a leased n stops at once, naming the holder's PID and cwd, instead of dropping the
 * first run's database. `TEST_INSTANCE=auto` takes the first free n from 11 up (not 20–29,
 * dev/land's own) and prints it. The lease's holder passes it on to its children (Playwright and
 * vitest workers, the e2e server) through ENSYDO_TEST_LEASE, so they don't lease again.
 */
import { spawnSync } from 'node:child_process';
import { closeSync, ftruncateSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** First and last n that `auto` hands out; 20–29 are dev/land's (packages/release/src/land.ts). */
export const AUTO_FIRST = 11;
export const AUTO_LAST = 59;
const LAND = (n: number) => n >= 20 && n <= 29;

const lockDir = () =>
  process.env.ENSYDO_TEST_LOCK_DIR ?? join(homedir(), '.cache/ensydo-test-instances');

/** Holds the lock: kept open for the life of the process, closed by its exit. */
const held: number[] = [];

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Tries to lock `<n>.lock` without waiting. flock(1) locks the open file it's handed as fd 3,
 * which is this process's: the lock outlives the flock process and ends when this one exits.
 * Returns false when another process holds it; null when it can't lock here (no flock(1), or a
 * lock folder it can't write, as in some CI containers).
 */
function tryLock(n: number): boolean | null {
  const file = join(lockDir(), `${n}.lock`);
  let fd: number;
  try {
    mkdirSync(lockDir(), { recursive: true });
    fd = openSync(file, 'a+');
  } catch (e) {
    console.error(`TEST_INSTANCE ${n} not leased: ${(e as Error).message}`);
    return null;
  }
  const r = spawnSync('flock', ['--exclusive', '--nonblock', '--conflict-exit-code', '75', '3'], {
    stdio: ['ignore', 'ignore', 'pipe', fd],
  });
  if (r.status === 0) {
    ftruncateSync(fd, 0);
    writeSync(fd, `${process.pid}\n${process.cwd()}\n`, 0);
    held.push(fd);
    return true;
  }
  closeSync(fd);
  if (r.status === 75) return false;
  if (r.error && (r.error as NodeJS.ErrnoException).code === 'ENOENT') return null;
  throw new Error(`flock on ${file} failed: ${r.stderr?.toString().trim() || r.error}`);
}

function holder(n: number) {
  try {
    const [pid, cwd] = readFileSync(join(lockDir(), `${n}.lock`), 'utf8').split('\n');
    return `PID ${pid || '?'}, cwd ${cwd || '?'}`;
  } catch {
    return 'unknown holder';
  }
}

/** Whether an ancestor of this process (or this process, a second import) leases n already. */
function inherited(n: number) {
  const [ln, lpid] = (process.env.ENSYDO_TEST_LEASE ?? '').split(':').map(Number);
  if (!(ln === n && lpid !== undefined && lpid > 0 && alive(lpid))) return false;
  // A child (the e2e server, a worker) ends with its lease's holder: once that's gone (SIGKILL,
  // OOM) the lock is free and the next run may take n, which this one would be in the way of.
  if (lpid !== process.pid) {
    setInterval(() => {
      if (!alive(lpid)) {
        console.error(
          `TEST_INSTANCE ${n}: the run holding its lease (PID ${lpid}) is gone, stopping`,
        );
        process.exit(1);
      }
    }, 1000).unref();
  }
  return true;
}

function hand(n: number) {
  process.env.TEST_INSTANCE = String(n);
  process.env.ENSYDO_TEST_LEASE = `${n}:${process.pid}`;
  return n;
}

/**
 * The instance of this run, leased for it: TEST_INSTANCE (unset = 0) or, for `auto`, the first
 * free one. Throws when the instance is leased by another run. Sets TEST_INSTANCE to the number,
 * so the run's children and process.env readers see it.
 */
export function leaseTestInstance(): number {
  const raw = (process.env.TEST_INSTANCE ?? '').trim();
  const auto = raw === 'auto';
  const n = auto ? NaN : Number(raw || 0);
  if (!auto && !(Number.isInteger(n) && n >= 0)) {
    throw new Error(`TEST_INSTANCE=${raw}: a whole number ≥ 0, or auto`);
  }
  // Only reading the config, no tests (knip, packages/release/src/knip.ts): another run holding n
  // made the config throw, and knip took every server test for unused (ult3oach).
  if (process.env.ENSYDO_TEST_LEASE === 'none') return auto ? 0 : n;
  if (!auto && inherited(n)) return n;
  if (!auto) {
    const ok = tryLock(n);
    if (ok === false) {
      throw new Error(
        `TEST_INSTANCE=${n} is in use by another run (${holder(n)}). ` +
          `Use TEST_INSTANCE=auto, or another n.`,
      );
    }
    return hand(n); // ok === null: can't lock here, run unleased as before
  }
  for (let i = AUTO_FIRST; i <= AUTO_LAST; i++) {
    if (LAND(i)) continue;
    const ok = tryLock(i);
    if (ok === null) throw new Error('TEST_INSTANCE=auto needs flock(1) and a lock folder');
    if (ok) {
      console.error(`TEST_INSTANCE=auto → ${i}`);
      return hand(i);
    }
  }
  throw new Error(`TEST_INSTANCE=auto: all of ${AUTO_FIRST}–${AUTO_LAST} are in use`);
}
