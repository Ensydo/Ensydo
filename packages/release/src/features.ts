/**
 * Feature parity across the apps (features/README.md, 8ALs0c9Z): the manifest's checks, the
 * feature × app matrix with the tests that cover each, and the pull-request check that flags a
 * user-visible change on one app only.
 *
 *   node packages/release/src/cli.ts features matrix            the matrix, as Markdown
 *   node packages/release/src/cli.ts features check <base> <head> [--strict]
 *                                     what the range changed on one app only; exit 1 with --strict
 *
 * Tests name the features they cover in a comment line `// @feature:<id>` above them (web e2e specs
 * and Android UI tests alike); a commit's `Parity: <why>` trailer is the way out of the check.
 */
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse, type Commit } from './conventional.ts';
import { Git } from './git.ts';

/** The apps the manifest tracks. iOS is reserved: no column is required until it exists. */
export const APPS = ['web', 'android', 'ios'] as const;
export type App = (typeof APPS)[number];
/** The apps every feature must give a status for. */
export const REQUIRED_APPS = ['web', 'android'] as const satisfies readonly App[];

/** An Ensydo task: the 8 characters of its link (https://app.ensydo.com/t/<id>). */
type TaskId = string;
/**
 * A feature's state in one app: `done`; `partial:<task>` (there, not all of it; the task finishes
 * it); `gap:<task>` (missing; the task builds it); `n/a:<why>` (doesn't belong in that app).
 */
export type Status = 'done' | `partial:${TaskId}` | `gap:${TaskId}` | `n/a:${string}`;

export interface Feature {
  /** Stable: tests and other apps refer to it. `area.thing`, lowercase. */
  id: string;
  /** One line: what a user can do or see. */
  title: string;
  web: Status;
  android: Status;
  ios?: Status;
}

export interface AppPaths {
  /** Shown in the matrix */
  name: string;
  /** Repo paths of the app's user-visible code */
  ui: RegExp[];
  /** Repo paths of its UI tests (scanned for `@feature:` tags) */
  tests: RegExp[];
  /** Where to look for those tests (folders, from the repo's root) */
  testRoots: string[];
}

export interface Manifest {
  APPS: Record<Exclude<App, 'ios'>, AppPaths> & Partial<Record<'ios', AppPaths>>;
  FEATURES: Feature[];
}

export const MANIFEST = 'features/manifest.ts';
const ID = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/;
const TASK = /^[A-Za-z0-9]{8}$/;
/** A test's tag naming the feature it covers. */
export const TAG = /@feature:([a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+)/g;
/** A commit's way out of the check: `Parity: <why>`. */
const TRAILER = /^Parity:[ \t]*(\S.*)$/im;
/** A commit's trailers: the last paragraph of its message. */
const trailers = (body: string) =>
  body
    .trim()
    .split(/\n\s*\n/)
    .pop() ?? '';

/** What's wrong with the manifest (empty when nothing). */
export function validate(features: Feature[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const f of features) {
    const at = f.id || '(no id)';
    if (!ID.test(f.id)) errors.push(`${at}: the id must be \`area.thing\` (${ID.source})`);
    if (seen.has(f.id)) errors.push(`${at}: listed twice`);
    seen.add(f.id);
    if (!f.title?.trim() || f.title.includes('\n')) errors.push(`${at}: needs a one-line title`);
    for (const app of APPS) {
      const s = f[app];
      if (s === undefined && app === 'ios') continue;
      const problem = statusProblem(s);
      if (problem) errors.push(`${at}: ${app} ${problem}`);
    }
  }
  const sorted = features.map((f) => f.id);
  const i = sorted.findIndex((id, k) => k > 0 && id < sorted[k - 1]!);
  if (i > 0)
    errors.push(`${sorted[i]}: the list is sorted by id (it goes before ${sorted[i - 1]})`);
  return errors;
}

function statusProblem(s: string | undefined): string | null {
  if (s === 'done') return null;
  const m = /^(partial|gap|n\/a):(.*)$/.exec(s ?? '');
  if (!m) return `status \`${s}\`: one of done, partial:<task>, gap:<task>, n/a:<why>`;
  if (m[1] === 'n/a') return m[2]!.trim() ? null : 'n/a needs a reason: `n/a:<why>`';
  return TASK.test(m[2]!) ? null : `${m[1]} needs a task: \`${m[1]}:<8-character task id>\``;
}

const kind = (s: Status | undefined) =>
  s ? (s.split(':')[0] as 'done' | 'partial' | 'gap' | 'n/a') : null;

/** The `@feature:` ids in a text. */
export function tagsIn(text: string): string[] {
  return [...new Set([...text.matchAll(TAG)].map((m) => m[1]!))];
}

/** Every UI test of an app under the repo's root, by repo path: the ids it names. */
export function scanTests(root: string, paths: AppPaths): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === 'build' || e.name.startsWith('.')) continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else {
        const rel = relative(root, full).split('\\').join('/');
        if (paths.tests.some((r) => r.test(rel))) out.set(rel, tagsIn(readFileSync(full, 'utf8')));
      }
    }
  };
  for (const r of paths.testRoots) walk(join(root, r));
  return out;
}

export interface Coverage {
  /** app → feature id → the tests (repo paths) that name it */
  byApp: Map<App, Map<string, string[]>>;
  /** app → its UI tests that name no feature */
  untagged: Map<App, string[]>;
  /** `test: id` for ids the manifest doesn't have */
  unknown: string[];
}

export function coverage(root: string, m: Manifest): Coverage {
  const ids = new Set(m.FEATURES.map((f) => f.id));
  const byApp = new Map<App, Map<string, string[]>>();
  const untagged = new Map<App, string[]>();
  const unknown: string[] = [];
  for (const app of APPS) {
    const paths = m.APPS[app];
    if (!paths) continue;
    const per = new Map<string, string[]>();
    const none: string[] = [];
    for (const [file, tags] of scanTests(root, paths)) {
      if (!tags.length) none.push(file);
      for (const id of tags) {
        if (!ids.has(id)) unknown.push(`${file}: ${id}`);
        per.set(id, [...(per.get(id) ?? []), file]);
      }
    }
    byApp.set(app, per);
    untagged.set(app, none.sort());
  }
  return { byApp, untagged, unknown: unknown.sort() };
}

/** Text for a Markdown table's cell: its backslashes and pipes escaped. */
export const cellText = (s: string) => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');

const ICON: Record<string, string> = { done: '✅', partial: '🟡', gap: '❌', 'n/a': '➖' };

function cell(s: Status | undefined): string {
  if (!s) return '·';
  const k = kind(s)!;
  if (k === 'done') return ICON.done!;
  const rest = s.slice(k.length + 1);
  return k === 'n/a'
    ? `${ICON[k]} ${cellText(rest)}`
    : `${ICON[k]} [${rest}](https://app.ensydo.com/t/${rest})`;
}

/** Per app: how many features have each status. */
export function counts(features: Feature[]): Record<App, Record<string, number>> {
  const out = {} as Record<App, Record<string, number>>;
  for (const app of APPS) {
    const c: Record<string, number> = { done: 0, partial: 0, gap: 0, 'n/a': 0 };
    for (const f of features) if (f[app]) c[kind(f[app])!]!++;
    out[app] = c;
  }
  return out;
}

/** The matrix as Markdown: the counts, then one row per feature with its tests. */
export function matrix(m: Manifest, cov: Coverage): string {
  const apps = APPS.filter((a) => m.APPS[a]);
  const c = counts(m.FEATURES);
  const short = (file: string) => file.split('/').pop()!;
  const tests = (app: App, id: string) =>
    (cov.byApp.get(app)?.get(id) ?? []).map((f) => `\`${short(f)}\``).join(' ') || '—';
  const lines = [
    `### Feature parity (${m.FEATURES.length} features)`,
    '',
    '| | done | partial | gap | n/a | features without a tagged test | UI tests without a tag |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...apps.map((a) => {
      const done = m.FEATURES.filter((f) => kind(f[a]) === 'done' || kind(f[a]) === 'partial');
      const bare = done.filter((f) => !cov.byApp.get(a)?.get(f.id)?.length).length;
      const k = c[a];
      return `| ${m.APPS[a]!.name} | ${k.done} | ${k.partial} | ${k.gap} | ${k['n/a']} | ${bare} of ${done.length} | ${cov.untagged.get(a)?.length ?? 0} |`;
    }),
    ...(m.APPS.ios ? [] : ['', '_iOS: reserved, not tracked yet._']),
    ...(cov.unknown.length
      ? [
          '',
          `**Tags naming no feature in ${MANIFEST}:** ${cov.unknown.map((u) => `\`${u}\``).join(', ')}`,
        ]
      : []),
    '',
    '<details><summary>The matrix</summary>',
    '',
    `| feature | ${apps.map((a) => m.APPS[a]!.name).join(' | ')} | ${apps.map((a) => `${m.APPS[a]!.name} tests`).join(' | ')} |`,
    `| --- |${apps.map(() => ' --- |').join('')}${apps.map(() => ' --- |').join('')}`,
    ...m.FEATURES.map(
      (f) =>
        `| \`${f.id}\` ${cellText(f.title)} | ${apps.map((a) => cell(f[a])).join(' | ')} | ${apps.map((a) => tests(a, f.id)).join(' | ')} |`,
    ),
    '',
    '</details>',
  ];
  return lines.join('\n') + '\n';
}

/** What a pull request changed, as the check needs it. */
export interface Change {
  commits: Commit[];
  /** Changed repo paths, with `A` for added ones */
  files: { path: string; status: string }[];
  /** app → the ids on added or removed lines of its UI tests */
  testTags: Map<App, Set<string>>;
  /** The manifest before (null: it didn't exist) and after */
  before: Feature[] | null;
  after: Feature[];
  /** The added UI tests' text, by repo path */
  addedTests: Map<string, string>;
}

export interface Finding {
  level: 'warning' | 'notice';
  message: string;
}

const WAY_OUT =
  'If it is a false positive (not user-visible, or by nature on one app only), add a `Parity: <why>` trailer to one of its commits.';

/** The check's findings for a change (empty: nothing to say), and the trailer that waived it. */
export function check(m: Manifest, ch: Change): { findings: Finding[]; waived: string | null } {
  const waived =
    ch.commits.map((c) => TRAILER.exec(trailers(c.body))?.[1]?.trim()).find((w) => w) ?? null;
  const findings: Finding[] = [];
  const tracked = REQUIRED_APPS;
  const name = (a: App) => m.APPS[a]!.name;
  const touched = (a: App) => ch.files.some((f) => m.APPS[a]!.ui.some((r) => r.test(f.path)));
  const before = new Map((ch.before ?? []).map((f) => [f.id, f]));
  const entryChanged = (id: string) => {
    const a = ch.after.find((f) => f.id === id);
    return JSON.stringify(a) !== JSON.stringify(before.get(id));
  };
  const manifestChanged = ch.files.some((f) => f.path === MANIFEST);

  for (const e of validate(ch.after))
    findings.push({ level: 'warning', message: `${MANIFEST}: ${e}` });
  const ids = new Set(ch.after.map((f) => f.id));
  for (const [app, tags] of ch.testTags)
    for (const id of tags)
      if (!ids.has(id))
        findings.push({
          level: 'warning',
          message: `A ${name(app)} test names \`@feature:${id}\`, which ${MANIFEST} doesn't have: add it there, or fix the tag.`,
        });

  if (!waived) {
    // A user-visible change (a `feat` commit) to one app's UI, the other untouched and the
    // manifest not updated: a new or changed feature nobody recorded for the other app.
    const feat = ch.commits.some((c) => parse(c.subject)?.type === 'feat');
    const on = tracked.filter(touched);
    const recorded = (a: App, other: App) => {
      const ids = [...(ch.testTags.get(a) ?? [])];
      return (
        ids.length > 0 &&
        ids.every((id) => kind(ch.after.find((f) => f.id === id)?.[other]) !== 'done')
      );
    };
    // Not when the tagged tests it changed are all of features the other app has on record as
    // missing or partial (their task carries the change over).
    const [only] = on;
    const rest = tracked.find((x) => x !== only)!;
    if (feat && on.length === 1 && !manifestChanged && !recorded(only!, rest)) {
      const [a, other] = [only!, rest];
      findings.push({
        level: 'warning',
        message:
          `This change has a \`feat\` commit and changes ${name(a)}'s UI, not ${name(other)}'s, and doesn't touch ${MANIFEST}. ` +
          `If it adds or changes a user-visible feature, build it in ${name(other)} too, or add or update its entry in ${MANIFEST} ` +
          `(${other}: \`gap:<task>\` with a task that builds it there) and tag its tests \`@feature:<id>\`. ${WAY_OUT}`,
      });
    }
    // A tagged feature whose tests changed on one app while the other app has it done.
    for (const a of tracked) {
      const other = tracked.find((x) => x !== a)!;
      for (const id of ch.testTags.get(a) ?? []) {
        const f = ch.after.find((x) => x.id === id);
        if (!f || kind(f[other]) !== 'done') continue;
        if (ch.testTags.get(other)?.has(id) || touched(other) || entryChanged(id)) continue;
        findings.push({
          level: 'warning',
          message:
            `\`${id}\` (${f.title}) changed in ${name(a)}'s tests, and ${name(other)} has it done but this change leaves ${name(other)} alone. ` +
            `Make the same change there, or set its ${other} status in ${MANIFEST} to \`partial:<task>\` with a task that does. ${WAY_OUT}`,
        });
      }
    }
  }
  for (const [path, text] of ch.addedTests)
    if (!tagsIn(text).length)
      findings.push({
        level: 'notice',
        message: `${path} is a new UI test without a \`@feature:<id>\` tag: tag the features it covers (${MANIFEST}).`,
      });
  return { findings, waived };
}

/** The manifest at a revision (null: not there), imported from a copy. */
async function manifestAt(git: Git, rev: string): Promise<Manifest | null> {
  let text: string;
  try {
    text = git.run('show', `${rev}:${MANIFEST}`);
  } catch {
    return null;
  }
  const dir = mkdtempSync(join(tmpdir(), 'features-'));
  try {
    writeFileSync(join(dir, 'manifest.ts'), text);
    return (await import(pathToFileURL(join(dir, 'manifest.ts')).href)) as Manifest;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Where a test starts: Playwright's `test(…`/`test.describe(…`, or a JUnit `@Test`. */
const TEST_START = /^\s*(test(\.\w+)*\(|@Test\b)/;

/** The ids tagged on the test a line (0-based) belongs to: the comment lines above its start. */
export function tagsAt(lines: string[], i: number): string[] {
  let start = Math.min(i, lines.length - 1);
  while (start >= 0 && !TEST_START.test(lines[start]!)) start--;
  if (start < 0) return [];
  let top = start;
  while (top > 0 && /^\s*\/\//.test(lines[top - 1]!)) top--;
  return tagsIn(lines.slice(top, start).join('\n'));
}

/**
 * The features a test file's diff (`git diff -U0`) changed: the ids on its added and removed lines,
 * and those tagged on each test it changed a line of (in the old text for removed lines).
 */
export function diffTags(diff: string, oldText: string, newText: string): Set<string> {
  const ids = new Set<string>();
  const changed = diff.split('\n').filter((l) => /^[+-](?![+-]{2} )/.test(l));
  for (const id of tagsIn(changed.join('\n'))) ids.add(id);
  const old = oldText.split('\n');
  const now = newText.split('\n');
  for (const m of diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const [a, b, c, d] = [m[1], m[2] ?? '1', m[3], m[4] ?? '1'].map(Number) as number[];
    for (let k = 0; k < b!; k++) for (const id of tagsAt(old, a! - 1 + k)) ids.add(id);
    for (let k = 0; k < d!; k++) for (const id of tagsAt(now, c! - 1 + k)) ids.add(id);
  }
  return ids;
}

async function changeOf(git: Git, m: Manifest, base: string, head: string): Promise<Change> {
  const range = `${base}...${head}`;
  // -z: paths as they are (not quoted); a rename is its new path, `R`.
  const parts = git.run('diff', '--name-status', '-z', '--find-renames', range).split('\0');
  const files: Change['files'] = [];
  for (let i = 0; i < parts.length - 1;) {
    const status = parts[i++]!;
    if (/^[RC]/.test(status)) i++;
    files.push({ status: status[0]!, path: parts[i++]! });
  }
  const show = (rev: string, path: string) => {
    try {
      return git.run('show', `${rev}:${path}`);
    } catch {
      return '';
    }
  };
  const testTags = new Map<App, Set<string>>();
  const addedTests = new Map<string, string>();
  for (const app of APPS) {
    const paths = m.APPS[app];
    if (!paths) continue;
    const tests = files.filter((f) => paths.tests.some((r) => r.test(f.path)));
    const ids = new Set<string>();
    for (const t of tests) {
      const now = show(head, t.path);
      const diff = git.run('diff', '-U0', '--find-renames', range, '--', t.path);
      const was = diff.match(/^rename from (.*)$/m)?.[1] ?? t.path;
      for (const id of diffTags(diff, show(base, was), now)) ids.add(id);
      if (t.status === 'A') addedTests.set(t.path, now);
    }
    testTags.set(app, ids);
  }
  const SEP = '\x1e';
  const commits = git
    .run('log', `--format=%s%x1f%b${SEP}`, `${base}..${head}`)
    .split(SEP)
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => {
      const [subject, body] = c.split('\x1f');
      return { subject: subject!, body: body ?? '' };
    });
  const after = (await manifestAt(git, head))?.FEATURES ?? m.FEATURES;
  const before = (await manifestAt(git, base))?.FEATURES ?? null;
  return { commits, files, testTags, before, after, addedTests };
}

/** GitHub's annotation text: one line, its special characters escaped. */
const annotation = (s: string) =>
  s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

/** Markdown for the run's summary on GitHub (and the log), else for the terminal. */
function report(md: string) {
  console.log(md);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, md + '\n');
}

export async function main(argv: string[], root = process.cwd()): Promise<number> {
  const [cmd, ...a] = argv;
  const m = (await import(pathToFileURL(join(root, MANIFEST)).href)) as Manifest;
  if (cmd === 'matrix') {
    report(matrix(m, coverage(root, m)));
    return 0;
  }
  if (cmd === 'check' && a[0] && a[1]) {
    const git = new Git(root);
    const { findings, waived } = check(m, await changeOf(git, m, a[0], a[1]));
    const out = ['### Feature parity check', ''];
    if (waived) out.push(`Waived by a \`Parity:\` trailer: ${waived}`, '');
    if (!findings.length) out.push('Nothing changed on one app only.');
    for (const f of findings) {
      out.push(`- **${f.level}:** ${f.message}`);
      if (process.env.GITHUB_ACTIONS)
        console.log(`::${f.level} title=Feature parity::${annotation(f.message)}`);
    }
    out.push(
      '',
      '_Informational for now: it becomes a required check once the manifest is complete (features/README.md)._',
    );
    report(out.join('\n'));
    return a.includes('--strict') && findings.some((f) => f.level === 'warning') ? 1 : 0;
  }
  console.error(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0]);
  return 2;
}
