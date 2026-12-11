/**
 * The decisions of the auto-revert (q3nP745l, src/auto-revert.ts), apart from their I/O so they're
 * unit tested: whether the commit e2e on main named may be reverted by itself, and what the revert
 * commit and the comments say. The conditions: only a certain culprit (red on
 * it, green on its parent, the red confirmed: `certain`), never a release's gate fix, never twice
 * in a row for the same task without a human.
 */
import { certain, taskCodes, type Verdict } from './main-e2e-logic.ts';

/** The commit status on the culprit that says an auto-revert is landing, landed or failed. */
export const STATUS = 'auto-revert';
/** The commit status dev/land --gate-fix sets on the commits it lands (land.ts). */
export const GATE_FIX = 'land/gate-fix';
/** The first words of the comment on the culprit's task: how the next round finds it. */
export const MARK = 'Auto-reverted by ensydo-ship main-red';
/** A landing older than this (its box switched off mid-run) may be started again. */
export const STALE_MS = 3 * 3600_000;

export interface Comment {
  author: string;
  createdAt: string;
  body?: string;
}

/** A task the culprit names, as `ensydo show --json` gives it (the parts read here). */
export interface TaskInfo {
  code: string;
  title: string;
  comments?: Comment[];
}

/** What decide() looks at, read by auto-revert.ts. */
export interface Facts {
  /** ENSYDO_AUTO_REVERT=off */
  off?: boolean;
  /** The main-red task about this red. */
  mainRed: string;
  /** The culprit's message. */
  subject: string;
  body: string;
  /** The files the culprit changes. */
  files?: string[];
  /** The culprit's commit statuses. */
  statuses: { context: string; status: string; description?: string; created_at?: string }[];
  /** The culprit is on origin/main. */
  onMain: boolean;
  /** The commits on origin/main after the culprit. */
  since: { sha: string; subject: string; body: string }[];
  /** The tasks of the culprit's subject that the list has (others are left out). */
  tasks: TaskInfo[];
  /** The `ensydo` CLI's own user ID: its comments aren't a human's. */
  me: string;
  now: Date;
}

export type Decision =
  | { revert: true; culprit: string; parent: string; codes: string[] }
  | { revert: false; why: string };

const short = (s: string) => s.slice(0, 8);
const REVERT = /^(revert(\(|!|:)|Revert ")/;
const GATE_WORDS = /\bgate[- ]fix\b/i;

/**
 * Whether to revert the culprit now. Every "no" says why in a few words (main-red.ts puts it on the
 * main-red task once, so a person knows it's theirs to fix).
 */
export function decide(v: Verdict, f: Facts): Decision {
  const no = (why: string) => ({ revert: false as const, why });
  if (f.off) return no('auto-revert is off (ENSYDO_AUTO_REVERT=off)');
  const c = certain(v);
  if (!c.ok) return no(`the culprit isn't certain: ${c.why}`);
  const culprit = c.culprit;
  const mine = f.statuses.find((s) => s.context === STATUS);
  if (mine?.status === 'success') return no(`${short(culprit)} was auto-reverted already`);
  if (mine && mine.status !== 'pending')
    return no(
      `an auto-revert of ${short(culprit)} didn't land before (${mine.description ?? mine.status}): a person looks`,
    );
  if (mine && f.now.getTime() - Date.parse(mine.created_at ?? '') < STALE_MS)
    return no(`an auto-revert of ${short(culprit)} is landing (${mine.description ?? 'pending'})`);
  if (!f.onMain) return no(`${short(culprit)} isn't on main`);
  const fixed = f.since.find(
    (s) =>
      s.body.includes(`This reverts commit ${culprit}`) ||
      `${s.subject}\n${s.body}`.includes(f.mainRed) ||
      (REVERT.test(s.subject) && s.subject.includes(short(culprit))),
  );
  if (fixed) return no(`${short(fixed.sha)} on main since may fix it already (${fixed.subject})`);
  if (REVERT.test(f.subject)) return no(`${short(culprit)} is a revert itself`);
  if (f.statuses.some((s) => s.context === GATE_FIX && s.status === 'success'))
    return no(`${short(culprit)} was a gate fix (dev/land --gate-fix)`);
  if (GATE_WORDS.test(`${f.subject}\n${f.body}`))
    return no(`${short(culprit)} says it's a gate fix`);
  const migration = (f.files ?? []).find((x) => /^apps\/server\/migrations\//.test(x));
  if (migration)
    return no(`${short(culprit)} changes a migration (${migration}): a revert could lose data`);
  const codes = taskCodes(f.subject);
  const tasks = f.tasks.filter((t) => codes.includes(t.code));
  const gate = tasks.find((t) => /^e2e red on /.test(t.title));
  if (gate) return no(`${short(culprit)} fixes the main-red task ${gate.code} (a gate fix)`);
  if (!tasks.length)
    return no(`${short(culprit)} names no task in the Agents list to hand it back to`);
  for (const t of tasks) {
    const at = lastRevert(t, f.me);
    if (at)
      return no(
        `${t.code} was auto-reverted on ${at.slice(0, 10)} already and no person commented on it since`,
      );
  }
  return { revert: true, culprit, parent: c.parent, codes: tasks.map((t) => t.code) };
}

/**
 * When the task's last auto-revert comment is, if no person commented after it (then the next red
 * of it is a person's to look at: "never twice in a row without a human"), else null.
 */
export function lastRevert(t: TaskInfo, me: string): string | null {
  const cs = [...(t.comments ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  let at: string | null = null;
  for (const c of cs) {
    if (c.author === me && (c.body ?? '').startsWith(`**${MARK}**`)) at = c.createdAt;
    else if (c.author !== me) at = null;
  }
  return at;
}

const commitLink = (web: string, sha: string) => `[${short(sha)}](${web}/commit/${sha})`;
const task = (c: string) => `[${c}](https://app.ensydo.com/t/${c})`;

/** The revert commit's message: a conventional `revert:` subject that names the tasks. */
export function message(
  v: Verdict,
  d: { culprit: string; parent: string; codes: string[] },
  subject: string,
  mainRed: string,
): string {
  const text = subject.replace(/\s*\([^()]*\)\s*$/, '');
  const codes = [...d.codes, mainRed].join(', ');
  const head = `revert: ${text}`;
  const max = 140 - codes.length - 3;
  return [
    `${head.length > max ? `${head.slice(0, max - 1)}…` : head} (${codes})`,
    '',
    `This reverts commit ${d.culprit}.`,
    '',
    `Auto-revert (q3nP745l): e2e on main went red with it (${v.run}): red on its image twice, green on its parent ${short(d.parent)}. Red tests:`,
    ...v.tests.map((t) => `- ${t}`),
    '',
    `Its task${d.codes.length > 1 ? 's go' : ' goes'} back to Todo (${d.codes.join(', ')}); main-red task ${mainRed}.`,
  ].join('\n');
}

/** The comment on the culprit's task once the revert is on main. */
export function taskComment(
  v: Verdict,
  d: { culprit: string; parent: string },
  revert: string,
  mainRed: string,
  web: string,
): string {
  return [
    `**${MARK}** (q3nP745l): ${commitLink(web, revert)} took ${commitLink(web, d.culprit)} off main. e2e on main went red with it ([run](${v.run})): red on its own image twice, green on its parent ${commitLink(web, d.parent)}. Main-red task: ${task(mainRed)}.`,
    '',
    '**Red tests**',
    ...v.tests.map((t) => `- \`${t}\`${v.errors[t] ? `: \`${v.errors[t]}\`` : ''}`),
    '',
    `Back in Todo: bring the change back with a fix (\`git revert ${short(revert)}\` on a new branch, then fix the red tests) and land it again. This happens once: if it turns main red again, nobody reverts it automatically until a person has commented here.`,
  ].join('\n');
}
