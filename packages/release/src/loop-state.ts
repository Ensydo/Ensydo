/**
 * The files the todo-loop supervisor (the dev box's `todo-loop` skill) leaves for the release tools,
 * under ~/.local/state/todo-loop/: `release-freeze` while it releases (dev/land and
 * dev/remote-check wait for it to go) and an older hand-written `release-hold`
 * (src/release-hold.ts).
 *
 * The skill and its state directory kept the name `todo-loop` when the app became Ensydo. The rename pointed these tools at `ensydo-loop`, a directory nothing writes, so
 * for a day no landing waited for a freeze. Both names count, the real one first; every reader
 * goes through here (loop-state.test.ts checks that no other file names the path).
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** The state directory's names under ~/.local/state: the real one, then the rename's. */
export const LOOP_DIRS = ['todo-loop', 'ensydo-loop'] as const;

/** Where a state file may be, the real place first. */
export const loopFiles = (name: string, home = homedir()): string[] =>
  LOOP_DIRS.map((dir) => join(home, '.local/state', dir, name));

/** The copy of a state file that exists, else its real place. */
export function loopFile(name: string, home = homedir()): string {
  const files = loopFiles(name, home);
  return files.find((f) => existsSync(f)) ?? files[0]!;
}

/** The release freeze: what its file says ('' for an empty one), or null while there is none. */
export function releaseFreeze(home = homedir()): string | null {
  for (const file of loopFiles('release-freeze', home)) {
    try {
      return readFileSync(file, 'utf8').trim();
    } catch {
      // Not there (or gone between two looks): the next place.
    }
  }
  return null;
}
