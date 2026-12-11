/**
 * The stale-copy guard of dev/land (DJzGQc4Q): stop a landing that silently undoes commits
 * already on main.
 *
 * How it happens: a worktree cut from an older main, then `git reset --soft origin/main` after a
 * fetch and one commit. The commit now sits on main's newest commit, but its files are the old
 * main's plus the worker's change: everything main got since (another worker's feature) is undone
 * in every file the commit carries, and all checks pass because the old code is self-consistent
 * (2026-11-30: hBvJP1vi's bfabbecb undid Te60Nzzu's 0dd39a15 in 30 files). The merge-base is
 * main's newest commit then, so "commits after the merge-base" can't see it: this looks at the
 * diff itself.
 *
 * For each commit K on main from the last WINDOW_DAYS that touched a file the landing changes, each
 * of K's hunks in those files (with git's 3 lines of context) counts as undone when the landing's
 * version of the file
 *  - holds the hunk's old side (context + the lines K removed) as one block,
 *  - no longer holds its new side (context + the lines K added), and
 *  - the landing itself made that so: it removes at least GONE (80%) of the lines K added there,
 *    or, for a hunk that only removed lines, brings one of them back (lines with a letter or
 *    digit count; a hunk of only blank lines and brackets doesn't count at all).
 * A file K created that the landing deletes (not moves: git's rename detection), or K deleted that
 * the landing brings back as it was, is undone in all its hunks. A file back byte for byte as it
 * was before K (binaries too) is restored.
 *
 * K is reported when the landing undoes it in two files or more, those being at least half of K's
 * hunks there, and either restores a file, undoes MIN_HUNKS hunks or half of K's changed lines (all
 * its files); or when it restores a file and that is half of K's changed lines. A stale copy undoes
 * a commit wholesale; normal work that deletes a function another commit just added, sets back one
 * toggle of a big commit or cleans up a few of its lines goes through. Rebased work never matches:
 * a rebase applies the branch's own changes on top of K's.
 *
 * Meant reverts land: a commit message that names the commit (`git revert`'s "This reverts
 * commit <sha>.", a `Reverts: <sha>` line, any 7+ hex digits of it), or `dev/land --allow-revert
 * <sha>`; a revert is undone on purpose when the landing names the commit it reverted (a
 * re-landing). Commits of the landing's own task (the same `(code)` in the subject) aren't checked:
 * a later step may rewrite an earlier one.
 */
import { execFileSync } from 'node:child_process';
import type { Git } from './git.ts';

/** How far back on main the guard looks (a worktree older than this is rare). */
export const WINDOW_DAYS = 14;
/** At most this many of main's commits (newest first) are looked at. */
export const WINDOW_COMMITS = 400;
/** Undone hunks from which a commit counts as undone whatever its size. */
export const MIN_HUNKS = 3;

export type Hunk = {
  /** The hunk's old side: context and removed lines, in order */
  old: string[];
  /** The hunk's new side: context and added lines, in order */
  new: string[];
  minus: string[];
  plus: string[];
};

export type FileDiff = {
  path: string;
  /** A added, D deleted, M modified (anything else counts as M) */
  status: string;
  /** Blob ids before and after (all zeros when absent) */
  before: string;
  after: string;
  binary: boolean;
  hunks: Hunk[];
};

export type MainCommit = { sha: string; subject: string; files: FileDiff[] };

/** The landing's side: its diff against the base, and its version of each file it changes. */
export type Landing = {
  files: Map<string, FileDiff>;
  /** The landing's content of a file (lines), null when the landing deletes it */
  content: (path: string) => string[] | null;
  /** Paths the landing moves elsewhere (deleted here, added under another name) */
  moved?: Set<string>;
};

export type Undone = {
  sha: string;
  subject: string;
  /** Undone hunks and their changed lines */
  hunks: number;
  lines: number;
  files: string[];
};

/** Lines that say something: a letter or a digit (not blank lines and lone brackets). */
export const significant = (l: string) => /[\p{L}\p{N}]/u.test(l);

/** Whether `block` occurs in `lines` as one contiguous run. */
export function holds(lines: string[], block: string[]): boolean {
  if (!block.length) return true;
  const last = lines.length - block.length;
  outer: for (let i = 0; i <= last; i++) {
    for (let j = 0; j < block.length; j++) if (lines[i + j] !== block[j]) continue outer;
    return true;
  }
  return false;
}

/**
 * Parses `git log`/`git diff` output made with `--raw -p --no-renames --full-index` (and, for
 * `git log`, `--format=%x01%H%x1f%s`) into commits. A plain `git diff` comes back as one commit
 * with an empty sha.
 */
export function parseLog(out: string): MainCommit[] {
  const commits: MainCommit[] = [];
  let c: MainCommit | null = null;
  let f: FileDiff | null = null;
  let h: Hunk | null = null;
  /** Lines of the hunk still to come on its old and new side (from its @@ header) */
  let oldLeft = 0;
  let newLeft = 0;
  const byPath = new Map<string, FileDiff>();
  const start = (sha: string, subject: string) => {
    c = { sha, subject, files: [] };
    commits.push(c);
    byPath.clear();
    f = h = null;
  };
  for (const line of out.split('\n')) {
    if (line.startsWith('\x01')) {
      const [sha = '', subject = ''] = line.slice(1).split('\x1f');
      start(sha, subject);
      continue;
    }
    if (!c) start('', '');
    const commit = c as unknown as MainCommit;
    if (h && (oldLeft > 0 || newLeft > 0)) {
      if (line.startsWith('\\')) continue; // \ No newline at end of file
      const text = line.slice(1);
      if (line[0] !== '+') {
        h.old.push(text);
        oldLeft--;
      }
      if (line[0] !== '-') {
        h.new.push(text);
        newLeft--;
      }
      if (line[0] === '+') h.plus.push(text);
      if (line[0] === '-') h.minus.push(text);
      continue;
    }
    h = null;
    const raw = /^:\d+ \d+ ([0-9a-f]+) ([0-9a-f]+) (\w)\d*\t(.*)$/.exec(line);
    if (raw) {
      const file: FileDiff = {
        path: raw[4]!,
        status: raw[3]!,
        before: raw[1]!,
        after: raw[2]!,
        binary: false,
        hunks: [],
      };
      commit.files.push(file);
      byPath.set(file.path, file);
      continue;
    }
    if (line.startsWith('diff --git ')) f = null;
    if (line.startsWith('diff --git a/')) {
      // No renames: `diff --git a/<p> b/<p>`, the same path twice.
      const p = line.slice('diff --git a/'.length, ('diff --git a/'.length + line.length - 3) / 2);
      f = byPath.get(p) ?? null;
      continue;
    }
    const at = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (f && at) {
      oldLeft = Number(at[1] ?? 1);
      newLeft = Number(at[2] ?? 1);
      h = { old: [], new: [], minus: [], plus: [] };
      (f as FileDiff).hunks.push(h);
      continue;
    }
    if (f && /^Binary files /.test(line)) (f as FileDiff).binary = true;
  }
  return commits;
}

/** Only re-wrapped or re-indented: the same text without whitespace (a formatter's change). */
const reformat = (h: Hunk) =>
  h.minus.join('').replace(/\s+/g, '') === h.plus.join('').replace(/\s+/g, '');
/** Hunks that count: they change a line with a letter or digit, and not only its layout. */
const counted = (h: Hunk) => [...h.plus, ...h.minus].some(significant) && !reformat(h);
const size = (h: Hunk) => h.plus.length + h.minus.length;

/** Share of a hunk's added lines the landing must remove for the hunk to count as undone. */
export const GONE = 0.8;

/** How often each line occurs. */
function counts(lines: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of lines) m.set(l, (m.get(l) ?? 0) + 1);
  return m;
}

/** Whether the landing undoes one of K's hunks in `file` (see the header). */
function hunkUndone(h: Hunk, mine: FileDiff, content: string[]): boolean {
  if (!holds(content, h.old) || holds(content, h.new)) return false;
  const added = h.plus.filter(significant);
  if (!added.length) {
    // K only removed lines: undone when the landing brings one of them back.
    const back = new Set(mine.hunks.flatMap((x) => x.plus));
    return h.minus.some((l) => significant(l) && back.has(l));
  }
  // Most of what K added must be gone by the landing's own hand: editing a few lines of a big
  // block K added (the old side's context is still there, the new side no longer whole) isn't
  // undoing it.
  const removed = counts(mine.hunks.flatMap((x) => x.minus));
  let gone = 0;
  for (const l of added) {
    const n = removed.get(l) ?? 0;
    if (n > 0) {
      gone++;
      removed.set(l, n - 1);
    }
  }
  return gone >= added.length * GONE;
}

/** Undone hunks and their lines, whether the file is restored, and K's hunks that count there. */
type Verdict = { hunks: number; lines: number; exact: boolean; seen: number };

/** What the landing undoes of K in one file. `content` is the landing's version (null: deleted). */
function fileUndone(
  k: FileDiff,
  mine: FileDiff,
  content: string[] | null,
  moved: Set<string>,
): Verdict {
  const hunks = k.hunks.filter(counted);
  const seen = Math.max(hunks.length, 1);
  const lines = hunks.reduce((n, h) => n + size(h), 0);
  const all = { hunks: seen, lines: Math.max(lines, 1), exact: false, seen };
  const NONE = { hunks: 0, lines: 0, exact: false, seen: hunks.length };
  // The file as it was before K, byte for byte (deleting a file K made isn't that: below).
  if (k.status !== 'A' && mine.after === k.before) return { ...all, exact: true };
  if (k.binary || !hunks.length) return NONE;
  if (k.status === 'A') return mine.status === 'D' && !moved.has(k.path) ? all : NONE;
  if (k.status === 'D')
    return content &&
      holds(
        content,
        k.hunks.flatMap((h) => h.old),
      )
      ? all
      : NONE;
  if (!content) return NONE;
  const undone = hunks.filter((h) => hunkUndone(h, mine, content));
  return {
    hunks: undone.length,
    lines: undone.reduce((n, h) => n + size(h), 0),
    exact: false,
    seen: hunks.length,
  };
}

/**
 * The commits of `main` the landing undoes (newest first). `total(sha)` is a commit's changed
 * lines over all its files (`git show --numstat`), asked only for commits it may report.
 */
export function undone(
  main: MainCommit[],
  landing: Landing,
  total: (sha: string) => number,
): Undone[] {
  const out: Undone[] = [];
  for (const k of main) {
    let hunks = 0;
    let lines = 0;
    let exact = false;
    let seen = 0;
    const files: string[] = [];
    for (const kf of k.files) {
      const mine = landing.files.get(kf.path);
      if (!mine) continue;
      const content = mine.status === 'D' ? null : landing.content(kf.path);
      const v = fileUndone(kf, mine, content, landing.moved ?? new Set());
      seen += v.seen;
      if (!v.hunks) continue;
      hunks += v.hunks;
      lines += v.lines;
      exact ||= v.exact;
      files.push(kf.path);
    }
    if (!hunks) continue;
    const half = () => lines * 2 >= total(k.sha);
    const wide = files.length >= 2 && hunks * 2 >= seen && (exact || hunks >= MIN_HUNKS || half());
    if (wide || (exact && half()))
      out.push({ sha: k.sha, subject: k.subject, hunks, lines, files });
  }
  return out;
}

/** Task codes in commit subjects: `(abcd1234)` or `(abcd1234, efgh5678)`. */
export function taskCodes(subjects: string[]): Set<string> {
  const codes = new Set<string>();
  for (const s of subjects)
    for (const m of s.matchAll(/\(([^()]+)\)\s*$/g))
      for (const c of m[1]!.split(/[,\s]+/)) if (/^[A-Za-z0-9]{8}$/.test(c)) codes.add(c);
  return codes;
}

/**
 * The commits a landing knows it undoes: every commit it names in its messages (7 to 40 hex
 * digits: `git revert`'s "This reverts commit <sha>.", a `Reverts: <sha>` line, "until <sha>
 * turned that off") and those given with --allow-revert. Lowercase prefixes.
 */
export function meantReverts(messages: string[], allow: string[]): string[] {
  const shas = allow.map((s) => s.toLowerCase());
  for (const m of messages)
    for (const x of m.matchAll(/\b[0-9a-f]{7,40}\b/gi)) shas.push(x[0].toLowerCase());
  return shas.filter((s) => /^[0-9a-f]{7,40}$/.test(s));
}

/** The stop message: what the landing would undo and how to go on. */
export function undoneMessage(found: Undone[]): string {
  const rows = found.slice(0, 10).map((u) => {
    const shown = u.files.slice(0, 8).join(', ');
    const more = u.files.length > 8 ? ` and ${u.files.length - 8} more` : '';
    const where = `${u.files.length} file(s): ${shown}${more}`;
    return `  ${u.sha.slice(0, 8)} ${u.subject}\n    ${u.hunks} change(s) undone in ${where}`;
  });
  return [
    `this landing would undo ${found.length === 1 ? 'a commit' : `${found.length} commits`} already on main:`,
    ...rows,
    ...(found.length > 10 ? [`  and ${found.length - 10} more`] : []),
    'Usually a stale copy: a squash with `git reset --soft origin/main` in a worktree cut from an',
    'older main. Redo it from your own commits (`git reflog` has the branch before the squash):',
    '`git rebase origin/main`,',
    'or squash with `git reset --soft $(git merge-base HEAD origin/main)`.',
    'Meant to revert it (or to land a reverted commit again)? Name it in a commit message',
    '(`Reverts: <sha>`; for a revert, the commit it reverted) or run dev/land --allow-revert <sha>.',
  ].join('\n');
}

/**
 * The guard on a repo: the commits of `base`'s last WINDOW_DAYS the change base..head undoes,
 * leaving out the landing's own task's commits and the ones it means to revert.
 */
export function findUndone(git: Git, base: string, head: string, allow: string[] = []): Undone[] {
  const diff = [
    '--raw',
    '-p',
    '--no-renames',
    '--full-index',
    '--no-ext-diff',
    '--no-color',
    '--src-prefix=a/',
    '--dst-prefix=b/',
  ];
  const [landing] = parseLog(git.run('-c', 'core.quotepath=off', 'diff', ...diff, base, head));
  const files = new Map((landing?.files ?? []).map((f) => [f.path, f]));
  if (!files.size) return [];
  // Moves: git's rename detection (R<score>\t<from>\t<to>).
  const moved = new Set(
    git
      .run('-c', 'core.quotepath=off', 'diff', '-M', '--name-status', base, head)
      .split('\n')
      .filter((l) => l.startsWith('R'))
      .map((l) => l.split('\t')[1]!),
  );
  const own = git
    .run('log', '--format=%s%x1f%B%x1e', `${base}..${head}`)
    .split('\x1e')
    .map((r) => r.trim())
    .filter(Boolean);
  const codes = taskCodes(own.map((r) => r.split('\x1f')[0]!));
  const meant = meantReverts(own, allow);
  const log = git.run(
    '-c',
    'core.quotepath=off',
    'log',
    '--no-merges',
    `--since=${WINDOW_DAYS}.days`,
    `-n${WINDOW_COMMITS}`,
    '--format=%x01%H%x1f%s',
    ...diff,
    base,
    '--',
    ...files.keys(),
  );
  const main = parseLog(log).filter(
    (k) =>
      k.sha &&
      !meant.some((m) => k.sha.startsWith(m)) &&
      ![...taskCodes([k.subject])].some((c) => codes.has(c)),
  );
  const contents = new Map<string, string[] | null>();
  const found = undone(
    main,
    {
      files,
      moved,
      content: (p) => {
        if (!contents.has(p)) {
          let text: string | null;
          try {
            // Not git.run: that trims the end, and a hunk at the end of a file must match.
            text = execFileSync('git', ['-c', 'safe.directory=*', 'show', `${head}:${p}`], {
              cwd: git.dir,
              encoding: 'utf8',
              maxBuffer: 64 << 20,
              stdio: ['ignore', 'pipe', 'ignore'],
            });
          } catch {
            text = null;
          }
          contents.set(p, text === null ? null : text.split('\n'));
        }
        return contents.get(p)!;
      },
    },
    (sha) =>
      git
        .run('show', '--numstat', '--format=', sha)
        .split('\n')
        .filter(Boolean)
        .reduce((n, l) => {
          const [a = '-', d = '-'] = l.split('\t');
          return n + (a === '-' ? 1 : Number(a) + Number(d));
        }, 0),
  );
  // A re-landing: undoing a revert whose reverted commit the landing names is meant.
  return found.filter((u) => {
    const body = git.run('log', '-1', '--format=%B', u.sha);
    const of = /This reverts commit ([0-9a-f]{7,40})/i.exec(body)?.[1]?.toLowerCase();
    return !of || !meant.some((m) => of.startsWith(m) || m.startsWith(of));
  });
}
