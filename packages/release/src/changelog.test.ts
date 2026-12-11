import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { forReaders, parseLog, withArchive, withoutCodes } from './changelog.ts';

const SCRIPT = new URL('../../../apps/site/dev/git-log.sh', import.meta.url).pathname;

/**
 * apps/site/dev/git-log.sh's output for a repository with these commits (oldest first; `tag` puts
 * release tags on a commit, a space between several), the n-th made on 2026-11-n.
 */
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
/** The environment without git's own variables (a hook's GIT_DIR would point at this repo). */
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));

function repo(commits: { subject: string; body?: string; tag?: string }[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'changelog-'));
  dirs.push(dir);
  const git = (args: string[], date = '') =>
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...env,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@example.com',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@example.com',
        ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}),
      },
    });
  git(['init', '-q', '-b', 'main']);
  commits.forEach((c, i) => {
    writeFileSync(join(dir, 'f'), String(i));
    git(['add', 'f']);
    const date = `2026-11-${String(i + 1).padStart(2, '0')}T12:00:00Z`;
    git(['commit', '-q', '-m', c.subject, ...(c.body ? ['-m', c.body] : [])], date);
    for (const tag of c.tag?.split(' ') ?? []) git(['tag', tag]);
  });
  return execFileSync('sh', [SCRIPT], { cwd: dir, encoding: 'utf8', env });
}

describe('changelog', () => {
  const first = 'v0.2.0';
  const log = repo([
    { subject: 'Initial import' },
    { subject: 'Old style subject', tag: 'v0.1.0' },
    { subject: 'feat(release): conventional commits from here on' },
    { subject: 'fix(web): a fix', tag: 'v0.2.0' },
    { subject: 'feat(web): a feature (abc)' },
    { subject: 'test(web): a test' },
    { subject: 'feat(server)!: a breaking one' },
    { subject: 'perf: faster', tag: 'v0.3.0' },
    { subject: 'chore: only internal', tag: 'v0.3.1' },
    { subject: 'feat(cli): not released yet' },
    { subject: 'fix: neither', body: 'BREAKING CHANGE: the body says so' },
    { subject: 'A subject CI refused once it was on main' },
  ]);

  it('sorts each release like its release notes, newest first', () => {
    const releases = parseLog(log, '', first);
    expect(releases.map((r) => r.tag)).toEqual([null, 'v0.3.1', 'v0.3.0', 'v0.2.0']);
    const v3 = releases[2]!;
    expect(v3.groups.feat).toEqual([{ scope: 'web', text: 'a feature (abc)' }]);
    expect(v3.groups.breaking).toEqual([{ scope: 'server', text: 'a breaking one' }]);
    expect(v3.groups.perf).toEqual([{ scope: null, text: 'faster' }]);
    expect(v3.internal).toBe(1);
    // (git writes the zone as Z or +00:00, by version)
    expect(Date.parse(v3.date)).toBe(Date.parse('2026-11-08T12:00:00Z'));
    expect(releases[1]!.internal).toBe(1);
    expect(releases[1]!.groups.feat).toEqual([]);
  });

  it('reads a breaking change from the body', () => {
    expect(parseLog(log, '', first)[0]!.groups.breaking).toEqual([
      { scope: null, text: 'neither' },
    ]);
  });

  it('names the commits after the last tag as the release being built', () => {
    const [next] = parseLog(log, 'v0.4.0', first);
    expect(next!.tag).toBe('v0.4.0');
    expect(next!.groups.feat).toEqual([{ scope: 'cli', text: 'not released yet' }]);
  });

  it('leaves out the releases before the first conventional one', () => {
    expect(parseLog(log, '', first).at(-1)!.tag).toBe('v0.2.0');
  });

  it('keeps everything when a subject after the last tag is not conventional', () => {
    // CI refuses it only once it's on main: it mustn't empty the changelog (and fail the site build).
    const [next] = parseLog(log, '', first);
    expect(next!.groups.old).toEqual([
      { scope: null, text: 'A subject CI refused once it was on main' },
    ]);
    expect(parseLog(log, '', first)).toHaveLength(4);
  });

  it('starts at FIRST_RELEASE by default', () => {
    expect(parseLog(log)).toHaveLength(1); // only the untagged commits: every tag is older
  });

  it("doesn't take a pre-release tag for its version", () => {
    const rc = repo([
      { subject: 'feat: one', tag: 'v1.0.0' },
      { subject: 'fix: two', tag: 'v1.1.0-rc1' },
    ]);
    expect(parseLog(rc, '', 'v1.0.0').map((r) => r.tag)).toEqual([null, 'v1.0.0']);
  });

  it('imports nothing but conventional.ts, which imports nothing', () => {
    // The site's image copies just these two files (apps/site/Dockerfile).
    const imports = (f: string) =>
      [
        ...readFileSync(new URL(f, import.meta.url), 'utf8').matchAll(/^import .* from '(.*)';$/gm),
      ].map((m) => m[1]);
    expect(imports('./changelog.ts')).toEqual(['./conventional.ts']);
    expect(imports('./conventional.ts')).toEqual([]);
  });

  it('takes the newest of several tags on one commit', () => {
    const two = repo([
      { subject: 'feat: one', tag: 'v0.8.0' },
      { subject: 'fix: two', tag: 'v0.9.0 v0.10.0' },
    ]);
    expect(parseLog(two, '', 'v0.8.0').map((r) => r.tag)).toEqual(['v0.10.0', 'v0.8.0']);
  });

  it('has nothing with no history', () => {
    expect(parseLog('')).toEqual([]);
  });

  it('puts the archived releases after the squashed history, the archive winning a moved tag', () => {
    // The old history up to v0.3.0, archived; then the squash: its root carries the moved v0.3.0.
    const archive = parseLog(
      repo([
        { subject: 'fix(web): a fix', tag: 'v0.2.0' },
        { subject: 'perf: faster', tag: 'v0.3.0' },
      ]),
      '',
      'v0.2.0',
    );
    const squashed = repo([
      { subject: 'Ensydo, open-source release', tag: 'v0.3.0' },
      { subject: 'chore(release): continue the build numbers' },
      { subject: 'feat(web): after the squash', tag: 'v0.4.0' },
      { subject: 'fix(web): not released yet' },
    ]);
    const all = withArchive(parseLog(squashed, '', 'v0.2.0'), JSON.parse(JSON.stringify(archive)));
    expect(all.map((r) => r.tag)).toEqual([null, 'v0.4.0', 'v0.3.0', 'v0.2.0']);
    expect(all[2]!.groups).toEqual(archive[0]!.groups); // v0.3.0's notes from the old history
    expect(withArchive(all, [])).toEqual(all);
  });

  it('shows readers no tooling lines and no task codes, counting the lines left out as internal', () => {
    const [r] = forReaders(
      parseLog(
        repo([
          { subject: 'feat(web): due dates on the board (AbCd1234)' },
          { subject: 'fix(release): the release keeps its place (EfGh5678)' },
          { subject: 'perf(ci): faster shards' },
          { subject: 'feat(dev): a lab for the list look' },
          { subject: 'fix: two crashes on start (IjKl9012, mnOp3456)', tag: 'v0.2.0' },
        ]),
        '',
        'v0.2.0',
      ),
    );
    expect(r!.groups.feat).toEqual([{ scope: 'web', text: 'due dates on the board' }]);
    expect(r!.groups.fix).toEqual([{ scope: null, text: 'two crashes on start' }]);
    expect(r!.groups.perf).toEqual([]);
    expect(r!.internal).toBe(3);
  });

  it('keeps a word in brackets at the end, and codes that are not at the end', () => {
    expect(withoutCodes('weights in one place (strength)')).toBe('weights in one place (strength)');
    expect(withoutCodes('Habits are Routines (Routinen) now')).toBe(
      'Habits are Routines (Routinen) now',
    );
    expect(withoutCodes('a fix (Lfeebvja)')).toBe('a fix');
    expect(withoutCodes('no code here')).toBe('no code here');
  });
});
