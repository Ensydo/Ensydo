/**
 * The changelog on the docs site (/docs/changelog/): every release since the commits became
 * conventional, its notes sorted as the release notes are (conventional.ts). It's read
 * from git's history: apps/site/dev/git-log.sh prints the commits newest first with the release
 * tags on them, which the site's build reads (apps/site/src/lib/changelog.ts; CI writes the file
 * beforehand, since the site's image is built without .git). Imports only conventional.ts, which
 * imports nothing: the site's image copies just these two files (apps/site/Dockerfile).
 */
import { sortForNotes, type Commit, type NoteGroup, type NoteLine } from './conventional.ts';

/**
 * The first release made of conventional commits: older ones are left out, their notes
 * would be raw subjects. A fixed point, not "the first odd subject": CI refuses such a subject only
 * once it's on main, where it can't be reworded, so one must never empty the changelog.
 */
export const FIRST_RELEASE = 'v0.581.0';

export interface ChangelogRelease {
  /** `v1.2.3`, or null for the commits after the last release (none named) */
  tag: string | null;
  /** When its newest commit was made (ISO) */
  date: string;
  groups: Record<NoteGroup, NoteLine[]>;
  internal: number;
}

const versionKey = (t: string) => t.slice(1).split('.').map(Number);
/** Sorts newer versions first */
function byVersion(a: string, b: string): number {
  const [x, y] = [versionKey(a), versionKey(b)];
  return y[0]! - x[0]! || y[1]! - x[1]! || y[2]! - x[2]!;
}

/** `tag: v0.1.0, tag: v0.1.1` → the newest of the version tags on a commit (no `-rc1`), or null. */
function tagOf(decoration: string): string | null {
  const tags = [...decoration.matchAll(/tag: (v\d+\.\d+\.\d+)(?=,|$)/g)].map((m) => m[1]!);
  return tags.sort(byVersion)[0] ?? null;
}

/**
 * The releases in apps/site/dev/git-log.sh's output, newest first. The commits after the last tag
 * are the release `next` names (a release's own build of the site, before its tag exists), or an
 * untagged one when `next` is ''. Releases older than `first` are left out.
 */
export function parseLog(text: string, next = '', first = FIRST_RELEASE): ChangelogRelease[] {
  const releases: { tag: string | null; date: string; commits: Commit[] }[] = [];
  let current: (typeof releases)[number] | undefined;
  for (const record of text.split('\x1e')) {
    const fields = record.replace(/^\n/, '').split('\x1f');
    if (fields.length < 4) continue;
    const [decoration = '', date = '', subject = '', body = ''] = fields;
    const tag = tagOf(decoration);
    if (tag || !current) {
      current = { tag: tag ?? (next || null), date, commits: [] };
      releases.push(current);
    }
    current.commits.push({ subject, body });
  }
  return releases
    .filter((r) => !r.tag || r.tag === next || byVersion(r.tag, first) <= 0)
    .map((r) => ({ tag: r.tag, date: r.date, ...sortForNotes(r.commits) }));
}

/**
 * The releases from before the squash (docs/landing.md, "The squash"): the public history starts
 * from one commit, so `git log` no longer has them. The cut-over writes them once, parsed from the
 * old history, to the site's `src/changelog-archive.json`; they come after the new history's. A
 * release the new history names too (the tag moved onto the squashed root) is the archive's.
 */
export function withArchive(
  releases: ChangelogRelease[],
  archive: ChangelogRelease[],
): ChangelogRelease[] {
  const old = archive.filter((r) => r.tag);
  const archived = new Set(old.map((r) => r.tag));
  return [...releases.filter((r) => !r.tag || !archived.has(r.tag)), ...old];
}

/** Scopes of the maintainers' tooling: CI, the release tool, dev labs. Readers of the site don't use them. */
export const TOOLING_SCOPES = new Set(['release', 'ci', 'dev', 'deploy', 'ops', 'lab', 'e2e']);
/** A trailing `(AbCd1234)` or `(AbCd1234, EfGh5678)`: the task codes a subject ends with */
const TRAILING_GROUP = /\s*\(([A-Za-z0-9]{8}(?:, [A-Za-z0-9]{8})*)\)$/;

/** A line's text without the task codes at its end (a word in brackets, like "(strength)", stays) */
export function withoutCodes(text: string): string {
  const m = TRAILING_GROUP.exec(text);
  if (!m || m[1]!.split(', ').some((part) => /^[a-z]+$/.test(part))) return text;
  return text.slice(0, m.index);
}

/**
 * The changelog as the site shows it: lines about the maintainers' tooling (`TOOLING_SCOPES`)
 * only counted as internal, and task codes left out (they point at a private
 * tracker).
 */
export function forReaders(releases: ChangelogRelease[]): ChangelogRelease[] {
  return releases.map((r) => {
    let dropped = 0;
    const groups = Object.fromEntries(
      Object.entries(r.groups).map(([k, lines]) => {
        const kept = lines.filter((l) => !(l.scope && TOOLING_SCOPES.has(l.scope)));
        dropped += lines.length - kept.length;
        return [k, kept.map((l) => ({ ...l, text: withoutCodes(l.text) }))];
      }),
    ) as ChangelogRelease['groups'];
    return { ...r, groups, internal: r.internal + dropped };
  });
}
