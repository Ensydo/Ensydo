/**
 * The public tree's guard (AGENTS.md, Workflow): no line of a tracked file may name the private
 * setup the app is built on, unless `dev/public-check.allow` justifies it. Secrets are gitleaks'
 * part (dev/public-check runs both).
 *
 * The patterns: the generic ones below (LAN addresses), plus the maintainers' own, which name the
 * private setup and so never live in the tree: the environment variable `PUBLIC_CHECK_PATTERNS`
 * (CI's secret of that name) and the gitignored file `dev/public-check.local`, one regex per line
 * (case-insensitive; blank lines and `#` comments skipped). With neither, only the generic ones run.
 *
 *   node packages/release/src/public-check.ts [<rev>]   # the working tree's tracked files, or a commit's
 *   node packages/release/src/public-check.ts --commits <git log args…>   # those commits' metadata
 *
 * The commits' part checks what a tree check can't see and a push can't take back: author and
 * committer (names and emails) and the whole message, against the same patterns, with no
 * exceptions (reword the commit). The pre-push hook passes the pushed range, CI the PR's.
 *
 * Exit 0 clean, 1 hits (each as path:line: text, or commit field: text), 2 a bad allow file or range.
 * A hit's text is printed masked: what a pattern matched shows as `<private pattern #N>` (the Nth
 * pattern of `PUBLIC_CHECK_PATTERNS`), `<local pattern #N>` (of the local file) or `<LAN address>`,
 * never the value itself, since CI's logs are public.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

export interface Pattern {
  name: string;
  re: RegExp;
}

/** What may never appear, in anyone's checkout. */
export const GENERIC: Pattern[] = [{ name: 'LAN address', re: /\b192\.168\.\d{1,3}\.\d{1,3}\b/ }];

/**
 * The maintainers' patterns in `src`: one regex per line, `#` comments and blank lines skipped.
 * Each is named `<label> #N`, N counting the patterns from 1, so a report can say which one hit
 * without printing what it matched.
 */
export function parsePatterns(src: string, label = 'private pattern'): Pattern[] {
  return src
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l, i) => ({ name: `${label} #${i + 1}`, re: new RegExp(l, 'i') }));
}

/** `text` with whatever `patterns` match replaced by `<pattern name>`: what a report may print. */
export function mask(text: string, patterns: Pattern[]): string {
  return patterns.reduce(
    (t, p) => t.replace(new RegExp(p.re.source, `${p.re.flags.replace('g', '')}g`), `<${p.name}>`),
    text,
  );
}

/** The generic patterns plus `PUBLIC_CHECK_PATTERNS` and the local file's, if there are any. */
export function loadPatterns(env: NodeJS.ProcessEnv, localFile: string): Pattern[] {
  return [
    ...GENERIC,
    ...parsePatterns(env.PUBLIC_CHECK_PATTERNS ?? ''),
    ...(existsSync(localFile)
      ? parsePatterns(readFileSync(localFile, 'utf8'), 'local pattern')
      : []),
  ];
}

export interface Allow {
  /** A path glob (`*` within a segment, `**` across them) */
  glob: string;
  /** The hit's line must contain this; empty: any line of the file */
  text: string;
  /** Where it was written (for unused-entry reports) */
  line: number;
}

/**
 * The allow file: one entry per line, `<glob>` or `<glob> : <text the line contains>`. `#` starts a
 * comment line: every entry needs the reason above it.
 */
export function parseAllow(src: string): Allow[] {
  const out: Allow[] = [];
  src.split('\n').forEach((raw, i) => {
    const l = raw.trim();
    if (!l || l.startsWith('#')) return;
    const at = l.indexOf(' : ');
    const glob = (at < 0 ? l : l.slice(0, at)).trim();
    const text = at < 0 ? '' : l.slice(at + 3).trim();
    if (/\s/.test(glob))
      throw new Error(`line ${i + 1}: a glob has no spaces (use " : " before the text)`);
    out.push({ glob, text, line: i + 1 });
  });
  return out;
}

export function globRe(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*' && glob[i + 1] === '*') {
      re += '.*';
      i++;
      if (glob[i + 1] === '/') i++;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

export interface Hit {
  path: string;
  line: number;
  /** The line, masked */
  text: string;
  pattern: string;
}

/** The hits of `lines` (`path:line:text`, as `git grep -n` prints them) that no entry allows. */
export function check(
  grepLines: string[],
  allow: Allow[],
  rev = '',
  patterns: Pattern[] = GENERIC,
): { hits: Hit[]; unused: Allow[] } {
  const res = allow.map((a) => ({ a, re: globRe(a.glob), used: false }));
  const hits: Hit[] = [];
  for (const line of grepLines) {
    // `git grep <rev>` prefixes each line with the rev.
    const g = rev && line.startsWith(`${rev}:`) ? line.slice(rev.length + 1) : line;
    const m = /^(.+?):(\d+):(.*)$/.exec(g);
    if (!m) continue;
    const [, path, n, text] = m as unknown as [string, string, string, string];
    const p = patterns.find((x) => x.re.test(text));
    if (!p) continue;
    const ok = res.find((r) => r.re.test(path) && (!r.a.text || text.includes(r.a.text)));
    if (ok) ok.used = true;
    else hits.push({ path, line: Number(n), text: mask(text.trim(), patterns), pattern: p.name });
  }
  return { hits, unused: res.filter((r) => !r.used).map((r) => r.a) };
}

/** `git log` format for checkCommits: fields split by US, commits ended by RS. */
export const COMMIT_FORMAT = '%H%x1f%an <%ae>%x1f%cn <%ce>%x1f%B%x1e';

export interface CommitHit {
  sha: string;
  /** `author`, `committer` or `message` */
  field: string;
  /** The field or message line, masked */
  text: string;
  pattern: string;
}

/** The hits in `git log --format=COMMIT_FORMAT` output: every field and message line. */
export function checkCommits(log: string, patterns: Pattern[] = GENERIC): CommitHit[] {
  const hits: CommitHit[] = [];
  for (const rec of log.split('\x1e')) {
    const [sha = '', author = '', committer = '', message = ''] = rec
      .replace(/^\n/, '')
      .split('\x1f');
    if (!sha) continue;
    const fields: [string, string][] = [
      ['author', author],
      ['committer', committer],
      ...message.split('\n').map((l) => ['message', l] as [string, string]),
    ];
    for (const [field, text] of fields) {
      const p = patterns.find((x) => x.re.test(text));
      if (p) hits.push({ sha, field, text: mask(text.trim(), patterns), pattern: p.name });
    }
  }
  return hits;
}

const repoRoot = () =>
  spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).stdout.trim();
const patternsHere = () => loadPatterns(process.env, `${repoRoot()}/dev/public-check.local`);

function commitsMain(args: string[]): number {
  if (!args.length) {
    console.error('public-check --commits: which commits? (git log arguments, e.g. A..B)');
    return 2;
  }
  const r = spawnSync('git', ['log', `--format=${COMMIT_FORMAT}`, ...args, '--'], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.status !== 0) {
    console.error(r.stderr);
    return 2;
  }
  const hits = checkCommits(r.stdout, patternsHere());
  for (const h of hits)
    console.log(`${h.sha.slice(0, 9)} ${h.field}: ${h.pattern}: ${h.text.slice(0, 160)}`);
  if (hits.length) {
    console.log(
      `\n${hits.length} commit field(s) name the private setup. Reword the commit or set its author (git commit --amend --reset-author, or a rebase).`,
    );
    return 1;
  }
  console.log(`public-check: commit metadata clean (${r.stdout.split('\x1e').length - 1} commits)`);
  return 0;
}

function main(argv: string[]): number {
  if (argv[0] === '--commits') return commitsMain(argv.slice(1));
  const rev = argv[0];
  const root = repoRoot();
  const patterns = patternsHere();
  let allow: Allow[];
  try {
    allow = parseAllow(readFileSync(`${root}/dev/public-check.allow`, 'utf8'));
  } catch (e) {
    console.error(`dev/public-check.allow: ${(e as Error).message}`);
    return 2;
  }
  const any = patterns.map((p) => p.re.source).join('|');
  const r = spawnSync('git', ['grep', '-nIiP', any, ...(rev ? [rev] : []), '--', '.'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.status !== 0 && r.status !== 1) {
    console.error(r.stderr);
    return 2;
  }
  const { hits, unused } = check(r.stdout.split('\n'), allow, rev, patterns);
  for (const u of unused)
    console.log(`note: dev/public-check.allow:${u.line} (${u.glob}) matches nothing any more`);
  for (const h of hits) console.log(`${h.path}:${h.line}: ${h.pattern}: ${h.text.slice(0, 160)}`);
  if (hits.length) {
    console.log(
      `\n${hits.length} line(s) name the private setup. Make them generic, or justify them in dev/public-check.allow.`,
    );
    return 1;
  }
  console.log('public-check: no internal references');
  return 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
