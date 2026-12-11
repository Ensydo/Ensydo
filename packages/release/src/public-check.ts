/**
 * The public tree's guard (AGENTS.md, Workflow): no line of a tracked file may name the private
 * setup the app is built on (internal hosts, LAN addresses, build-box and runner names), unless
 * `dev/public-check.allow` justifies it. Secrets are gitleaks' part (dev/public-check runs both).
 *
 *   node packages/release/src/public-check.ts [<rev>]   # the working tree's tracked files, or a commit's
 *
 * Exit 0 clean, 1 hits (each as path:line: text), 2 a bad allow file.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/** What may not appear (case-insensitive). */
export const PATTERNS: { name: string; re: RegExp }[] = [
  { name: 'private host', re: /\bschorn\.me\b/i },
  { name: 'LAN address', re: /\b192\.168\.\d{1,3}\.\d{1,3}\b/ },
  { name: 'build box', re: /\bagentbox\b/i },
  { name: 'home infrastructure', re: /\b(homelab|komodo)\b/i },
  { name: 'runner name', re: /\b(rocinante|canterbury)\b/i },
];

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
  text: string;
  pattern: string;
}

/** The hits of `lines` (`path:line:text`, as `git grep -n` prints them) that no entry allows. */
export function check(
  grepLines: string[],
  allow: Allow[],
  rev = '',
): { hits: Hit[]; unused: Allow[] } {
  const res = allow.map((a) => ({ a, re: globRe(a.glob), used: false }));
  const hits: Hit[] = [];
  for (const line of grepLines) {
    // `git grep <rev>` prefixes each line with the rev.
    const g = rev && line.startsWith(`${rev}:`) ? line.slice(rev.length + 1) : line;
    const m = /^(.+?):(\d+):(.*)$/.exec(g);
    if (!m) continue;
    const [, path, n, text] = m as unknown as [string, string, string, string];
    const p = PATTERNS.find((x) => x.re.test(text));
    if (!p) continue;
    const ok = res.find((r) => r.re.test(path) && (!r.a.text || text.includes(r.a.text)));
    if (ok) ok.used = true;
    else hits.push({ path, line: Number(n), text: text.trim(), pattern: p.name });
  }
  return { hits, unused: res.filter((r) => !r.used).map((r) => r.a) };
}

function main(argv: string[]): number {
  const rev = argv[0];
  const root = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
  }).stdout.trim();
  let allow: Allow[];
  try {
    allow = parseAllow(readFileSync(`${root}/dev/public-check.allow`, 'utf8'));
  } catch (e) {
    console.error(`dev/public-check.allow: ${(e as Error).message}`);
    return 2;
  }
  const any = PATTERNS.map((p) => p.re.source).join('|');
  const r = spawnSync('git', ['grep', '-nIiP', any, ...(rev ? [rev] : []), '--', '.'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.status !== 0 && r.status !== 1) {
    console.error(r.stderr);
    return 2;
  }
  const { hits, unused } = check(r.stdout.split('\n'), allow, rev);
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
