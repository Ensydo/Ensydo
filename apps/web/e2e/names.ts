import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * `user` if no other process claimed the name in `dir` first, else a variant of it with a random
 * suffix (ruLJ3qIS). Making a directory claims a name: only one process can make it.
 */
export function claimName(dir: string, user: string): string {
  try {
    mkdirSync(join(dir, encodeURIComponent(user)));
    return user;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    return `${user}-${randomBytes(4).toString('hex')}`;
  }
}

/**
 * The directory where this run's workers claim names (claimName). They share their parent
 * process, the Playwright runner, so its PID names the run. Earlier runs' directories go after a
 * day: a run takes at most a couple of hours.
 */
export function runClaims(root = join(tmpdir(), 'ensydo-e2e-names'), run = String(process.ppid)) {
  const dir = join(root, run);
  mkdirSync(dir, { recursive: true });
  for (const old of readdirSync(root)) {
    if (old === run) continue;
    try {
      if (Date.now() - statSync(join(root, old)).mtimeMs > 86_400_000)
        rmSync(join(root, old), { recursive: true, force: true });
    } catch {
      // Another worker removed it first.
    }
  }
  return dir;
}
