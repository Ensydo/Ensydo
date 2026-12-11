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

  /** The newest version tag (`v1.2.3`) by version, or '' for none. */
  latestTag(): string {
    return this.run('tag', '-l', 'v[0-9]*', '--sort=-v:refname').split('\n')[0] ?? '';
  }

  tagExists(tag: string): boolean {
    return this.commit(`refs/tags/${tag}`) !== null;
  }

  /** The version tag before a commit (not counting a tag on the commit itself), or ''. */
  tagBefore(sha: string): string {
    try {
      return this.run('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', `${sha}^`);
    } catch {
      return '';
    }
  }

  /** The commits after `from` ('' for the start) up to `to`, oldest first. */
  commits(from: string, to: string): Commit[] {
    const out = this.run('log', '--reverse', '--format=%s%x1f%b%x1e', from ? `${from}..${to}` : to);
    return out
      .split('\x1e')
      .map((r) => r.replace(/^\n/, ''))
      .filter((r) => r)
      .map((r) => {
        const [subject = '', body = ''] = r.split('\x1f');
        return { subject, body };
      });
  }

  count(rev: string): number {
    return Number(this.run('rev-list', '--count', rev));
  }
}
