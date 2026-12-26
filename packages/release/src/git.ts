import { execFileSync, spawnSync } from 'node:child_process';
import type { Commit } from './conventional.ts';

/** git in one checkout. Any directory owner is fine (CI jobs check out as root in containers). */
export class Git {
  readonly dir: string;
  constructor(dir = process.cwd()) {
    this.dir = dir;
  }

  run(...args: string[]): string {
    return execFileSync('git', ['-c', 'safe.directory=*', ...args], {
      cwd: this.dir,
      encoding: 'utf8',
      maxBuffer: 64 << 20,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trimEnd();
  }

  /**
   * A step that may stop on a conflict (rebase, cherry-pick and their --continue), its output shown,
   * without hooks or an editor (a continued commit keeps its message; GIT_EDITOR would win over
   * core.editor): whether it went through.
   */
  ok(...args: string[]): boolean {
    const r = spawnSync(
      'git',
      ['-c', 'safe.directory=*', '-c', 'core.hooksPath=/dev/null', ...args],
      {
        cwd: this.dir,
        stdio: ['ignore', 'inherit', 'inherit'],
        env: { ...process.env, GIT_EDITOR: 'true' },
      },
    );
    return r.status === 0;
  }

  /** The commit a revision names, or null. */
  commit(rev: string): string | null {
    try {
      return this.run('rev-parse', '--verify', '-q', `${rev}^{commit}`);
    } catch {
      return null;
    }
  }

  isAncestor(a: string, b: string): boolean {
    try {
      this.run('merge-base', '--is-ancestor', a, b);
      return true;
    } catch {
      return false;
    }
  }

  /** The version tags (`v1.2.3`), newest version first. */
  tags(): string[] {
    return this.run('tag', '-l', 'v[0-9]*', '--sort=-v:refname')
      .split('\n')
      .filter((t) => t);
  }

  /** The newest version tag (`v1.2.3`) by version, or '' for none. */
  latestTag(): string {
    return this.tags()[0] ?? '';
  }

  tagExists(tag: string): boolean {
    return this.commit(`refs/tags/${tag}`) !== null;
  }

  /**
   * The commit in `rev`'s history that stands for `tag`: the tag's own commit when `rev` contains
   * it, else the one that took its place when main was rewritten under it (a force-push that kept
   * the content, as for v0.693.1, Op7XHxGW): the first-parent commit after the two histories part
   * with the same tree, author date and subject. null when there's none.
   */
  standIn(tag: string, rev: string): string | null {
    const sha = this.commit(tag);
    if (!sha || !this.commit(rev)) return null;
    if (this.isAncestor(sha, rev)) return sha;
    let base = '';
    try {
      base = this.run('merge-base', sha, rev);
    } catch {
      // unrelated histories: look through all of rev's
    }
    const want = this.run('log', '-1', '--format=%T %at %s', sha);
    const hit = this.run(
      'log',
      '--first-parent',
      '--format=%H %T %at %s',
      base ? `${base}..${rev}` : rev,
    )
      .split('\n')
      .find((l) => l.slice(l.indexOf(' ') + 1) === want);
    return hit ? hit.slice(0, hit.indexOf(' ')) : null;
  }

  /**
   * The release before `sha` (not a tag on `sha` itself) and the commit in `sha`'s history its
   * notes end with (its stand-in, standIn), or nulls for none: the newest version whose tag
   * stands somewhere in `sha`'s history.
   */
  releaseBefore(sha: string): { tag: string; from: string } | null {
    const self = this.commit(sha);
    for (const tag of this.tags()) {
      if (this.commit(tag) === self) continue;
      const from = this.standIn(tag, sha);
      if (from && from !== self) return { tag, from };
    }
    return null;
  }

  /** The commits after `from` ('' for the start) up to `to`, oldest first, with the paths each changes. */
  commits(from: string, to: string): Commit[] {
    const range = from ? `${from}..${to}` : to;
    // -z: paths as they are, NUL after each; %x1e starts a commit, since the paths follow its format.
    const out = this.run(
      ...['log', '--reverse', '-z', '--name-only', '--no-renames'],
      ...['--format=%x1e%s%x1f%b%x1f', range],
    );
    return out
      .split('\x1e')
      .slice(1)
      .map((r) => {
        const [subject = '', body = '', paths = ''] = r.split('\x1f');
        return { subject, body, files: paths.split(/[\0\n]+/).filter(Boolean) };
      });
  }

  /** A file as `rev` has it, '' when it hasn't */
  file(rev: string, path: string): string {
    return this.run('ls-tree', '--name-only', rev, '--', path)
      ? this.run('show', `${rev}:${path}`)
      : '';
  }

  count(rev: string): number {
    return Number(this.run('rev-list', '--count', rev));
  }
}
