/**
 * Conventional commits (AGENTS.md, Workflow): `type(scope)!: subject`. A
 * release's version and notes come from the commits since the last one.
 */

export const TYPES = [
  'feat',
  'fix',
  'perf',
  'refactor',
  'test',
  'docs',
  'style',
  'build',
  'ci',
  'chore',
  'revert',
] as const;

const SUBJECT = new RegExp(`^(${TYPES.join('|')})(\\(([a-z0-9][a-z0-9/_.-]*)\\))?(!)?: (\\S.*)$`);
/** git's own subjects: merges, and `git revert`'s `Revert "…"`. */
const GIT_OWN = /^(Merge |Revert ")/;
const BREAKING_FOOTER = /(^|\n)BREAKING[ -]CHANGE: /;

export interface Commit {
  subject: string;
  body: string;
}

export interface Parsed {
  type: (typeof TYPES)[number];
  scope: string | null;
  breaking: boolean;
  text: string;
}

/** The subject's parts, or null when it isn't a conventional one. */
export function parse(subject: string): Parsed | null {
  const m = SUBJECT.exec(subject);
  if (!m) return null;
  return { type: m[1] as Parsed['type'], scope: m[3] ?? null, breaking: !!m[4], text: m[5]! };
}

/** Whether a commit may have this subject (CI and the commit-msg hook refuse the others). */
export function allowed(subject: string): boolean {
  return parse(subject) !== null || GIT_OWN.test(subject);
}

/** The subject of a commit message as git stores it: its first line that isn't a comment. */
export function subjectOf(message: string): string {
  return message.split('\n').find((l) => l.trim() !== '' && !l.startsWith('#')) ?? '';
}

export const HELP =
  `a subject is \`type(scope)!: what changed\`; type one of ${TYPES.join(', ')}; scope and ! optional.\n` +
  'e.g. `feat(android): snooze reminders for 15 min (rJejDmGO)`, `fix: …`, `test(e2e): …`';

export function breaking(c: Commit): boolean {
  return !!parse(c.subject)?.breaking || BREAKING_FOOTER.test(c.body);
}

/**
 * The version after `prev` (`v1.2.3` or `1.2.3`; '' for none) for these commits: a breaking change
 * is major from 1.0 on and minor before (breaking changes are cheap there); `feat` is minor;
 * anything else patch. Subjects from before the convention count as `feat`, git's own as internal.
 */
export function bump(prev: string, commits: Commit[]): string {
  let level: 'patch' | 'minor' | 'major' = 'patch';
  for (const c of commits) {
    const p = parse(c.subject);
    if (breaking(c)) level = 'major';
    else if (level === 'patch' && (p?.type === 'feat' || (!p && !GIT_OWN.test(c.subject))))
      level = 'minor';
  }
  const [major = 0, minor = 0, patch = 0] = prev.replace(/^v/, '').split('.').map(Number);
  if (level === 'major' && major === 0) level = 'minor';
  if (level === 'major') return `${major + 1}.0.0`;
  if (level === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/** The headings of release notes and the changelog, in their order. */
export const NOTE_TITLES = {
  breaking: 'Breaking changes',
  feat: 'Features',
  fix: 'Fixes',
  perf: 'Performance',
  old: 'Changes',
} as const;

export type NoteGroup = keyof typeof NOTE_TITLES;

/** The lines of notes: `{ scope, text }` per commit a reader cares about. */
export interface NoteLine {
  scope: string | null;
  text: string;
}

/**
 * The commits sorted for readers: breaking changes, feat, fix, perf, and subjects from before the
 * convention as `old`; the internal types (and git's own subjects) only as a count.
 */
export function sortForNotes(commits: Commit[]): {
  groups: Record<NoteGroup, NoteLine[]>;
  internal: number;
} {
  const groups: Record<NoteGroup, NoteLine[]> = {
    breaking: [],
    feat: [],
    fix: [],
    perf: [],
    old: [],
  };
  let internal = 0;
  for (const c of commits) {
    const p = parse(c.subject);
    if (!p) {
      if (GIT_OWN.test(c.subject)) internal++;
      else groups.old.push({ scope: null, text: c.subject });
      continue;
    }
    const line = { scope: p.scope, text: p.text };
    if (breaking(c)) groups.breaking.push(line);
    else if (p.type === 'feat' || p.type === 'fix' || p.type === 'perf') groups[p.type].push(line);
    else internal++;
  }
  return { groups, internal };
}

/**
 * The commits as release notes (Markdown): Breaking changes, Features, Fixes, Performance, then
 * subjects from before the convention as Changes; the internal types only as a count.
 */
export function notes(commits: Commit[]): string {
  const { groups, internal } = sortForNotes(commits);
  const parts = (Object.keys(NOTE_TITLES) as NoteGroup[])
    .filter((k) => groups[k].length)
    .map(
      (k) =>
        `### ${NOTE_TITLES[k]}\n\n${groups[k].map((l) => `- ${l.scope ? `**${l.scope}:** ` : ''}${l.text}`).join('\n')}\n`,
    );
  if (internal)
    parts.push(`And ${internal} internal change(s): tests, refactoring, tooling, docs.`);
  return parts.join('\n');
}
