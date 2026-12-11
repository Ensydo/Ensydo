// The supervisor's state files (src/loop-state.ts): the release freeze is found where the
// todo-loop skill really writes it, and no tool looks for it anywhere else.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loopFile, loopFiles, releaseFreeze } from './loop-state.ts';

const home = () => mkdtempSync(join(tmpdir(), 'loop-state-'));

/** Writes a state file under `dir` (a name of the state directory) in `home`; its path. */
function put(home: string, dir: string, name: string, text: string): string {
  mkdirSync(join(home, '.local/state', dir), { recursive: true });
  const file = join(home, '.local/state', dir, name);
  writeFileSync(file, text);
  return file;
}

describe('the release freeze', () => {
  // The bug: the tools read ~/.local/state/ensydo-loop/release-freeze, the
  // supervisor writes ~/.local/state/todo-loop/release-freeze, so nothing waited for a freeze.
  it("is seen where the todo-loop supervisor writes it, with the file's text", () => {
    const h = home();
    expect(releaseFreeze(h)).toBeNull();
    const file = put(h, 'todo-loop', 'release-freeze', 'release 8cd3ea1f by supervisor\n');
    expect(releaseFreeze(h)).toBe('release 8cd3ea1f by supervisor');
    rmSync(file);
    expect(releaseFreeze(h)).toBeNull();
  });

  it("counts under the rename's directory too, and the real one's text wins", () => {
    const h = home();
    put(h, 'ensydo-loop', 'release-freeze', 'the other one');
    expect(releaseFreeze(h)).toBe('the other one');
    put(h, 'todo-loop', 'release-freeze', 'the real one');
    expect(releaseFreeze(h)).toBe('the real one');
  });

  it('an empty file still freezes', () => {
    const h = home();
    put(h, 'todo-loop', 'release-freeze', '');
    expect(releaseFreeze(h)).toBe('');
  });

  it('a file of another name in the directory is no freeze', () => {
    const h = home();
    put(h, 'todo-loop', 'release-hold', 'hold');
    expect(releaseFreeze(h)).toBeNull();
  });
});

describe('a state file', () => {
  it('is looked for in the real directory first, and is there when nothing exists', () => {
    const h = home();
    expect(loopFiles('release-hold', h)).toEqual([
      join(h, '.local/state/todo-loop/release-hold'),
      join(h, '.local/state/ensydo-loop/release-hold'),
    ]);
    expect(loopFile('release-hold', h)).toBe(join(h, '.local/state/todo-loop/release-hold'));
  });

  it('is the copy that exists', () => {
    const h = home();
    const other = put(h, 'ensydo-loop', 'release-hold', 'hold');
    expect(loopFile('release-hold', h)).toBe(other);
    const real = put(h, 'todo-loop', 'release-hold', 'hold');
    expect(loopFile('release-hold', h)).toBe(real);
  });
});

describe('the release tools', () => {
  // A reader with its own path is how the rename broke the freeze: every one asks loop-state.ts.
  it("name the supervisor's state directory only in loop-state.ts", () => {
    const dir = new URL('./', import.meta.url);
    const sources = readdirSync(dir).filter(
      (f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'loop-state.ts',
    );
    expect(sources).toContain('land.ts');
    expect(sources).toContain('remote-check.ts');
    const found: string[] = [];
    for (const file of sources)
      readFileSync(new URL(file, dir), 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (/\.local\/state\/[\w-]*loop\b/.test(line)) found.push(`${file}:${i + 1}`);
        });
    expect(found).toEqual([]);
  });
});
